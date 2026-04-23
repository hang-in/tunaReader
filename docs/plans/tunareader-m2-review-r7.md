# Review Report: tunaReader M2 — 하이브리드 검색 & 임베딩 — Round 7

> Verdict: fail
> Reviewer: 
> Date: 2026-04-23 10:26
> Plan Revision: 2

---

## Verdict

**fail**

## Findings

1. apps/server/src/chunking/markdown-chunker.ts:151 — `charSplit()`이 분할 조각을 `trim()`한 뒤 `r.part.length`로 `mdOffsetEnd`를 계산해서, 단일 긴 문단의 두 번째 이후 조각이 공백으로 시작하면 실제 원문 슬라이스보다 종료 오프셋이 짧아집니다. 이로 인해 `chunk.text`와 `markdown.slice(mdOffsetStart, mdOffsetEnd)`가 불일치하고 오프셋 기반 block/page 매핑이 다시 틀어집니다.

## Recommendations

1. `charSplit()`가 `part` 문자열 대신 원문 기준 `start/end` 범위를 반환하게 바꾸고, `splitSection()`은 그 절대 범위를 그대로 `pushChunkSlice()`에 넘기세요.
2. [apps/server/src/chunking/__tests__/chunker.spec.ts](/Users/d9ng/privateProject/tunaReader/apps/server/src/chunking/__tests__/chunker.spec.ts:42)에 “단일 긴 문단, `overlapTokens = 0`에서도 `chunk.text === markdown.slice(mdOffsetStart, mdOffsetEnd)`” 회귀 테스트를 추가하세요.

## Subtask Verification

| # | Subtask | Status |
|---|---------|--------|
| 1 | DB 스키마 확장 + M1 권고 반영 | ✅ done |
| 2 | sqlite-vec 로드 + 벡터·FTS5 초기화 | ✅ done |
| 3 | Python 사이드카 | ✅ done |
| 4 | 청킹 + 임베딩 잡(워커 확장) | ✅ done |
| 5 | Docling 폴백 자동화 | ✅ done |
| 6 | 하이브리드 검색 API + 쿼리 확장 | ✅ done |
| 7 | 드래그 → 검색 결과 사이드 패널 UI | ✅ done |

