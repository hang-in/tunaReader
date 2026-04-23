# Review Report: tunaReader M0 — Bootstrap & 업로드 기반 — Round 3

> Verdict: fail
> Reviewer: 
> Date: 2026-04-23 06:38
> Plan Revision: 0

---

## Verdict

**fail**

## Findings

1. apps/web/src/components/ui/use-toast.ts:32 — `useToasts()`가 렌더 중 전역 `toastListeners`에 리스너를 등록하고 해제하지 않습니다. `StrictMode` 재마운트나 HMR 이후 stale listener가 누적되어 unmounted component에 `setState`를 호출하는 구조가 되므로, 토스트 발생 시 메모리 누수와 중복 notify가 생길 수 있습니다.

## Recommendations

1. `useToasts()`의 구독/해제를 `useEffect`로 옮겨 mount 시 등록하고 unmount 시 `toastListeners`에서 제거하세요.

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

