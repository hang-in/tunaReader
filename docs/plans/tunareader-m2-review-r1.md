# Review Report: tunaReader M2 — 하이브리드 검색 & 임베딩 — Round 1

> Verdict: fail
> Reviewer: 
> Date: 2026-04-23 09:42
> Plan Revision: 0

---

## Verdict

**fail**

## Findings

1. apps/web/src/routes/documents.$id.tsx:64 — Task 07 계약상 문서 화면은 `TocSidebar | Viewer | SearchPanel` 3열 레이아웃과 검색 패널 마운트를 포함해야 하지만, 현재 구현은 TOC와 PDF 뷰어만 렌더링합니다. 따라서 M2 검색 패널 UI가 런타임에 존재하지 않습니다.
2. apps/web/src/components/viewer/SelectionCapture.tsx:7 — Task 07은 선택 저장 후 검색 패널에 query를 주입하는 `onAfterSave` 연동을 요구하지만, 현재 props와 저장 성공 경로에는 해당 콜백이 없습니다. 드래그 선택이 검색 UX로 이어지지 않습니다.
3. apps/web/src/components/viewer/SearchPanel.tsx:1 — Task 07 Changed files에 명시된 핵심 파일이 실제로 존재하지 않습니다. 검색 결과 패널, 임베딩 상태 폴링, 결과 렌더링이 구현되지 않았습니다.

## Recommendations

1. Task 07 문서에 적힌 신규 파일들을 생성하고, `documents.$id.tsx`, `SelectionCapture.tsx`, `ViewerToolbar.tsx`에 실제 검색 패널 연결을 추가하세요.
2. `docs/plans/tunareader-m2-result.md`에는 각 task의 Verification 명령과 통과 여부를 직접 대응되게 정리해 두는 편이 다음 리뷰 라운드에서 추적이 쉽습니다.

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

