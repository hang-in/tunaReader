---
plan: tunareader-m1-pdf
title: tunaReader M1 — PDF 파싱 & 뷰잉
milestone: M1
status: drafting
version: 1
created: 2026-04-23
---

# tunaReader M1 — PDF 파싱 & 뷰잉

## Description

M0에서 업로드까지 완성된 PDF를 **Marker로 파싱해 마크다운·블록 좌표·이미지**를 생성하고, **PDF.js 뷰어**에서 페이지 네비·줌·텍스트 선택·하이라이트 저장·마크다운 목차 네비까지 동작시킨다. 파싱은 **서버 측 잡 큐(SQLite `parse_jobs`) + 인프로세스 워커 + 사이드카 실행자** 구조로 재시작 내구성을 확보한다.

### 2-Stage UX

- **Stage 1 (uploaded)**: 업로드 직후 원본 PDF 뷰잉 + 드래그 선택 저장 가능. TOC 사이드바는 "파싱 중..." 플레이스홀더
- **Stage 2 (parsed)**: 백그라운드 파싱 완료 후 TOC 활성화, 드래그 선택 시 `block_id` 매칭 적용
- **Failed**: 배너 에러 + "다시 시도" 버튼으로 `POST /api/documents/:id/parse` 재인큐

해설(LLM)과 Docling 폴백은 본 마일스톤 범위에서 제외된다 (M2).

## Confirmed Stack 델타

M0 스택을 그대로 유지하고, M1에서 다음만 추가:

| 영역 | 추가 |
|---|---|
| Python | `marker-pdf>=0.3` (uv로 관리) |
| TS (web) | `react-pdf@^9`, `pdfjs-dist@^4` |
| 서버 | 신규 모듈 `jobs/queue.ts`, `jobs/worker.ts` (라이브러리 X, 내부 구현) |
| DB | 테이블 3개 (`parse_jobs`, `document_blocks`, `user_selections`) |

## Expected Outcome

- 사용자가 업로드한 PDF에 대해 수 초 내 `/documents/:id` 라우트에 진입 → 원본 PDF가 PDF.js로 렌더됨 (Stage 1)
- 백그라운드에서 Marker 파싱이 실행되어 `data/pdfs/{userId}/{docId}/markdown.md`, `attachments/`, `blocks.json` 생성 (Stage 2 진입)
- 파싱 완료 시 좌측 사이드바에 **마크다운 헤딩 기반 TOC**가 나타나고, 클릭 시 해당 **페이지로 점프**
- PDF 텍스트 레이어에서 **드래그 선택 → 저장** 시 `user_selections`에 기록 + 이후 문서 재방문 시 하이라이트 유지
- `parse_jobs` 테이블에 job row가 생성·갱신되고, 서버 재시작 시 `status='processing'`인 잡이 자동으로 `queued`로 복구(attempts 보존)
- 파싱 실패 시 뷰어 상단 배너에 실패 사유 + "다시 시도" 버튼 노출, 클릭 시 재인큐
- `pnpm -r typecheck`, 각 Task의 Verification 커맨드 전부 통과

## Repository Layout Delta (M1 추가)

```
apps/server/src/
  jobs/
    queue.ts                 # 인큐/클레임/완료/실패/재인큐 함수
    worker.ts                # setInterval 워커 루프
    __tests__/
      queue.spec.ts
      worker.spec.ts

apps/web/src/
  routes/
    documents.$id.tsx        # 뷰어 라우트
  components/viewer/
    PdfViewer.tsx
    SelectionCapture.tsx
    HighlightLayer.tsx
    TocSidebar.tsx
    ParseStatusBanner.tsx
  hooks/
    use-parse-status.ts
    use-selections.ts
    use-blocks.ts
    use-markdown.ts
  lib/
    pdfjs-setup.ts           # pdfjs worker URL 설정

sidecar/py/app/parsing/
  __init__.py
  marker_runner.py           # run_marker(pdf_path, out_dir) -> ParseResult
  types.py                   # pydantic 모델
sidecar/py/tests/
  test_marker_runner.py

data/pdfs/{userId}/{docId}/
  original.pdf               # (M0)
  markdown.md                # (M1)
  attachments/               # (M1) 이미지·표
  blocks.json                # (M1) 블록 메타
  parse.log                  # (M1) 파싱 로그
```

## Subtask Summary

| # | Title | parallel_group | depends_on |
|---|---|---|---|
| 01 | DB 스키마 확장 + 마이그레이션 | A | — |
| 02 | Python 사이드카 — Marker 파싱 실행자 | B | 01 |
| 03 | 서버 측 잡 큐 + 워커 + 파싱 API | B | 01, 02 |
| 04 | PDF.js 뷰어 + 페이지 네비 + 줌 + 텍스트 레이어 | C | 01 |
| 05 | 드래그 선택 저장 + 하이라이트 레이어 렌더 | D | 01, 03, 04 |
| 06 | 마크다운 TOC 사이드바 + 2단계 파싱 UX + 재시도 UI | E | 03, 04, 05 |

- Task 01 선행 후 Task 02, 04 병렬 가능
- Task 03은 02 완료 필요 (사이드카 `/parse` 호출)
- Task 05는 03·04 완료 후
- Task 06는 전체 최종 통합

## Constraints

- **Marker CPU 모드 기본**. GPU 자동 감지는 허용, 의존성 고정은 CPU
- **잡 큐는 SQLite + 인프로세스 워커**. Redis/RQ/BullMQ 금지
- **사이드카는 stateless HTTP 서비스**. 큐 상태를 사이드카가 관리하지 않음
- **동시 파싱 = 1** (워커 루프 1개 고정)
- **Docling 폴백 금지**(M2). Marker 실패 시 수동 재시도만
- **LLM 호출 금지**
- **다른 유저 선택은 보이지 않음** (per-user)
- **attachments 서빙은 `DATA_DIR` 하위 경로만 허용** (traversal 방어)
- **서버 재시작 시 `processing` → `queued` 복구**, attempts 보존
- PDF.js 워커 자산은 Vite 번들에 포함(CDN 금지)
- 기존 M0 테이블 5개(`users`, `invite_codes`, `magic_link_tokens`, `sessions`, `documents`) 구조 수정 금지. `documents.status`는 enum 값만 추가 전이

## Non-goals (M1에서 다루지 않음)

- Docling 파서·폴백 자동화 (M2)
- 드래그 선택 LLM 해설 (M2)
- BM25/벡터 임베딩·검색·RAG (M2)
- 하이라이트 공유·협업
- 주석(메모)
- 모바일 제스처
- GPU 설치 가이드 완성
- 증분/페이지별 파싱
- 파싱 진행률(%) 표시 — 4단계 상태만
- 기타 포맷 지원
- 다수 동시 파싱

## Environment Variables (M1 추가)

| 변수 | 기본값 | 용도 |
|---|---|---|
| `PARSE_JOB_POLL_MS` | `2000` | 워커 폴링 간격 |
| `PARSE_JOB_RETRY_MAX` | `1` | 실패 시 최대 재시도 횟수 |
| `PARSE_JOB_TIMEOUT_MS` | `1800000` | 단일 파싱 최대 시간(30분) |
| `MARKER_DEVICE` | `cpu` | `cpu` 고정, `auto`는 사이드카 재량 |

## Version

- v1 (2026-04-23) — 최초 플랜
