import csv
import io
import json
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from pesalens.access import create_credentials
from pesalens.main import create_app
from pesalens.store import DemoConflict


@pytest.fixture
def imports(tmp_path, storage_url):
    clients = tmp_path / "clients.json"
    create_credentials(clients)
    tokens = {
        item["client_id"]: item["token"] for item in json.loads(clients.read_text())["clients"]
    }
    app = create_app(tmp_path / "demo.sqlite3", clients_path=clients, database_url=storage_url)
    with TestClient(app, base_url="http://localhost") as client:
        yield client, app, tokens


def headers(tokens, key=None, profile="connector"):
    result = {"Authorization": f"Bearer {tokens[profile]}"}
    if key:
        result["Idempotency-Key"] = key
    return result


def sample(client, source="c2b"):
    response = client.get(f"/api/imports/templates/{source}.csv")
    assert response.status_code == 200
    return response.text


def preview(client, tokens, text, key="preview-key-001", source="c2b"):
    return client.post(
        "/v1/imports/preview",
        headers=headers(tokens, key),
        json={
            "source": source,
            "file_name": f"{source}.csv",
            "csv_text": text,
        },
    )


def commit(client, tokens, batch, key="commit-key-001"):
    return client.post(
        f"/v1/imports/{batch['id']}/commit",
        headers=headers(tokens, key),
        json={"run_id": batch["run_id"]},
    )


def test_preview_is_non_ingesting_and_atomic_commit_deduplicates_then_matches_bank(imports):
    client, app, tokens = imports
    text = sample(client)
    repeated = text + text.splitlines()[1] + "\r\n"
    response = preview(client, tokens, repeated)
    assert response.status_code == 200
    batch = response.json()
    assert batch["state"] == "ready"
    assert batch["duplicates"] == 1
    assert len(app.state.store.list_cases()) == 5
    assert preview(client, tokens, repeated).json() == batch
    assert preview(client, tokens, text).status_code == 409
    committed = commit(client, tokens, batch)
    assert committed.status_code == 200
    assert committed.json()["created"] == 1
    assert committed.json()["duplicates"] == 1
    assert commit(client, tokens, batch).json() == committed.json()
    assert commit(client, tokens, batch, "second-commit-key").json() == committed.json()
    assert len(app.state.store.list_cases()) == 6
    assert app.state.store.case("DEMO0000006")["finding"]["state"] == "pending"
    bank = preview(client, tokens, sample(client, "bank"), "bank-preview-key", "bank").json()
    assert commit(client, tokens, bank, "bank-commit-key").status_code == 200
    case = app.state.store.case("DEMO0000006")
    assert case["finding"]["state"] == "matched"
    assert case["evidence"][0]["payload"]["TransAmount"] == "1200.00"
    app.state.store.initialize()
    saved = client.get(f"/v1/imports/{batch['id']}", headers=headers(tokens)).json()
    assert saved == committed.json()
    workflow = client.get("/api/case-management/DEMO0000006").json()
    assert workflow["status"] == "open"


def test_concurrent_commit_replay_ingests_the_batch_once(imports):
    client, app, tokens = imports
    batch = preview(client, tokens, sample(client)).json()
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: commit(client, tokens, batch), range(2)))
    assert [response.status_code for response in responses] == [200, 200]
    assert responses[0].json() == responses[1].json()
    assert responses[0].json()["created"] == 1
    assert len(app.state.store.case("DEMO0000006")["evidence"]) == 1
    assert len(app.state.store.list_cases()) == 6


def test_invalid_or_conflicting_rows_block_all_rows_and_commit_rechecks_current_data(imports):
    client, app, tokens = imports
    text = sample(client)
    bad = (
        text
        + text.splitlines()[1].replace("DEMO0000006", "DEMO0000007").replace("1200.00", "-1")
        + "\n"
    )
    invalid = preview(client, tokens, bad).json()
    assert invalid["state"] == "invalid"
    assert invalid["rows"][1]["errors"]
    assert commit(client, tokens, invalid).status_code == 409
    assert len(app.state.store.list_cases()) == 5
    conflicting = text + text.splitlines()[1].replace("1200.00", "1201.00") + "\n"
    assert preview(client, tokens, conflicting, "in-file-conflict").json()["state"] == "invalid"
    good = text + text.splitlines()[1].replace("DEMO0000006", "DEMO0000007") + "\n"
    batch = preview(client, tokens, good, "ready-before-race").json()
    payload = next(csv.DictReader(io.StringIO(text)))
    payload["TransAmount"] = "1201.00"
    assert (
        client.post(
            "/v1/ingestion/c2b-confirmations", headers=headers(tokens), json=payload
        ).status_code
        == 200
    )
    result = commit(client, tokens, batch, "race-commit-key")
    assert result.status_code == 409
    assert "No rows were imported" in result.json()["detail"]
    assert [item["receipt"] for item in app.state.store.list_cases()] == [
        "DEMO0000001",
        "DEMO0000002",
        "DEMO0000003",
        "DEMO0000004",
        "DEMO0000005",
        "DEMO0000006",
    ]


def test_unexpected_mid_commit_conflict_rolls_back_evidence_workflow_and_batch(
    imports, monkeypatch
):
    client, app, tokens = imports
    text = sample(client)
    text += text.splitlines()[1].replace("DEMO0000006", "DEMO0000007") + "\n"
    batch = preview(client, tokens, text).json()
    original = app.state.store._c2b

    def conflict(connection, payload):
        if payload["TransID"] == "DEMO0000007":
            raise DemoConflict("Simulated transactional conflict.")
        return original(connection, payload)

    monkeypatch.setattr(app.state.store, "_c2b", conflict)
    assert commit(client, tokens, batch).status_code == 409
    assert len(app.state.store.list_cases()) == 5
    assert (
        client.get(f"/v1/imports/{batch['id']}", headers=headers(tokens)).json()["state"] == "ready"
    )
    with app.state.store.connection() as connection:
        assert connection.execute("SELECT count(*) FROM case_workflows").fetchone()[0] == 5
        assert (
            connection.execute(
                "SELECT count(*) FROM evidence WHERE event_key='c2b:DEMO0000006'"
            ).fetchone()[0]
            == 0
        )


def test_import_permissions_exact_scope_ownership_and_run_reset(imports):
    client, app, tokens = imports
    text = sample(client)
    assert client.get("/v1/imports").status_code == 401
    assert (
        client.get("/v1/imports", headers=headers(tokens, profile="assistant")).status_code == 403
    )
    batch = preview(client, tokens, text).json()
    assert (
        client.get(
            f"/v1/imports/{batch['id']}", headers=headers(tokens, profile="case-manager")
        ).status_code
        == 403
    )
    config = next(
        item for item in app.state.integration_clients.clients if item.client_id == "connector"
    )
    config.accounts = ["DEMO-006"]
    assert client.get(f"/v1/imports/{batch['id']}", headers=headers(tokens)).status_code == 403
    assert client.get("/v1/imports", headers=headers(tokens)).json()["batches"] == []
    assert (
        preview(
            client, tokens, text.replace("DEMO-006", "DEMO-007"), "wrong-account-key"
        ).status_code
        == 403
    )
    config.accounts = ["DEMO-005"]
    related = text.replace("DEMO0000006", " DEMO0000005 ").replace("DEMO-006", "DEMO-005")
    assert preview(client, tokens, related, "related-account-key").status_code == 403
    config.accounts = ["*"]
    wrong_run = client.post(
        f"/v1/imports/{batch['id']}/commit",
        headers=headers(tokens, "wrong-run-key"),
        json={"run_id": str(uuid4())},
    )
    assert wrong_run.status_code == 409
    assert (
        client.post(
            "/api/imports/preview",
            json={"source": "c2b", "file_name": "demo.csv", "csv_text": text},
        ).status_code
        == 403
    )
    app.state.store.reset()
    assert client.get("/v1/imports", headers=headers(tokens)).json()["batches"] == []
    assert commit(client, tokens, batch).status_code == 404


def test_csv_encoding_structure_limits_and_bom_are_explicit(imports):
    client, app, tokens = imports
    text = sample(client)
    assert preview(client, tokens, "\ufeff" + text).status_code == 200
    for index, bad in enumerate(
        [
            text.replace("TransID", "WrongColumn"),
            text.splitlines()[0] + "\n",
            text.splitlines()[0] + '\n"unclosed',
            text + ("\x00"),
            text + text.splitlines()[1] * 1000,
            text + (text.splitlines()[1] + "\n") * 100,
        ]
    ):
        assert preview(client, tokens, bad, f"invalid-csv-{index:03d}").status_code in (413, 422)
    mismatched = preview(
        client, tokens, text.splitlines()[0] + "\nonly,two\n", "short-record-key"
    ).json()
    assert mismatched["state"] == "invalid"
    assert "cells" in mismatched["rows"][0]["errors"][0]
    assert len(app.state.store.list_cases()) == 5
