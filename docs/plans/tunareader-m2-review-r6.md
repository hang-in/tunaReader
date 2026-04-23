# Review Report: tunaReader M2 — 하이브리드 검색 & 임베딩 — Round 6

> Verdict: fail
> Reviewer: 
> Date: 2026-04-23 10:13
> Plan Revision: 0

---

## Verdict

**fail**

## Findings

1. apps/server/src/chunking/markdown-chunker.ts:145 — 오버랩을 `previous chunk`의 꼬리 문자열을 앞에 붙이는 방식으로 만들면서도 `mdOffsetStart`는 `localOffset + r.offset`만 사용합니다. 그래서 `text`에는 이전 구간 내용이 포함되는데 오프셋은 그 이전 구간을 가리키지 않아, `mdOffsetStart/mdOffsetEnd`가 실제 chunk text와 일치하지 않습니다. 이 상태에서는 오프셋 기반 `blockIds`/페이지 범위 계산이 틀어질 수 있습니다.

## Recommendations

1. `chunker.spec.ts`에 “overlapTokens > 0`일 때 각 chunk의 `text`가 원문 `markdown.slice(mdOffsetStart, mdOffsetEnd)`와 일치하거나, 최소한 오프셋 규칙을 만족한다” 회귀 테스트를 추가하는 편이 안전합니다.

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

