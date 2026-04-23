#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
uv sync
uv run uvicorn app.main:app --host "${SIDECAR_HOST:-127.0.0.1}" --port "${SIDECAR_PORT:-8001}" --reload
