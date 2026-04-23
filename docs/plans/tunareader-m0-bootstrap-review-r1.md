# Review Report: tunaReader M0 — Bootstrap & 업로드 기반 — Round 1

> Verdict: fail
> Reviewer: 
> Date: 2026-04-22 22:16
> Plan Revision: 0

---

## Verdict

**fail**

## Findings

1. apps/server/src/documents/service.ts:75 — 문서 목록 커서 pagination이 `createdAt`만 비교하고 `id` tie-breaker를 반영하지 않습니다. 같은 `created_at` 값을 가진 문서가 여러 개 있으면 다음 페이지에서 일부 문서가 누락되어 `created_at DESC, id DESC` 정렬 계약을 깨뜨립니다.
2. INSTALL.md:91 — 설치 가이드가 `pnpm --filter @tunareader/db db:migrate`를 `pnpm install` 이전에 실행하도록 되어 있습니다. 이 순서대로면 workspace 의존성과 `tsx`/Drizzle CLI가 아직 설치되지 않아 초기 배포 절차가 실패합니다.

## Recommendations

1. sidecar/py/app/settings.py:10 — `env_prefix = "SIDECAR_"`와 `sidecar_host`/`sidecar_port` 조합이면 실제 환경변수 이름이 `SIDECAR_SIDECAR_HOST`, `SIDECAR_SIDECAR_PORT`가 됩니다. 현재는 직접 사용되지 않지만, 이후 settings를 참조할 때 설정값이 기대와 다르게 읽힐 수 있으니 변수명 또는 prefix를 정리하는 편이 안전합니다.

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

