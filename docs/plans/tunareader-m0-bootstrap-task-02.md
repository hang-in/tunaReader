---
plan: tunareader-m0-bootstrap
task: 02
title: 서버 골격(Hono + Node 런타임)
depends_on: [01]
parallel_group: B
---

# Task 02 — 서버 골격(Hono + Node 런타임)

## Changed files

모두 **새 파일** (Task 01에서 만든 `apps/server/.gitkeep` 디렉토리에 채움).

- `apps/server/package.json` — name `@tunareader/server`, type `module`, scripts: `dev`, `build`, `start`, `typecheck`, `test`. deps: `hono@^4.6`, `@hono/node-server@^1.13`, `pino@^9`, `pino-pretty@^11`(dev), `zod@^3.23`, `@tunareader/db@workspace:*`, `@tunareader/shared@workspace:*`. devDeps: `tsx`, `vitest@^2`, `typescript`, `@types/node`
- `apps/server/tsconfig.json` — `base` 확장, `module: NodeNext`, `outDir: dist`, `rootDir: src`
- `apps/server/src/index.ts` — 엔트리, 서버 기동
- `apps/server/src/env.ts` — zod 기반 env 로더
- `apps/server/src/db.ts` — `@tunareader/db`의 `createDb`로 싱글톤 DB 핸들 생성, 프로세스 종료 시 close
- `apps/server/src/logger.ts` — pino 인스턴스 (개발: pino-pretty, 운영: JSON)
- `apps/server/src/routes/health.ts` — `GET /api/health` → `{ status: 'ok', version, uptimeMs }`
- `apps/server/src/middleware/error.ts` — 전역 에러 미들웨어 (pino 로깅, 스택은 dev에서만 노출)
- `apps/server/src/middleware/request-log.ts` — 요청 로거 (method, path, status, ms)
- `apps/server/src/app.ts` — `Hono` 앱 구성 (미들웨어 순서 + 라우트 마운트)
- `apps/server/src/__tests__/health.spec.ts` — vitest, `/api/health` 응답 테스트

`apps/server/.gitkeep`는 Task 01에서 생성됐으므로 삭제(또는 파일 생성 후 자연 제거).

## Change description

### `env.ts` 로더 (zod)

```ts
// 개념 코드 — 실제 구현 시 정리
export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development','test','production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  DATA_DIR: z.string().default('./data'),
  DB_PATH: z.string().default('./data/tunareader.db'),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be 32+ chars'),
  APP_BASE_URL: z.string().url(),
  SMTP_HOST: z.string(),
  SMTP_PORT: z.coerce.number().int().positive(),
  SMTP_USER: z.string(),
  SMTP_PASS: z.string(),
  SMTP_FROM: z.string(),
  PY_SIDECAR_URL: z.string().url().default('http://127.0.0.1:8001'),
  LOG_LEVEL: z.enum(['trace','debug','info','warn','error','fatal']).default('info'),
});
export const env = EnvSchema.parse(process.env);
```

- `.env`는 dotenv-flow 대신 **Node 20 `--env-file` 플래그** 사용 (`tsx --env-file=.env src/index.ts`)
- 부팅 실패 시 env 에러를 `console.error` 후 `process.exit(1)` — 런타임 중 env 검증 실패는 **즉시 종료**

### `app.ts` 구성

미들웨어 순서: `request-log` → `error` → `cors`(dev only, origin `APP_BASE_URL`) → 라우트(`/api/health`) → 404 핸들러.

`cors`는 `hono/cors` 사용, credentials 허용. 운영에서는 프론트가 같은 오리진으로 리버스 프록시 뒤에 있을 예정이므로 CORS 미들웨어는 `NODE_ENV === 'development'`일 때만 활성화.

### `index.ts` 엔트리

```ts
import { serve } from '@hono/node-server';
import { app } from './app.js';
import { env } from './env.js';
import { logger } from './logger.js';
import { closeDb } from './db.js';

const server = serve({ fetch: app.fetch, port: env.PORT });
logger.info({ port: env.PORT }, 'server started');

function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  server.close(() => { closeDb(); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
```

### `health.ts`

```ts
app.get('/api/health', (c) => c.json({
  status: 'ok',
  version: process.env.npm_package_version ?? '0.0.0',
  uptimeMs: Math.floor(process.uptime() * 1000),
}));
```

### 에러 미들웨어

- `app.onError((err, c) => { logger.error({ err }, 'unhandled'); return c.json({ error: 'internal_error' }, 500); })`
- dev 모드에서는 `message`와 `stack`도 응답에 포함 (`NODE_ENV !== 'production'`)

### `package.json` 스크립트

```json
{
  "scripts": {
    "dev": "tsx --env-file=../../.env watch src/index.ts",
    "build": "tsc -p tsconfig.json",
    "start": "node --env-file=../../.env dist/index.js",
    "typecheck": "tsc --noEmit",
    "test": "vitest run"
  }
}
```

### 테스트(`health.spec.ts`)

`app.fetch`를 직접 호출하는 `vitest` 테스트 1건 — `new Request('http://local/api/health')` → 200 + `status:'ok'` 검증.

## Dependencies

- **선행 Task**: Task 01 (루트 tsconfig, pnpm-workspace, `@tunareader/db` 존재)
- **npm 패키지**: 위 목록
- **env**: `.env` 파일을 루트에 생성(`.env.example` 복사) — `SESSION_SECRET`은 `openssl rand -hex 32`, `APP_BASE_URL`은 `http://localhost:5173`, SMTP는 Ethereal(dev) 값 혹은 스텁

## Verification

```bash
# 1) 타입 체크
pnpm --filter @tunareader/server typecheck

# 2) 빌드
pnpm --filter @tunareader/server build
test -f apps/server/dist/index.js

# 3) vitest 스모크
pnpm --filter @tunareader/server test

# 4) 개발 서버 기동 후 health 체크 (백그라운드 금지이므로 수동으로 터미널 분리)
# Manual: 별도 터미널에서 `pnpm --filter @tunareader/server dev` 실행 후 아래 실행
curl -s http://localhost:3001/api/health | jq .status
# 기대값: "ok"

curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3001/api/health
# 기대값: 200
```

## Risks

- **ESM 해상도**: `@tunareader/db`가 `type: module`인데 상대 import에 `.js` 확장자 누락 시 Node가 못 찾음. tsconfig `module: NodeNext` + 모든 상대 import 끝에 `.js` 명시
- **pino-pretty 운영 미사용**: `NODE_ENV === 'production'`일 때 transport 없이 raw JSON으로 stdout만 출력
- **`--env-file`은 Node 20.6+**에서 동작. Node 20.0~20.5에서는 동작 안 함 → `INSTALL.md`에 Node 버전 명시
- **포트 충돌**: Vite dev(5173)과 겹치지 않음. 단 다른 Node 서버가 3001 점유 시 실패 → env `PORT`로 우회 안내
- **DB 동시 접근**: better-sqlite3는 동기 API라 프로세스 내 싱글톤이면 안전. WAL 모드로 읽기 동시성 확보 (Task 01에서 설정)

## Scope boundary

이 Task에서 **수정 금지**:
- `apps/web/**` (Task 04)
- `apps/server/src/auth/**`, `apps/server/src/documents/**`, `apps/server/src/sidecar/**` (Task 03, 05, 06) — 디렉토리 생성 자체도 하지 않음
- `packages/db/**`, `packages/shared/**` (Task 01)
- `sidecar/py/**` (Task 06)
- `scripts/**` (Task 03, 07)

이 Task가 건드리는 영역: `apps/server/` 내부의 **기반 파일만** (index, env, db, logger, app, middleware, routes/health, __tests__/health).
