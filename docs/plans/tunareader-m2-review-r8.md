# Review Report: tunaReader M2 — 하이브리드 검색 & 임베딩 — Round 8

> Verdict: pass
> Reviewer: 
> Date: 2026-04-23 10:35
> Plan Revision: 2

---

## Verdict

**pass**

## Recommendations

1. `overlapTokens > 0`인 단일 긴 문단의 문자 분할 케이스도 별도 테스트로 추가하면 `computeOverlapStart()` 경로까지 더 직접적으로 고정할 수 있습니다.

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

