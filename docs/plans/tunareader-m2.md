---
plan: tunareader-m2
title: tunaReader M2 — 하이브리드 검색 & 임베딩
milestone: M2
status: drafting
version: 1
created: 2026-04-23
---

# tunaReader M2 — 하이브리드 검색 & 임베딩

## Description

M1에서 파싱된 마크다운·블록을 **청킹 → BGE-M3 임베딩 → sqlite-vec 벡터 저장**하고, **kiwipiepy 토큰화 기반 FTS5 BM25**와 **벡터 검색**을 **RRF(reciprocal rank fusion)**로 융합한 하이브리드 검색을 제공한다. 파싱 완료 후 자동으로 임베딩 잡이 인큐되고, 동일 인프로세스 워커가 `job_type` 분기로 처리한다. **Marker 실패 시 Docling 폴백**이 같은 잡 내 retry로 자동 실행된다. 뷰어에서 드래그 선택 후 "관련 섹션 찾기"로 하이브리드 검색을 호출, 우측 패널에 top-K 결과와 페이지 점프 링크를 노출한다.

**LLM 해설·에이전트 브리지는 M3로 유예**. M1 recommendation 2건(`schema.ts`에 `check()` 명시, `?page=N` 라우트 파싱 테스트)은 Task 01에 통합한다.

## Confirmed Stack 델타

M0·M1 스택을 유지하고, M2에서 다음을 추가:

| 영역 | 추가 |
|---|---|
| Python | `FlagEmbedding>=1.3`(BGE-M3), `kiwipiepy>=0.17`, `docling>=2` |
| 서버 | `packages/db/src/vec.ts`, `fts.ts` (raw SQL helper), 청킹 모듈, 검색 모듈 |
| DB | 테이블 2개 + 가상 테이블 2개 (`document_chunks`, `embed_jobs`, `chunks_vec`, `chunks_fts`) + `parse_jobs.backend` 컬럼 |
| 시스템 | sqlite-vec 네이티브 확장 (npm `sqlite-vec` 번들 또는 OS 패키지) |

## Expected Outcome

- 파싱 완료된 문서가 자동으로 `embed_jobs`에 인큐되고 수 분 내 완료
- `document_chunks`에 섹션 경로·페이지 범위·마크다운 오프셋·토큰 수·`block_ids` 포함 청크 레코드
- `chunks_vec` 가상 테이블에 1024-dim BGE-M3 벡터, `chunks_fts`에 kiwipiepy 토큰화 본문
- `POST /api/documents/:id/search { query }`가 RRF 기반 top-K를 200ms~1s 내 반환(단일 문서 · 수천 청크 이하)
- Marker 파싱 실패 시 자동 Docling 재시도로 `documents.status=parsed`까지 도달
- 뷰어에서 드래그 → 사이드 패널에 청크 top-K + 페이지 번호 + 스니펫 + 섹션 경로 표시, 클릭 시 페이지 네비
- `pnpm -r typecheck`, 각 Task Verification 전부 통과

## Repository Layout Delta (M2 추가)

```
packages/db/src/
  vec.ts              # sqlite-vec raw helpers (upsertVector, searchVector)
  fts.ts              # FTS5 helpers (upsertFts, searchFts)

apps/server/src/
  jobs/
    embed-queue.ts    # enqueue/claim/mark* for embed_jobs
    worker.ts         # (수정) parse + embed 분기
  chunking/
    markdown-chunker.ts
    __tests__/chunker.spec.ts
  embedding/
    service.ts        # 청킹 → 사이드카 /embed → DB 저장
    __tests__/embed-worker.spec.ts
  search/
    routes.ts
    rrf.ts            # Reciprocal Rank Fusion
    __tests__/search.spec.ts

sidecar/py/app/
  embedding/
    bge_m3.py
  tokenize/
    kiwi.py
  parsing/
    docling_runner.py
sidecar/py/tests/
  test_tokenize.py
  test_embed.py
  test_docling.py     # fixture skip

apps/web/src/
  components/viewer/
    SearchPanel.tsx
  hooks/
    use-search.ts
```

## Subtask Summary

| # | Title | parallel_group | depends_on |
|---|---|---|---|
| 01 | DB 스키마 확장 + M1 권고 반영 + `jobs` 일반화 | A | — |
| 02 | sqlite-vec 로드 + 벡터·FTS5 초기화 | A | — |
| 03 | Python 사이드카 — BGE-M3 + kiwipiepy + Docling | A | — |
| 04 | 청킹 + 임베딩 잡 (워커 확장) | B | 01, 02, 03 |
| 05 | Docling 폴백 자동화 | B | 03, 04 |
| 06 | 하이브리드 검색 API + 쿼리 확장 | C | 01, 02, 04 |
| 07 | 드래그 → 검색 결과 사이드 패널 UI | D | 06 |

- Task 01, 02, 03은 상호 독립 → 병렬 가능 (parallel_group A)
- Task 04는 01·02·03 모두 완료 후
- Task 05는 03·04 완료 후 (워커 구조 공유)
- Task 06는 01·02·04 완료 후
- Task 07은 06 완료 후

## Constraints

- **sqlite-vec**는 네이티브 확장. INSTALL.md에 설치 절차 필수
- **BGE-M3 모델** 약 2.3GB 캐시. 디스크 여유 8GB+
- **임베딩 CPU 기본**, GPU 자동 감지 허용(FlagEmbedding 기본)
- **동시 파싱·임베딩 = 1**. 한 tick에 둘 중 하나만 실행(parse 우선)
- `better-sqlite3` 단일 연결에서 FTS5 + sqlite-vec 공존 확인 필요
- **kiwipiepy** lazy 로드(모델 ~수십 MB)
- 기존 M0·M1 테이블 구조 변경 금지 — 컬럼 추가만 허용(`parse_jobs.backend`)
- LLM 호출 금지(M3), 에이전트 브리지 금지(M3)
- 크로스엔코더 reranker 금지(품질 튜닝 M3 이후)
- 단일 문서 스코프(전역 검색은 범위 밖)

## Non-goals (M2에서 다루지 않음)

- LLM 해설 생성(M3)
- 구독형 터미널 에이전트 WS 브리지(M3)
- 유료 API 폴백(M3)
- 크로스엔코더 reranker
- 문서 간 전역 검색
- 대화형 Q&A (단발 검색만)
- secall MCP 클라이언트 통합
- 모바일 검색 UX 최적화
- 검색 히스토리·즐겨찾기
- 벡터 인덱스 튜닝 (HNSW 파라미터)

## Environment Variables (M2 추가)

| 변수 | 기본값 | 용도 |
|---|---|---|
| `SQLITE_VEC_EXT_PATH` | (auto) | sqlite-vec 확장 경로. 비어있으면 `sqlite-vec` npm이 제공하는 경로 사용 |
| `EMBED_JOB_RETRY_MAX` | `1` | 임베딩 실패 최대 재시도 |
| `EMBED_BATCH_SIZE` | `64` | 사이드카 `/embed` 1회 배치 크기 |
| `CHUNK_TARGET_TOKENS` | `300` | 청크 목표 토큰(kiwipiepy 기준) |
| `CHUNK_OVERLAP_TOKENS` | `50` | 청크 오버랩 |
| `SEARCH_RRF_K` | `60` | RRF 상수 k |
| `BGE_M3_DEVICE` | `cpu` | `cpu` / `cuda` / `mps` |

## Version

- v1 (2026-04-23) — 최초 플랜
