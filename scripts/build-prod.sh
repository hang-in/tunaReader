#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "[1/5] pnpm install (frozen)"
pnpm install --frozen-lockfile

echo "[2/5] typecheck"
pnpm -r typecheck

echo "[3/5] web build"
pnpm --filter @tunareader/web build

echo "[4/5] server build"
pnpm --filter @tunareader/server build

echo "[5/5] sidecar sync"
( cd sidecar/py && uv sync --frozen )

echo "OK. Artifacts:"
echo "  - apps/web/dist/"
echo "  - apps/server/dist/"
echo "  - sidecar/py/.venv/"
