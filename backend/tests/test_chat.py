import json
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from pesalens.access import AccessError, create_credentials
from pesalens.chat import ChatRequest
from pesalens.main import create_app


@pytest.fixture
def chat(tmp_path, monkeypatch, storage_url):
    path = tmp_path / "clients.json"
    create_credentials(path)
    tokens = {item["client_id"]: item["token"] for item in json.loads(path.read_text())["clients"]}
    app = create_app(tmp_path / "demo.sqlite3", clients_path=path, database_url=storage_url)
    with TestClient(app, base_url="http://localhost") as client:
        calls = []

        async def fake_command(payload=None, client_id="assistant", status=False):
            calls.append((payload, client_id))
            return {
                "reply": "Please provide a synthetic receipt.",
                "provider": "isolated-test",
                "model": "fixture",
                "citations": [],
                "findings": [],
                "tools": [],
                "model_calls": 1,
                "usage": None,
            }

        monkeypatch.setattr(app.state.chat, "command", fake_command)
        yield client, app, calls, tokens


def question(conversation=None):
    return {
        "conversation_id": conversation or str(uuid4()),
        "request_id": str(uuid4()),
        "message": "Help me investigate a payment.",
    }


def auth(tokens, profile="assistant"):
    return {"Authorization": f"Bearer {tokens[profile]}"}


def enable(app):
    app.state.chat.readiness = {"state": "ready", "detail": "Isolated test fixture only."}


def test_disconnected_chat_fails_explicitly_without_model_calls(chat):
    client, app, calls, tokens = chat
    status = client.get("/api/chat/status").json()
    assert status["state"] in {"disabled", "error"}
    assert client.get("/api/health").json()["ai_enabled"] is False
    assert client.post("/v1/chat/messages", json=question()).status_code == 401
    result = client.post("/v1/chat/messages", headers=auth(tokens), json=question())
    assert result.status_code == 503
    assert result.json()["detail"]["code"] == "model_not_ready"
    assert calls == []
    with app.state.store.connection() as connection:
        assert connection.execute("SELECT count(*) FROM chat_turns").fetchone()[0] == 0


def test_chat_uses_server_history_fixed_scope_and_idempotent_request_ids(chat):
    client, app, calls, tokens = chat
    enable(app)
    first = question()
    response = client.post("/v1/chat/messages", headers=auth(tokens), json=first)
    assert response.status_code == 200
    assert client.get("/api/integrations").json()["model_connected"] is True
    assert (
        client.post("/v1/chat/messages", headers=auth(tokens), json=first).json() == response.json()
    )
    assert len(calls) == 1
    second = question(first["conversation_id"])
    assert client.post("/v1/chat/messages", headers=auth(tokens), json=second).status_code == 200
    assert calls[1][0]["history"] == [
        {"role": "user", "content": first["message"]},
        {"role": "assistant", "content": response.json()["reply"]},
    ]
    assert calls[1][1] == "assistant"
    changed = {**first, "message": "A different action"}
    assert client.post("/v1/chat/messages", headers=auth(tokens), json=changed).status_code == 409
    forged = {**question(), "provider": "attacker", "history": [{"role": "system", "content": "x"}]}
    assert client.post("/v1/chat/messages", headers=auth(tokens), json=forged).status_code == 422
    assert len(calls) == 2


def test_conversation_ownership_permissions_and_changed_scope_are_enforced(chat):
    client, app, calls, tokens = chat
    enable(app)
    body = question()
    assert client.post("/v1/chat/messages", headers=auth(tokens), json=body).status_code == 200
    other = question(body["conversation_id"])
    assert (
        client.post(
            "/v1/chat/messages", headers=auth(tokens, "limited-reader"), json=other
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/v1/chat/messages", headers=auth(tokens, "connector"), json=question()
        ).status_code
        == 403
    )
    config = next(c for c in app.state.integration_clients.clients if c.client_id == "assistant")
    config.accounts = ["DEMO-001"]
    assert client.post("/v1/chat/messages", headers=auth(tokens), json=other).status_code == 403
    assert client.post("/v1/chat/messages", headers=auth(tokens), json=body).status_code == 409
    assert len(calls) == 1


def test_run_limits_reset_and_oversized_browser_requests(chat):
    client, app, calls, tokens = chat
    enable(app)
    for _ in range(10):
        assert (
            client.post("/v1/chat/messages", headers=auth(tokens), json=question()).status_code
            == 200
        )
    assert (
        client.post("/v1/chat/messages", headers=auth(tokens), json=question()).status_code == 429
    )
    assert len(calls) == 10
    demo_headers = {"X-PesaLens-Demo": "synthetic-only"}
    assert client.post("/api/demo/reset", headers=demo_headers).status_code == 200
    assert (
        client.post("/api/chat/messages", headers=demo_headers, json=question()).status_code == 200
    )
    assert client.post("/api/chat/messages", json=question()).status_code == 403
    oversized = client.post(
        "/api/chat/messages",
        headers={**demo_headers, "Content-Type": "application/json"},
        content=b"x" * 65537,
    )
    assert oversized.status_code == 413
    assert (
        client.post(
            "/v1/chat/messages", headers=auth(tokens), json={**question(), "message": "x" * 2001}
        ).status_code
        == 422
    )


def test_failed_attempt_does_not_retry_and_reset_during_turn_rejects_stale_response(
    chat, monkeypatch
):
    client, app, calls, tokens = chat
    enable(app)

    async def unavailable(*args):
        raise AccessError(503, "provider_rate_limit", "Model quota reached; not retried.")

    original = app.state.chat.command
    monkeypatch.setattr(app.state.chat, "command", unavailable)
    body = question()
    assert client.post("/v1/chat/messages", headers=auth(tokens), json=body).status_code == 503
    assert client.post("/v1/chat/messages", headers=auth(tokens), json=body).status_code == 409

    async def reset_during_turn(*args):
        result = await original(*args)
        app.state.store.reset()
        return result

    monkeypatch.setattr(app.state.chat, "command", reset_during_turn)
    assert (
        client.post("/v1/chat/messages", headers=auth(tokens), json=question()).status_code == 409
    )


def test_saved_history_restores_complete_answers_and_incomplete_attempts_without_model_calls(chat):
    client, app, calls, tokens = chat
    enable(app)
    first = question()
    answer = client.post("/v1/chat/messages", headers=auth(tokens), json=first).json()
    other = question()
    client.post("/v1/chat/messages", headers=auth(tokens), json=other)
    followup = question(first["conversation_id"])
    client.post("/v1/chat/messages", headers=auth(tokens), json=followup)
    incomplete = question(other["conversation_id"])
    app.state.chat.prepare(
        ChatRequest(**incomplete),
        app.state.integration_clients.authenticate(tokens["assistant"]),
    )
    app.state.chat.readiness = {"state": "disabled", "detail": "No model calls allowed."}
    history = client.get("/api/chat/history")
    assert history.status_code == 200
    conversations = history.json()["conversations"]
    assert [item["conversation_id"] for item in conversations] == [
        other["conversation_id"],
        first["conversation_id"],
    ]
    assert conversations[1]["turns"][0] == {
        "question": first["message"],
        "answer": answer,
        "error": None,
    }
    assert len(conversations[1]["turns"]) == 2
    assert conversations[0]["turns"][1]["answer"] is None
    assert "No request was retried" in conversations[0]["turns"][1]["error"]
    assert client.get("/v1/chat/history", headers=auth(tokens)).json() == history.json()
    restarted = create_app(
        app.state.store.path,
        clients_path=app.state.integration_clients.path,
        database_url=app.state.store.database_url,
    )
    with TestClient(restarted, base_url="http://localhost") as reopened:
        assert reopened.get("/api/chat/history").json() == history.json()
    assert len(calls) == 3


def test_saved_history_enforces_owner_scope_permissions_and_reset(chat):
    client, app, calls, tokens = chat
    enable(app)
    client.post("/v1/chat/messages", headers=auth(tokens), json=question())
    assert client.get("/v1/chat/history").status_code == 401
    assert client.get("/v1/chat/history", headers=auth(tokens, "connector")).status_code == 403
    assert (
        client.get("/v1/chat/history", headers=auth(tokens, "limited-reader")).json()[
            "conversations"
        ]
        == []
    )
    config = next(c for c in app.state.integration_clients.clients if c.client_id == "assistant")
    config.accounts = ["DEMO-001"]
    assert client.get("/api/chat/history").json()["conversations"] == []
    config.accounts = ["*"]
    assert len(client.get("/api/chat/history").json()["conversations"]) == 1
    app.state.store.reset()
    assert client.get("/api/chat/history").json()["conversations"] == []
    assert len(calls) == 1
