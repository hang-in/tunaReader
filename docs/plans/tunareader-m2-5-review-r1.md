# Review Report: tunaReader M2.5 — 문서 삭제 + 중복 업로드 방지 — Round 1

> Verdict: pass
> Reviewer: 
> Date: 2026-04-23 12:10
> Plan Revision: 0

---

## Verdict

**pass**

## Findings

1. none

## Recommendations

1. `apps/server/src/documents/service.ts:58`의 중복 방지는 pre-check 기반이라 동시 업로드 경쟁 상황에서는 같은 유저의 동일 SHA-256 문서가 2건 생성될 가능성이 남아 있습니다. 현재 plan이 이를 허용한 것은 맞지만, 후속 마일스톤에서 `(user_id, sha256)` 보장 전략을 별도 검토하는 편이 안전합니다.
2. `apps/server/src/documents/__tests__/upload.spec.ts:149` 부근의 중복 테스트는 응답 409와 row count는 검증하지만 sha256 기준 검증은 실제로 하지 않습니다. 테스트 의도를 더 분명히 하려면 첫 업로드 응답의 `sha256` 또는 DB 조회를 직접 사용하도록 정리하는 편이 좋습니다.

## Subtask Verification

| # | Subtask | Status |
|---|---------|--------|
| 1 | 서버 | ✅ done |
| 2 | 서버 | ✅ done |
| 3 | 웹 | ✅ done |

