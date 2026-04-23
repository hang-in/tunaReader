# Review Report: tunaReader M2 — 하이브리드 검색 & 임베딩 — Round 4

> Verdict: fail
> Reviewer: 
> Date: 2026-04-23 10:02
> Plan Revision: 0

---

## Verdict

**fail**

## Findings

1. apps/server/src/chunking/markdown-chunker.ts:84 — `splitSection()`이 문단 단위 배치만 시도하고, 분할 실패 시 120행에서 원본 섹션 전체를 그대로 반환합니다. 그래서 문단이 하나뿐인 긴 섹션은 `targetTokens`를 초과해도 단일 oversized chunk로 남고, `overlapTokens`도 전혀 적용되지 않습니다.
2. apps/server/src/parsing/routes.ts:198 — `/reembed`가 `document_chunks`를 먼저 삭제한 뒤 `deleteVectorsByDoc()`/`deleteFtsByDoc()`를 호출합니다. 두 helper는 `document_chunks`를 조회해 chunk id를 찾기 때문에, 재임베딩 시 기존 `chunks_vec`/`chunks_fts` 행이 삭제되지 않고 orphan으로 남습니다.
3. packages/shared/src/search.ts:12 — `SearchRequest`의 `rrfK` 기본값이 60으로 하드코딩되어 있어 서버의 `SEARCH_RRF_K` 환경변수가 실제 기본값으로 쓰이지 않습니다. 클라이언트가 `rrfK`를 명시하지 않으면 배포 설정으로 랭킹 상수를 조정할 수 없습니다.

## Recommendations

1. apps/server/src/embedding/service.ts에서 문서 조회를 전역 `getDocumentById()` 대신 전달받은 `db` 기준으로 수행하면 테스트 격리와 인메모리 DB 일관성이 좋아집니다.

## Subtask Verification

| # | Subtask | Status |
|---|---------|--------|
| 1 | DB 스키마 확장 + M1 권고 반영 + `jobs` 일반화 | ✅ done |
| 2 | sqlite-vec 로드 + 벡터·FTS5 초기화 | ✅ done |
| 3 | Python 사이드카 | ✅ done |
| 4 | 청킹 + 임베딩 잡(워커 확장) | ✅ done |
| 5 | Docling 폴백 자동화 | ✅ done |
| 6 | 하이브리드 검색 API + 쿼리 확장 | ✅ done |
| 7 | 드래그 → 검색 결과 사이드 패널 UI | ✅ done |

