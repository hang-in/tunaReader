# Review Report: tunaReader M2 — 하이브리드 검색 & 임베딩 — Round 2

> Verdict: pass
> Reviewer: 
> Date: 2026-04-23 09:57
> Plan Revision: 0

---

## Verdict

**pass**

## Recommendations

1. `apps/web/src/components/viewer/SelectionCapture.tsx:71`의 effect dependency에 `onAfterSave`를 포함하면 콜백 교체 시 stale closure 가능성을 더 줄일 수 있습니다.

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

