---
plan: tunareader-m0-bootstrap
task: 06
title: Python 사이드카 스켈레톤 + 서버 프록시
depends_on: [02]
parallel_group: B
---

# Task 06 — Python 사이드카 스켈레톤 + 서버 프록시

## Changed files

사이드카 (모두 **새 파일**):
- `sidecar/py/pyproject.toml` — 프로젝트 메타, deps: `fastapi>=0.115`, `uvicorn[standard]>=0.32`, `pydantic>=2.9`, `pydantic-settings>=2.5`. Python `>=3.11`. `tool.uv` 섹션 (lockfile 관리)
- `sidecar/py/README.md` — 사이드카 실행 방법 (짧게)
- `sidecar/py/app/__init__.py` — 패키지 빈 파일
- `sidecar/py/app/main.py` — FastAPI 엔트리: `GET /health`, `POST /echo`
- `sidecar/py/app/settings.py` — pydantic-settings. env: `SIDECAR_HOST`(default `127.0.0.1`), `SIDECAR_PORT`(default `8001`), `LOG_LEVEL`
- `sidecar/py/app/logging_config.py` — stdlib logging 설정 (JSON formatter, `NODE_ENV=production` 기준)
- `sidecar/py/scripts/dev.sh` — `uv run uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload`
- `sidecar/py/tests/test_health.py` — pytest + httpx. `/health` 200 + body 검증. **M0에서는 pytest 설치만 유지, 실제 실행은 선택**
- `sidecar/py/.python-version` — `3.11` (또는 `3.12`)

서버 (`apps/server/`):
- `apps/server/src/sidecar/client.ts` — 새 파일. `fetch` 기반 사이드카 클라이언트
- `apps/server/src/sidecar/routes.ts` — 새 파일. `GET /api/debug/sidecar-health` (admin 전용 대신 M0는 로그인 유저면 허용)
- `apps/server/src/sidecar/__tests__/client.spec.ts` — 새 파일. vitest + `undici` MockAgent 또는 `msw` 대신 전역 fetch 스터빙
- `apps/server/src/app.ts` — 기존 파일 수정. `app.route('/api/debug', debugRoutes)` 한 줄 추가
- `apps/server/src/env.ts` — 기존 파일 수정. `PY_SIDECAR_URL` 이미 Task 02에서 추가됨. 없으면 추가

루트:
- `package.json` — 기존 파일 수정. 스크립트 추가: `"sidecar:dev": "cd sidecar/py && ./scripts/dev.sh"`
- `.gitignore` — `sidecar/py/.venv`, `sidecar/py/uv.lock`(선택; 팀 정책 — **lock은 커밋 권장** → .gitignore에 넣지 **말 것**)

## Change description

### `app/main.py` (FastAPI)

```python
from fastapi import FastAPI
from pydantic import BaseModel
from .settings import settings
from .logging_config import configure_logging

configure_logging(settings.log_level)
app = FastAPI(title="tunaReader sidecar", version="0.1.0")

@app.get("/health")
def health():
    return {"status": "ok", "version": "0.1.0"}

class EchoRequest(BaseModel):
    message: str

@app.post("/echo")
def echo(req: EchoRequest):
    return {"echo": req.message}
```

### 서버 사이드카 클라이언트

```ts
// apps/server/src/sidecar/client.ts
import { env } from '../env.js';

export class SidecarError extends Error {
  constructor(message: string, public readonly cause?: unknown) { super(message); }
}

export async function sidecarHealth(signal?: AbortSignal): Promise<{ status: string; version: string }> {
  const res = await fetch(`${env.PY_SIDECAR_URL}/health`, { signal, headers: { accept: 'application/json' } });
  if (!res.ok) throw new SidecarError(`sidecar_health_${res.status}`);
  return res.json() as Promise<{ status: string; version: string }>;
}

export async function sidecarEcho(message: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(`${env.PY_SIDECAR_URL}/echo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message }),
    signal,
  });
  if (!res.ok) throw new SidecarError(`sidecar_echo_${res.status}`);
  const data = await res.json() as { echo: string };
  return data.echo;
}
```

`AbortController`로 **타임아웃 3초** 적용 (routes.ts에서 `AbortSignal.timeout(3000)`).

### 서버 라우트

```ts
// apps/server/src/sidecar/routes.ts
import { Hono } from 'hono';
import { requireAuth } from '../auth/middleware.js';
import { sidecarHealth } from './client.js';

export const debugRoutes = new Hono();
debugRoutes.use('*', requireAuth);
debugRoutes.get('/sidecar-health', async (c) => {
  try {
    const result = await sidecarHealth(AbortSignal.timeout(3000));
    return c.json({ status: result.status, upstreamVersion: result.version });
  } catch (err) {
    c.get('logger' as never); // pino logger via hoisted context (or import)
    return c.json({ status: 'down', error: String(err) }, 502);
  }
});
```

**Task 03이 먼저 완료되어 있어야 `requireAuth`가 존재**. Task 03이 아직 없으면 이 Task에서는 `requireAuth`를 **임시로 placeholder** 처리하지 말고, **Task 03 완료 후 병합**. 플랜의 depends_on은 Task 02로만 잡되 `requireAuth` 의존은 실제 구현 시 Task 03 완료 이후로 스케줄링.

> **운영 절차 노트**: Developer는 Task 06의 클라이언트와 라우트를 작성하되, `requireAuth`가 준비될 때까지 `routes.ts`는 enable하지 않아도 됨. 단, 최종 verification에서는 `requireAuth` 적용된 상태로 통과해야 함.

### 테스트

```ts
// apps/server/src/sidecar/__tests__/client.spec.ts
import { describe, it, expect, vi } from 'vitest';
import { sidecarHealth, SidecarError } from '../client.js';

describe('sidecarHealth', () => {
  it('returns parsed body on 200', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'ok', version: '0.1.0' }), { status: 200, headers: { 'content-type': 'application/json' }})
    );
    await expect(sidecarHealth()).resolves.toEqual({ status: 'ok', version: '0.1.0' });
    spy.mockRestore();
  });
  it('throws SidecarError on 5xx', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('err', { status: 503 }));
    await expect(sidecarHealth()).rejects.toBeInstanceOf(SidecarError);
  });
});
```

### `scripts/dev.sh`

```bash
#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
uv sync
uv run uvicorn app.main:app --host "${SIDECAR_HOST:-127.0.0.1}" --port "${SIDECAR_PORT:-8001}" --reload
```

실행 권한 부여(`chmod +x`).

## Dependencies

- **선행 Task**: Task 02 (env, app 구조). `requireAuth` 적용은 Task 03 완료 후 병합
- **시스템 요구**: `uv` (https://docs.astral.sh/uv/) — INSTALL.md에 설치 지시
- **Python**: 3.11+

## Verification

```bash
# 1) uv 동기화
(cd sidecar/py && uv sync)

# 2) 타입/린트 (선택, ruff 미도입이면 skip)

# 3) 사이드카 기동 후 health (수동)
# Manual: 별 터미널에서 `pnpm sidecar:dev`
curl -s http://127.0.0.1:8001/health | jq .status
# 기대: "ok"

curl -s -X POST -H 'content-type: application/json' -d '{"message":"hi"}' http://127.0.0.1:8001/echo | jq -r .echo
# 기대: "hi"

# 4) 서버 타입/테스트
pnpm --filter @tunareader/server typecheck
pnpm --filter @tunareader/server test
# 기대: sidecar client spec passed

# 5) 서버 프록시 (Task 03 완료 후, 쿠키 필요)
# Manual: Task 03 로그인 플로우로 cookie.txt 확보
curl -s -b cookie.txt http://localhost:3001/api/debug/sidecar-health | jq .status
# 기대: "ok" (사이드카 기동 중일 때), "down" (꺼져 있을 때, 502)

# 6) 사이드카 pytest (선택)
# Manual: (cd sidecar/py && uv run pytest)
```

## Risks

- **uv 미설치**: 개발 머신에 uv 없을 경우 Task 06 전체가 멈춤. INSTALL.md에 `curl -LsSf https://astral.sh/uv/install.sh | sh` 명시
- **포트 충돌**: 8001 점유 시 실패 → env `SIDECAR_PORT`, 서버 `PY_SIDECAR_URL` 동기 변경 필요
- **로컬 IPv4/IPv6**: `127.0.0.1` 바인드와 서버 fetch 대상이 일치해야 함. `::1` 혹은 `localhost`로 혼용 시 resolve 이슈
- **Python 가상환경**: `sidecar/py/.venv` 경로 가정. uv는 `UV_PROJECT_ENVIRONMENT`로 재정의 가능
- **cold start**: M1 이후 Marker 모델 로드 시 cold start가 수초~수십초. M0는 스켈레톤이라 무시. 향후 모델 lazy-load + readiness probe 분리 예정
- **AbortSignal.timeout**: Node 20.3+ 필요. 이전 버전이면 `AbortController` 수동 구성
- **`requireAuth` 타이밍**: Task 03 미완 상태에서 Developer가 이 라우트를 활성화하면 인증 없이 프록시 노출됨. 반드시 Task 03 완료 확인 후 wire-up

## Scope boundary

이 Task에서 **수정 금지**:
- `apps/server/src/auth/**` (Task 03)
- `apps/server/src/documents/**`, `apps/web/**` (Task 05, 04)
- `packages/db/**`, `packages/shared/**` (Task 01)
- `scripts/admin-invite.ts`, `scripts/build-prod.sh`, `scripts/systemd/**` (Task 03, 07)

이 Task가 건드리는 영역: `sidecar/py/**` 전체, `apps/server/src/sidecar/**`, `apps/server/src/app.ts`에 라우트 등록 1줄, 루트 `package.json`에 `sidecar:dev` 스크립트, `.gitignore`에 `.venv` 추가.
