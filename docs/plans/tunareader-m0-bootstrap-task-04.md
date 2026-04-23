---
plan: tunareader-m0-bootstrap
task: 04
title: 웹 프론트 골격(Vite + React + Tailwind v4 + shadcn/ui)
depends_on: [01]
parallel_group: B
---

# Task 04 — 웹 프론트 골격(Vite + React + Tailwind v4 + shadcn/ui)

## Changed files

모두 **새 파일**.

- `apps/web/package.json` — name `@tunareader/web`, type `module`. deps: `react@^18.3`, `react-dom@^18.3`, `@tanstack/react-router@^1.70`, `@tanstack/react-query@^5.59`, `clsx@^2`, `tailwind-merge@^2`, `lucide-react`, `class-variance-authority`, `@tunareader/shared@workspace:*`. devDeps: `vite@^5.4`, `@vitejs/plugin-react@^4`, `@tailwindcss/vite@^4`, `tailwindcss@^4`, `typescript`, `@types/react`, `@types/react-dom`, `vitest`, `@testing-library/react`, `jsdom`
- `apps/web/index.html` — 루트 HTML, `<div id="root">`, viewport meta, theme-color
- `apps/web/vite.config.ts` — `@vitejs/plugin-react`, `@tailwindcss/vite`, dev proxy `/api → http://localhost:3001`, alias `@ → src`
- `apps/web/tsconfig.json` — base 확장, `module: ESNext`, `moduleResolution: bundler`, `jsx: react-jsx`
- `apps/web/tsconfig.node.json` — vite.config용
- `apps/web/src/main.tsx` — 엔트리, QueryClient + RouterProvider
- `apps/web/src/index.css` — Tailwind v4 `@import "tailwindcss"` + CSS 변수 (light/dark)
- `apps/web/src/lib/utils.ts` — `cn()` (clsx + tailwind-merge)
- `apps/web/src/lib/api.ts` — `fetch` 래퍼 (`credentials: 'include'`), 에러 정규화
- `apps/web/src/lib/query-client.ts` — TanStack Query 기본 설정 (retry: 1, staleTime: 30s)
- `apps/web/src/hooks/use-me.ts` — `useQuery(['me'], fetchMe)` 훅, 401이면 `null` 반환
- `apps/web/src/router.tsx` — TanStack Router 라우트 트리 (명시 정의, 파일 라우팅 아님)
- `apps/web/src/routes/__root.tsx` — 루트 레이아웃, `<Outlet />`
- `apps/web/src/routes/login.tsx` — `/login` 페이지
- `apps/web/src/routes/auth.callback.tsx` — `/auth/callback` (token 쿼리 → verify 호출 → 메인으로 리다이렉트)
- `apps/web/src/routes/index.tsx` — `/` 대시보드 스켈레톤 (로그인 필요, 업로드 UI는 Task 05에서 추가)
- `apps/web/src/components/ui/button.tsx` — shadcn button (수동 포팅)
- `apps/web/src/components/ui/input.tsx`
- `apps/web/src/components/ui/card.tsx`
- `apps/web/src/components/ui/toaster.tsx` + `use-toast.ts` — 간단 toaster
- `apps/web/src/__tests__/login.spec.tsx` — vitest + RTL, `/login` 렌더 테스트 1건
- `apps/web/vitest.config.ts` — jsdom 환경

## Change description

### Tailwind v4 설정

Tailwind v4는 `tailwind.config.js` 없이 CSS 파일 상단에서 `@import "tailwindcss"` + `@theme { ... }` 블록으로 설정.

```css
/* apps/web/src/index.css */
@import "tailwindcss";

@theme {
  --color-background: 0 0% 100%;
  --color-foreground: 0 0% 10%;
  --color-primary: 222 47% 11%;
  --color-primary-foreground: 210 40% 98%;
  --color-border: 220 13% 91%;
  /* shadcn 기본 팔레트 포팅 */
}

@media (prefers-color-scheme: dark) {
  @theme {
    --color-background: 224 71% 4%;
    --color-foreground: 210 40% 98%;
    /* ... */
  }
}
```

### shadcn/ui 컴포넌트 (CLI 사용 지양, 수동 포팅)

shadcn CLI는 Tailwind v3 전제이므로 **v4 호환 문제** 발생 가능. 필요한 4개 컴포넌트(`button`, `input`, `card`, `toaster`)만 shadcn 공식 소스를 복사하되 Tailwind v4 클래스로 조정. 나머지(`dialog`, `select` 등)는 후속 Task에서 추가.

### TanStack Router 구성 (명시 정의)

파일 기반 라우팅 플러그인은 사용하지 않고, `createRouter` + `createRoute` 명시 정의:

```ts
const rootRoute = createRootRoute({ component: RootLayout });
const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: IndexPage });
const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: '/login', component: LoginPage });
const authCallbackRoute = createRoute({ getParentRoute: () => rootRoute, path: '/auth/callback', component: AuthCallbackPage });
const routeTree = rootRoute.addChildren([indexRoute, loginRoute, authCallbackRoute]);
export const router = createRouter({ routeTree });
```

**이유**: 파일 기반 라우팅은 편리하지만 플러그인 설정과 코드젠이 추가됨. M0 규모에서 명시 정의가 더 단순하고 타입 안전.

### `useMe` 훅 + 라우트 가드

```ts
export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      const res = await fetch('/api/auth/me', { credentials: 'include' });
      if (res.status === 401) return null;
      if (!res.ok) throw new Error('me_failed');
      return res.json() as Promise<{ id: string; email: string; displayName: string | null }>;
    },
    retry: false,
    staleTime: 30_000,
  });
}
```

`IndexPage`에서 `useMe()` 사용. 로딩 중엔 스켈레톤, `null`이면 `router.navigate({ to: '/login' })`. 이 가드는 임시로 컴포넌트 레벨에서 처리; Task 05 이후 `beforeLoad`로 이관 검토.

### `/login` 페이지

1. 이메일 입력 필드 + "매직링크 받기" 버튼
2. 클릭 시 `POST /api/auth/magic-link/request` 호출
3. 성공 시: "이메일을 확인하세요" 토스트. dev 모드 응답에 `previewUrl`이 있으면 링크로 표시 (개발 편의)

초대코드는 별도 입력 섹션 (토글): `code` + `email` 입력 → `POST /api/auth/invite/redeem` → 성공 시 자동으로 매직링크 요청 호출 → 동일 UX.

### `/auth/callback` 페이지

- URL 쿼리 `token` 파싱
- `GET /api/auth/magic-link/verify?token=...` 호출 (`credentials: include`)
- 성공 시 QueryClient의 `['me']` 무효화 후 `router.navigate({ to: '/' })`
- 실패 시 에러 메시지 + 로그인 재시도 링크

### Vite dev proxy

```ts
// vite.config.ts
server: {
  port: 5173,
  proxy: {
    '/api': { target: 'http://localhost:3001', changeOrigin: true, credentials: true },
  },
}
```

운영에서는 별도 프록시(Nginx/Caddy)가 `/api`를 서버로 보냄 (Task 07에서 설명).

### `package.json` 스크립트

```json
{
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "preview": "vite preview",
    "typecheck": "tsc --noEmit",
    "test": "vitest run"
  }
}
```

### 테스트 1건

`login.spec.tsx` — `<LoginPage />` 렌더 후 "매직링크 받기" 텍스트가 DOM에 존재하는지 확인. RTL + jsdom.

## Dependencies

- **선행 Task**: Task 01 (루트 tsconfig, workspace, shared)
- **Task 02/03 런타임 실행은 수동 E2E에만 필요** — 타입/빌드/유닛테스트는 독립적으로 통과 가능
- **npm 패키지**: 위 목록

## Verification

```bash
# 1) 타입 체크
pnpm --filter @tunareader/web typecheck

# 2) 프로덕션 빌드
pnpm --filter @tunareader/web build
test -f apps/web/dist/index.html

# 3) vitest 스모크
pnpm --filter @tunareader/web test

# 4) dev 서버 기동 후 수동 확인
# Manual: `pnpm --filter @tunareader/web dev` 별 터미널에서 실행
# Manual: 브라우저에서 http://localhost:5173/login 접속 → 로그인 폼 렌더 + 콘솔 에러 0건 확인
# Manual: 이메일 입력 후 "매직링크 받기" 클릭 → Task 02/03 서버 기동 상태라면 토스트 확인,
#         서버 미기동이면 네트워크 에러 토스트 확인 (정상)
```

## Risks

- **Tailwind v4 shadcn 호환**: 공식 shadcn CLI는 v3 기준. 수동 포팅 시 `hsl(var(--color-*))` 문법 대신 v4의 `@theme` 변수 사용. 일부 유틸 클래스 네이밍 차이 주의
- **TanStack Router 타입 안전**: 명시 정의는 편하지만 path param 타입 추론이 제한적. M0는 경로 단순해 영향 없음
- **Vite proxy + credentials**: `changeOrigin: true`일 때 쿠키 도메인이 `localhost`로 통일되어 정상 동작. HTTPS 개발이면 별도 설정 필요 (M0에선 HTTP)
- **SSR 없음** → 첫 페이지 로딩 시 빈 HTML + JS 번들 다운로드. 관계자 배포로 문제 없음
- **jsdom + fetch**: 테스트에서 fetch 호출이 필요한 경우 MSW 필요. 이번 테스트는 렌더만이므로 불필요
- **라우트 가드 깜박임**: `useMe` 로딩 중 login으로 리다이렉트되는 깜박임 방지를 위해 `isLoading` 동안 스켈레톤 표시

## Scope boundary

이 Task에서 **수정 금지**:
- `apps/server/**` (Task 02, 03)
- `apps/web/src/routes/index.tsx`의 **업로드 UI 섹션** — Task 05에서 추가 (이 Task에서는 "환영합니다" 문구와 최근 문서 카드 스켈레톤만)
- `packages/db/**`, `packages/shared/src/auth.ts` (Task 01, 03)
- `sidecar/**`, `scripts/**`

이 Task가 건드리는 영역: `apps/web/**` 전체(업로드 로직 제외), `packages/shared/src/index.ts`에 web이 쓸 공용 타입 export 추가(선택).
