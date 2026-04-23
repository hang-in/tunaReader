# Review Report: tunaReader M1 — PDF 파싱 & 뷰잉 — Round 2

> Verdict: pass
> Reviewer: 
> Date: 2026-04-23 08:36
> Plan Revision: 0

---

## Verdict

**pass**

## Recommendations

1. `packages/db/src/schema.ts`에도 `check()`를 명시해 Drizzle 스키마와 생성된 SQL이 계속 같은 제약을 표현하도록 맞춰두면 이후 재생성 시 drift 위험을 더 줄일 수 있습니다.
2. Task 04는 현재 수정이 맞지만, `/documents/$id?page=2` 직접 진입을 검증하는 라우트 단위 테스트를 추가하면 회귀 방지에 도움이 됩니다.

## Subtask Verification

| # | Subtask | Status |
|---|---------|--------|
| 1 | DB 스키마 확장 + 마이그레이션 | ✅ done |
| 2 | Python 사이드카 | ✅ done |
| 3 | 서버 측 잡 큐 + 워커 + 파싱 API | ✅ done |
| 4 | PDF.js 뷰어 페이지(`/documents/:id`) + 텍스트 레이어 + 페이지 네비 + 줌 | ✅ done |
| 5 | 드래그 선택 저장 + 하이라이트 레이어 렌더 | ✅ done |
| 6 | 마크다운 TOC 사이드바 + 2단계 파싱 UX + 재시도 UI | ✅ done |

