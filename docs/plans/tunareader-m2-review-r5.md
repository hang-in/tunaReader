# Review Report: tunaReader M2 — 하이브리드 검색 & 임베딩 — Round 5

> Verdict: fail
> Reviewer: 
> Date: 2026-04-23 10:09
> Plan Revision: 0

---

## Verdict

**fail**

## Findings

1. apps/server/src/chunking/markdown-chunker.ts:143 — 단일 oversized 문단을 `charSplit()`으로 나눈 뒤 각 part를 `pushChunk(..., localOffset)`로 넣고 있어, 같은 문단에서 나온 모든 청크가 동일한 `mdOffsetStart`를 갖습니다. 그 결과 `document_chunks.md_offset_start/md_offset_end`가 실제 청크 위치를 반영하지 못하고, 오프셋 기반 block 매칭과 후속 하이라이트/페이지 매핑이 잘못될 수 있습니다.

## Recommendations

1. apps/server/src/chunking/__tests__/chunker.spec.ts에 “단일 긴 문단이 여러 chunk로 나뉠 때 `mdOffsetStart`가 증가한다” 케이스를 추가하면 이번 회귀를 바로 잡는 데 도움이 됩니다.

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

