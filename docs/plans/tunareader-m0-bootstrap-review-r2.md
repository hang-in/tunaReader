# Review Report: tunaReader M0 — Bootstrap & 업로드 기반 — Round 2

> Verdict: fail
> Reviewer: 
> Date: 2026-04-22 22:19
> Plan Revision: 0

---

## Verdict

**fail**

## Findings

1. apps/server/src/documents/service.ts:75 — 커서 pagination이 여전히 `lt(documents.createdAt, decoded.createdAt)`만 사용하고 있어 `id` tie-breaker를 반영하지 않습니다. 동일한 `created_at` 값을 가진 문서가 여러 개면 다음 페이지에서 일부 문서가 누락될 수 있어 Task 05의 `created_at DESC, id DESC` 계약을 만족하지 못합니다.
2. INSTALL.md:91 — 설치 가이드가 여전히 `pnpm --filter @tunareader/db db:migrate`를 `pnpm install`보다 먼저 실행하게 되어 있습니다. 초기 배포 시 workspace 의존성과 `tsx`/Drizzle 실행 환경이 아직 준비되지 않아 절차가 실패할 수 있습니다.

## Recommendations

1. apps/server/src/documents/__tests__/upload.spec.ts — pagination tie-breaker 회귀를 막기 위해 동일한 `createdAt`을 가진 두 문서 이상을 넣고 `nextCursor` 페이지 결과를 검증하는 테스트를 추가하는 편이 안전합니다.
2. INSTALL.md — 설치 절차를 `pnpm install --frozen-lockfile` 또는 `bash scripts/build-prod.sh` 이후에 `db:migrate`가 실행되도록 재정렬하고, 그 순서를 문서 상에서도 명시적으로 보이게 하는 편이 좋습니다.

## Subtask Verification

| # | Subtask | Status |
|---|---------|--------|
| 1 | 모노레포 골격 + DB 스키마 | ✅ done |
| 2 | 서버 골격(Hono + Node 런타임) | ✅ done |
| 3 | 인증(초대코드 + 매직링크 + 세션) | ✅ done |
| 4 | 웹 프론트 골격(Vite + React + Tailwind v4 + shadcn/ui) | ✅ done |
| 5 | PDF 업로드 + 로컬 FS 저장 + 목록 | ✅ done |
| 6 | Python 사이드카 스켈레톤 + 서버 프록시 | ✅ done |
| 7 | 배포 구성(systemd 유닛 + 빌드 스크립트 + INSTALL.md) | ✅ done |

