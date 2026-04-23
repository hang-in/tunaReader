from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health_returns_ok() -> None:
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert "version" in body


def test_echo_returns_message() -> None:
    response = client.post("/echo", json={"message": "hello"})
    assert response.status_code == 200
    assert response.json()["echo"] == "hello"
