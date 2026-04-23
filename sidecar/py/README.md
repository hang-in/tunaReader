# tunaReader Python Sidecar

FastAPI 기반 사이드카. M1 이후 PDF 파싱 등이 여기에 추가됩니다.

## 실행

```bash
# uv가 없는 경우: curl -LsSf https://astral.sh/uv/install.sh | sh
uv sync
uv run uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload

# 또는
./scripts/dev.sh
```

## 테스트

```bash
uv run pytest
```
