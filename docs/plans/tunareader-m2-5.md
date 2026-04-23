---
plan: tunareader-m2-5
title: tunaReader M2.5 — 문서 삭제 + 중복 업로드 방지
milestone: M2.5
status: drafting
version: 1
created: 2026-04-23
---

# tunaReader M2.5 — 문서 삭제 + 중복 업로드 방지

## Description

업로드된 문서 리스트에 **삭제 버튼**을 추가하고, **동일 SHA-256 파일**의 재업로드를 같은 유저 스코프에서 거절한다. 삭제는 DB(CASCADE로 parse_jobs·document_blocks·user_selections·embed_jobs·document_chunks 자동 제거) + **sqlite-vec / FTS5 가상 테이블의 orphan** + **로컬 FS의 PDF·마크다운·attachments 디렉토리**까지 일관되게 정리한다. 중복 업로드 시도는 409 + 기존 문서 정보를 반환하고, 프론트는 "기존 문서 열기" 버튼으로 사용자를 네비게이트한다.

## Expected Outcome

- 문서 카드 우상단 쓰레기통 아이콘 → 확인 모달 → `DELETE /api/documents/:id` → 리스트에서 즉시 제거, disk/DB에서도 완전 삭제
- 동일 사용자가 같은 SHA-256 PDF 재업로드 시 **409** + `{ error: 'duplicate', existing: { id, originalFilename, createdAt } }`
- 다른 사용자는 동일 파일이라도 개별 업로드 가능(프라이버시 유지)
- 프론트에서 409 응답 → 다이얼로그 "이미 업로드한 문서입니다" + "기존 문서 열기" → `/documents/:existingId`로 네비
- `pnpm -r typecheck` + 서버 기존 49 + 신규 6 = 55 이상 tests pass
- 디스크 orphan 0건(검증 스크립트)

## Confirmed Stack 델타

M2까지 유지. **신규 의존성 없음**. shadcn AlertDialog 대신 **간단한 자체 모달**로 처리(의존성 최소화).

## Repository Layout Delta (M2.5 추가)

```
apps/server/src/documents/
  service.ts               # (수정) deleteDocument(), findBySha256()
  routes.ts                # (수정) DELETE /:id
  storage.ts               # (수정) removeDocumentDir(), computeSha256File() (있으면 재사용)
  __tests__/delete.spec.ts  # 신규

apps/web/src/components/
  document-list.tsx        # (수정) 쓰레기통 버튼 + 삭제 모달
  ui/
    confirm-modal.tsx      # 신규 (간단 모달)
  upload-dropzone.tsx      # (수정) 409 duplicate 분기

apps/web/src/hooks/
  use-documents.ts         # (수정) deleteDocument mutation 추가

apps/web/src/lib/
  api-documents.ts         # (수정) deleteDocument, UploadDuplicateError
```

## Subtask Summary

| # | Title | parallel_group | depends_on |
|---|---|---|---|
| 01 | 서버 — DELETE 엔드포인트 + 전체 정리 | A | — |
| 02 | 서버 — SHA-256 기반 중복 감지 | A | — |
| 03 | 웹 — 삭제 버튼 + 확인 모달 + 중복 처리 UX | B | 01, 02 |

- Task 01, 02는 독립 변경점이라 병렬 가능 (parallel_group A)
- Task 03은 두 API 모두 완료 후 (parallel_group B)

## Constraints

- **Hard delete**(soft delete 금지 — 스펙 단순화)
- **Per-user SHA-256 dedup**(다른 유저는 별도 row 허용)
- 삭제 순서 엄수: **vec → fts → DB(CASCADE) → FS** (M2 Task 04에서 확립한 원칙)
- 진행 중 잡이 있어도 삭제 가능: `canceled`로 전이 후 삭제, 워커 race 창은 짧음
- FS 삭제 실패는 500 반환하지 않음 — DB 일관성 우선, 고아 파일은 로그 경고
- `document_chunks` FK CASCADE 유지. 가상 테이블은 FK 미지원이므로 수동 정리
- 중복 감지는 **sha256 hash + user_id** 조합 (기존 documents 테이블 sha256 인덱스 재활용)
- 기존 M0·M1·M2 테이블 구조 변경 금지 — **정책 변경만**(sha256+user_id UNIQUE 강제 금지, pre-insert check만)

## Non-goals

- Soft delete / 휴지통 / 복구
- 교차 유저 dedup(프라이버시상 금지)
- 업로드 이력 아카이빙
- 삭제된 문서의 하이라이트·해설 복원
- 대량(multi-select) 삭제
- 파일명 기반 중복 감지
- 수정/rename
- 관리자 전역 삭제 대시보드
- CSRF 토큰 도입(쿠키 SameSite=Lax로 현 단계 수용)

## Version

- v1 (2026-04-23) — 최초 플랜
