# Review Report: tunaReader M1 — PDF 파싱 & 뷰잉 — Round 1

> Verdict: fail
> Reviewer: 
> Date: 2026-04-23 08:33
> Plan Revision: 0

---

## Verdict

**fail**

## Findings

1. packages/db/migrations/0001_even_nico_minoru.sql:1 — `document_blocks.block_type`와 `parse_jobs.status`가 DB에서 단순 `text`로 생성되어 Task 01 계약의 CHECK 제약이 빠졌습니다. 현재는 raw SQL이나 버그성 write로 임의 값이 들어가도 SQLite가 막지 못해, 블록 타입/잡 상태 불변식이 깨질 수 있습니다.
2. apps/web/src/routes/documents.$id.tsx:17 — 뷰어 페이지가 `search.page`를 읽지 않고 로컬 state를 항상 `1`로 시작합니다. 게다가 `validateSearch`는 문자열 쿼리를 숫자로 파싱하지 않아 `/documents/:id?page=2` 직접 진입이나 공유 링크 복원이 항상 1페이지로 열립니다.

## Recommendations

1. Task 01에는 DB-level 제약을 검증하는 테스트를 추가해 `INSERT ... status='bogus'` 같은 입력이 실제로 거부되는지 확인하는 편이 안전합니다.
2. Task 04에는 `documents.$id` 라우트에 대해 `?page=` 초기 복원과 페이지 변경 시 URL 동기화를 검증하는 라우트 단위 테스트를 추가하는 편이 좋습니다.

## Subtask Verification

| # | Subtask | Status |
|---|---------|--------|
| 1 | DB 스키마 확장 + 마이그레이션 | ✅ done |
| 2 | Python 사이드카 | ✅ done |
| 3 | 서버 측 잡 큐 + 워커 + 파싱 API | ✅ done |
| 4 | PDF.js 뷰어 페이지(`/documents/:id`) + 텍스트 레이어 + 페이지 네비 + 줌 | ✅ done |
| 5 | 드래그 선택 저장 + 하이라이트 레이어 렌더 | ✅ done |
| 6 | 마크다운 TOC 사이드바 + 2단계 파싱 UX + 재시도 UI | ✅ done |

