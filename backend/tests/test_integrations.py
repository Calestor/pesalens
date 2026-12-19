import json
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy

import pytest
from fastapi.testclient import TestClient

from pesalens.access import (
    AccessError,
    ClientRegistry,
    Principal,
    create_credentials,
    enable_case_management,
)
from pesalens.main import create_app
from pesalens.store import load_fixture


@pytest.fixture
def api(tmp_path, storage_url):
    path = tmp_path / "clients.json"
    create_credentials(path)
    config = json.loads(path.read_text())
    tokens = {item["client_id"]: item["token"] for item in config["clients"]}
    app = create_app(tmp_path / "demo.sqlite3", clients_path=path, database_url=storage_url)
    with TestClient(app, base_url="http://localhost") as client:
        yield client, tokens, app.state.store


def headers(tokens, client="assistant", key=None):
    result = {"Authorization": f"Bearer {tokens[client]}"}
    if key:
        result["Idempotency-Key"] = key
    return result


def test_case_workflow_assignment_resolution_notes_replay_and_reopening(api):
    client, tokens, store = api
    path = "/v1/cases/DEMO0000003/workflow"
    original = store.case("DEMO0000003")
    current = client.get(path, headers=headers(tokens)).json()
    assert current["status"] == "open"
    assert current["can_manage"] is False
    body = {
        "run_id": current["run_id"],
        "expected_version": current["version"],
        "status": "in_progress",
        "assignee": "DEMO-OPS-001",
    }
    key = headers(tokens, "case-manager", "workflow-assignment-001")
    changed = client.post(path, headers=key, json=body)
    assert changed.status_code == 200
    assert changed.json()["version"] == 2
    assert client.post(path, headers=key, json=body).json() == changed.json()
    assert client.post(path, headers=key, json={**body, "assignee": None}).status_code == 409
    assert (
        client.post(
            path, headers=headers(tokens, "case-manager", "stale-version-key"), json=body
        ).status_code
        == 409
    )
    resolution = {**body, "expected_version": 2, "status": "resolved"}
    assert (
        client.post(
            path, headers=headers(tokens, "case-manager", "resolve-case-key"), json=resolution
        ).status_code
        == 422
    )
    resolution["reason"] = "Synthetic discrepancy reviewed; follow-up assigned outside this case."
    resolved = client.post(
        path, headers=headers(tokens, "case-manager", "resolve-case-key"), json=resolution
    )
    assert resolved.status_code == 200
    assert resolved.json()["resolution_reason"] == resolution["reason"]
    assert store.case("DEMO0000003")["finding"] == original["finding"]
    assert store.case("DEMO0000003")["evidence"] == original["evidence"]
    assert (
        client.post(
            path,
            headers=headers(tokens, "case-manager", "invalid-reopen-key"),
            json={**body, "expected_version": 3},
        ).status_code
        == 409
    )
    reopened = client.post(
        path,
        headers=headers(tokens, "case-manager", "reopen-case-key"),
        json={**body, "expected_version": 3, "status": "open"},
    ).json()
    assert reopened["status"] == "open"
    assert reopened["resolution_reason"] is None
    notes_path = "/v1/cases/DEMO0000003/notes"
    note = {
        "run_id": current["run_id"],
        "note": "Synthetic review note <script>not executable</script>",
    }
    note_headers = headers(tokens, "case-manager", "append-note-001")
    recorded = client.post(notes_path, headers=note_headers, json=note)
    assert recorded.status_code == 200
    assert client.post(notes_path, headers=note_headers, json=note).json() == recorded.json()
    assert recorded.json()["notes"][0]["actor"] == "case-manager"
    assert recorded.json()["notes"][0]["note"] == note["note"]
    assert len(recorded.json()["notes"]) == 1
    assert len(recorded.json()["history"]) == 4
    assert "Client case-manager" in recorded.json()["history"][0]["description"]


def test_concurrent_workflow_updates_preserve_optimistic_versioning(api):
    client, tokens, store = api
    path = "/v1/cases/DEMO0000003/workflow"
    current = client.get(path, headers=headers(tokens, "case-manager")).json()
    body = {
        "run_id": current["run_id"],
        "expected_version": current["version"],
        "status": "in_progress",
        "assignee": "DEMO-OPS-001",
    }

    def update(index):
        return client.post(
            path,
            headers=headers(tokens, "case-manager", f"concurrent-workflow-{index}"),
            json=body,
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(update, range(2)))
    assert sorted(response.status_code for response in responses) == [200, 409]
    saved = client.get(path, headers=headers(tokens, "case-manager")).json()
    assert saved["version"] == 2
    assert len(saved["history"]) == 1
    assert store.case("DEMO0000003")["finding"]["state"] == "exception"


def test_case_management_permissions_related_account_scope_and_browser_boundary(api):
    client, tokens, store = api
    path = "/v1/cases/DEMO0000001/workflow"
    assert client.get(path).status_code == 401
    current = client.get(path, headers=headers(tokens)).json()
    body = {
        "run_id": current["run_id"],
        "expected_version": 1,
        "status": "waiting",
        "assignee": None,
    }
    for profile in ("assistant", "connector", "limited-reader"):
        assert (
            client.post(
                path, headers=headers(tokens, profile, "unauthorized-case-key"), json=body
            ).status_code
            == 403
        )
    assert (
        client.get(
            "/v1/cases/DEMO0000003/workflow", headers=headers(tokens, "limited-reader")
        ).status_code
        == 403
    )
    restricted = Principal(
        "restricted-manager",
        frozenset({"payments:read", "cases:read", "cases:manage"}),
        frozenset({"DEMO-005"}),
    )
    with pytest.raises(AccessError):
        store.case_workflow("DEMO0000005", restricted)
    assert client.get("/api/case-management/DEMO0000001").status_code == 200
    assert client.post("/api/case-management/DEMO0000001", json=body).status_code == 403
    demo = {"X-PesaLens-Demo": "synthetic-only", "Idempotency-Key": "browser-case-key"}
    assert (
        client.post("/api/case-management/DEMO0000001", headers=demo, json=body).status_code == 200
    )
    invalid = {**body, "expected_version": 2, "assignee": "Real staff identity"}
    assert (
        client.post("/api/case-management/DEMO0000001", headers=demo, json=invalid).status_code
        == 422
    )
    oversized = client.post(
        "/api/case-management/DEMO0000001/notes",
        headers={**demo, "Content-Type": "application/json"},
        content=b"x" * 65537,
    )
    assert oversized.status_code == 413
    assert (
        client.post(
            "/v1/cases/DEMO0000001/notes",
            headers=headers(tokens, "case-manager", "blank-note-key"),
            json={"run_id": current["run_id"], "note": "   "},
        ).status_code
        == 422
    )


def test_case_workflow_migrates_existing_data_survives_restart_and_rejects_old_run(api):
    client, tokens, store = api
    path = "/v1/cases/DEMO0000001/workflow"
    current = client.get(path, headers=headers(tokens)).json()
    body = {
        "run_id": current["run_id"],
        "expected_version": 1,
        "status": "waiting",
        "assignee": None,
    }
    assert (
        client.post(
            path, headers=headers(tokens, "case-manager", "persistent-case-key"), json=body
        ).status_code
        == 200
    )
    store.initialize()
    assert client.get(path, headers=headers(tokens)).json()["status"] == "waiting"
    store.reset()
    reset = client.get(path, headers=headers(tokens)).json()
    assert reset["status"] == "open"
    assert reset["version"] == 1
    assert reset["notes"] == []
    assert reset["history"] == []
    assert (
        client.post(
            path, headers=headers(tokens, "case-manager", "persistent-case-key"), json=body
        ).status_code
        == 409
    )
    with store.connection() as connection:
        connection.execute("DROP TABLE case_notes")
        connection.execute("DROP TABLE case_workflows")
    evidence = store.case("DEMO0000001")["evidence"]
    store.initialize()
    assert client.get(path, headers=headers(tokens)).json()["status"] == "open"
    assert store.case("DEMO0000001")["evidence"] == evidence


def test_enabling_case_manager_preserves_existing_credentials_scopes_and_chat(tmp_path):
    path = tmp_path / "clients.json"
    create_credentials(path)
    original = json.loads(path.read_text())
    original["clients"] = [
        item for item in original["clients"] if item["client_id"] != "case-manager"
    ]
    path.write_text(json.dumps(original))
    enable_case_management(path)
    updated = json.loads(path.read_text())
    assert updated["clients"][:-1] == original["clients"]
    assert updated["clients"][-1]["permissions"] == ["payments:read", "cases:read", "cases:manage"]
    assert path.stat().st_mode & 0o077 == 0
    enable_case_management(path)
    assert json.loads(path.read_text()) == updated
    assert len(ClientRegistry(path).clients) == 4


def test_bearer_authentication_permissions_and_scope_arguments(api):
    client, tokens, store = api
    assert client.get("/v1/capabilities").status_code == 401
    assert (
        client.get("/v1/capabilities", headers={"Authorization": "Bearer invalid"}).status_code
        == 401
    )
    assert (
        client.get("/v1/capabilities", headers=headers(tokens)).json()["model_connected"] is False
    )
    result = client.post(
        "/v1/payments/search", headers=headers(tokens, "limited-reader"), json={"query": "DEMO"}
    ).json()
    assert result["total"] == 1
    assert result["items"][0]["receipt"] == "DEMO0000001"
    assert (
        client.get("/v1/cases/DEMO0000003", headers=headers(tokens, "limited-reader")).status_code
        == 403
    )
    assert (
        client.get(
            "/v1/payments/DEMO0000003/evidence", headers=headers(tokens, "limited-reader")
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/v1/payments/search", headers=headers(tokens, "connector"), json={"query": "DEMO"}
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/v1/payments/search",
            headers=headers(tokens, "limited-reader"),
            json={"query": "DEMO", "accounts": ["*"]},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/v1/cases/DEMO0000001/escalations",
            headers=headers(tokens, "limited-reader", "denied-action-001"),
        ).status_code
        == 403
    )
    with store.connection() as connection:
        denied = connection.execute(
            "SELECT count(*) FROM integration_audit WHERE outcome='denied_or_failed'"
        ).fetchone()[0]
    assert denied == 4


def test_inbound_json_is_preserved_deduplicated_and_reconciled(api):
    client, tokens, store = api
    message = deepcopy(load_fixture("scenarios.json")["c2b_confirmations"][0])
    message.update(TransID="DEMO0000006", BillRefNumber="DEMO-006", TransAmount="5000.10")
    message["ThirdPartyTransID"] = "DEMO-ADAPTER-REFERENCE"
    assert (
        client.post(
            "/v1/ingestion/c2b-confirmations", headers=headers(tokens), json=message
        ).status_code
        == 403
    )
    first = client.post(
        "/v1/ingestion/c2b-confirmations", headers=headers(tokens, "connector"), json=message
    )
    assert first.status_code == 200
    assert first.json()["created"] is True
    replay = client.post(
        "/v1/ingestion/c2b-confirmations",
        headers=headers(tokens, "connector"),
        json=dict(reversed(list(message.items()))),
    )
    assert replay.json()["duplicate"] is True
    case = client.get("/v1/cases/DEMO0000006", headers=headers(tokens)).json()
    assert case["evidence"][0]["payload"] == message
    assert case["finding"]["state"] == "pending"
    assert (
        client.post(
            "/v1/ingestion/c2b-confirmations",
            headers=headers(tokens, "connector"),
            json={**message, "TransAmount": "5000.11"},
        ).status_code
        == 409
    )
    bank = deepcopy(load_fixture("scenarios.json")["delayed_bank_posting"])
    bank.update(
        entry_id="DEMO-POST-006",
        external_reference="DEMO0000006",
        account_reference="DEMO-006",
        amount="5000.10",
    )
    assert (
        client.post(
            "/v1/ingestion/bank-postings", headers=headers(tokens, "connector"), json=bank
        ).json()["created"]
        is True
    )
    assert (
        client.post(
            "/v1/ingestion/bank-postings", headers=headers(tokens, "connector"), json=bank
        ).json()["duplicate"]
        is True
    )
    assert store.case("DEMO0000006")["finding"]["state"] == "matched"
    result = client.get("/v1/payments/DEMO0000006/bank-evidence", headers=headers(tokens)).json()
    assert len(result["evidence"]) == 1
    assert result["evidence"][0]["payload"] == bank
    assert (
        client.get("/v1/cases/DEMO0000006", headers=headers(tokens, "limited-reader")).status_code
        == 403
    )


def test_bank_evidence_outside_scope_is_not_returned_even_when_case_is_in_scope(api):
    client, tokens, store = api
    limited = Principal("limited-five", frozenset({"cases:read"}), frozenset({"DEMO-005"}))
    with pytest.raises(AccessError):
        client.app.state.integration_service.case(limited, "DEMO0000005")
    writer = Principal("writer", frozenset({"evidence:write"}), frozenset({"DEMO-001"}))
    bank = deepcopy(load_fixture("scenarios.json")["delayed_bank_posting"])
    bank.update(
        entry_id="DEMO-POST-006", external_reference="DEMO0000006", account_reference="DEMO-001"
    )
    assert store.ingest_bank(bank, writer)
    confirmation = deepcopy(load_fixture("scenarios.json")["c2b_confirmations"][0])
    confirmation.update(TransID="DEMO0000006", BillRefNumber="DEMO-006")
    writer_six = Principal("writer-six", frozenset({"evidence:write"}), frozenset({"DEMO-006"}))
    with pytest.raises(AccessError):
        store.ingest_c2b(confirmation, writer_six)
    assert not store.list_cases("DEMO0000006")


def test_escalations_are_idempotent_and_keys_cannot_change_target(api):
    client, tokens, store = api
    auth = headers(tokens, key="escalate-demo-001")
    first = client.post("/v1/cases/DEMO0000001/escalations", headers=auth)
    assert first.status_code == 200
    baseline = store.case("DEMO0000001")["history"]
    assert client.post("/v1/cases/DEMO0000001/escalations", headers=auth).json() == first.json()
    assert store.case("DEMO0000001")["history"] == baseline
    assert client.post("/v1/cases/DEMO0000003/escalations", headers=auth).status_code == 409
    assert (
        client.post("/v1/cases/DEMO0000003/escalations", headers=headers(tokens)).status_code == 422
    )
    store.simulate_bank_update()
    replay = client.post("/v1/cases/DEMO0000001/escalations", headers=auth).json()
    assert replay == first.json()
    assert replay["created_at"]
    assert replay["case_finding_code"] == "bank_evidence_pending"
    assert (
        client.post(
            "/v1/cases/DEMO0000001/escalations",
            headers=headers(tokens, key="new-matched-case-key"),
        ).status_code
        == 409
    )


def test_padded_c2b_receipt_cannot_bypass_related_account_authorization(api):
    client, tokens, store = api
    bank = deepcopy(load_fixture("scenarios.json")["delayed_bank_posting"])
    bank.update(
        entry_id="DEMO-POST-006", external_reference="DEMO0000006", account_reference="DEMO-001"
    )
    assert (
        client.post(
            "/v1/ingestion/bank-postings", headers=headers(tokens, "connector"), json=bank
        ).status_code
        == 200
    )
    connector = next(
        item
        for item in client.app.state.integration_clients.clients
        if item.client_id == "connector"
    )
    connector.accounts = ["DEMO-006"]
    confirmation = deepcopy(load_fixture("scenarios.json")["c2b_confirmations"][0])
    confirmation.update(TransID=" DEMO0000006 ", BillRefNumber=" DEMO-006 ")
    denied = client.post(
        "/v1/ingestion/c2b-confirmations",
        headers=headers(tokens, "connector"),
        json=confirmation,
    )
    assert denied.status_code == 403
    assert denied.json()["detail"]["code"] == "account_denied"
    assert not store.list_cases("DEMO0000006")
    connector.accounts = ["DEMO-001", "DEMO-006"]
    allowed = client.post(
        "/v1/ingestion/c2b-confirmations",
        headers=headers(tokens, "connector"),
        json=confirmation,
    )
    assert allowed.status_code == 200
    case = store.case("DEMO0000006")
    assert case["account_reference"] == "DEMO-006"
    assert (
        next(item for item in case["evidence"] if item["id"] == case["evidence_id"])["payload"]
        == confirmation
    )


@pytest.mark.parametrize(
    "accounts",
    [
        ["DEMO-001"],
        ["DEMO-001", "DEMO-003", "DEMO-004", "DEMO-005"],
    ],
)
def test_report_replay_rechecks_current_payment_and_related_bank_account_scope(api, accounts):
    client, tokens, store = api
    auth = headers(tokens, key="report-scope-replay")
    first = client.post("/v1/reports", headers=auth, json={})
    assert first.status_code == 201
    assistant = next(
        item
        for item in client.app.state.integration_clients.clients
        if item.client_id == "assistant"
    )
    assistant.accounts = accounts
    replay = client.post("/v1/reports", headers=auth, json={})
    assert replay.status_code == 403
    assert replay.json()["detail"]["code"] == "account_denied"
    assert (
        client.get(f"/v1/reports/{first.json()['id']}", headers=headers(tokens)).status_code == 403
    )
    assistant.accounts = ["*"]
    assert client.post("/v1/reports", headers=auth, json={}).json() == first.json()


def test_maximum_year_evidence_ingestion_reconciles_without_overflow(api):
    client, tokens, store = api
    confirmation = deepcopy(load_fixture("scenarios.json")["c2b_confirmations"][0])
    confirmation.update(TransID="DEMO0000006", BillRefNumber="DEMO-006", TransTime="99991231235900")
    assert (
        client.post(
            "/v1/ingestion/c2b-confirmations",
            headers=headers(tokens, "connector"),
            json=confirmation,
        ).status_code
        == 200
    )
    bank = deepcopy(load_fixture("scenarios.json")["delayed_bank_posting"])
    bank.update(
        entry_id="DEMO-POST-006",
        external_reference="DEMO0000006",
        account_reference="DEMO-006",
        posted_at="9999-12-31T23:59:01+03:00",
    )
    response = client.post(
        "/v1/ingestion/bank-postings", headers=headers(tokens, "connector"), json=bank
    )
    assert response.status_code == 200
    assert store.case("DEMO0000006")["finding"]["state"] == "matched"
    assert store.case("DEMO0000006")["postings"][0]["entry_id"] == bank["entry_id"]


def test_dashboard_reads_current_findings_and_workflow_without_mutating_records(api):
    client, tokens, store = api
    tables = (
        "metadata",
        "evidence",
        "payments",
        "postings",
        "cases",
        "history",
        "integration_audit",
        "reports",
        "idempotent_responses",
        "chat_turns",
        "case_workflows",
        "case_notes",
        "import_batches",
    )

    def records():
        with store.connection() as connection:
            connection.begin_read()
            return {
                table: sorted(
                    json.dumps(dict(row), sort_keys=True)
                    for row in connection.execute(f"SELECT * FROM {table}")
                )
                for table in tables
            }

    before = records()
    response = client.get("/api/dashboard")
    assert response.status_code == 200
    initial = response.json()
    assert initial["total"] == 5
    assert initial["unresolved_count"] == 5
    assert initial["findings"] == {"matched": 1, "pending": 1, "exception": 2, "ambiguous": 1}
    assert initial["progress"] == {"open": 5, "in_progress": 0, "waiting": 0, "resolved": 0}
    assert initial["unresolved"][0]["receipt"] == "DEMO0000001"
    assert initial["unresolved"][0]["age_seconds"] == 600
    assert initial["reference_at"] == load_fixture("scenarios.json")["as_of"]
    assert records() == before
    workflow = client.get("/api/case-management/DEMO0000003").json()
    assert (
        client.post(
            "/v1/cases/DEMO0000003/workflow",
            headers=headers(tokens, "case-manager", "dashboard-resolve"),
            json={
                "run_id": workflow["run_id"],
                "expected_version": workflow["version"],
                "status": "resolved",
                "assignee": "DEMO-OPS-001",
                "reason": "Synthetic discrepancy reviewed separately from accounting.",
            },
        ).status_code
        == 200
    )
    store.simulate_bank_update()
    updated = client.get("/api/dashboard").json()
    assert updated["findings"] == {"matched": 2, "pending": 0, "exception": 2, "ambiguous": 1}
    assert updated["progress"]["resolved"] == 1
    assert updated["unresolved_count"] == 4
    assert all(row["receipt"] != "DEMO0000003" for row in updated["unresolved"])
    assert (
        next(row for row in updated["unresolved"] if row["receipt"] == "DEMO0000001")["finding"]
        == "matched"
    )
    assert sum(updated["ageing"].values()) == 4
    assert updated["reference_at"] == initial["reference_at"]
    store.reset()
    reset = client.get("/api/dashboard").json()
    assert reset["run_id"] != initial["run_id"]
    assert reset["progress"]["resolved"] == 0
    assert reset["unresolved_count"] == 5


def test_reports_are_scoped_owned_immutable_and_idempotent(api):
    client, tokens, store = api
    auth = headers(tokens, "limited-reader", "report-demo-001")
    first = client.post("/v1/reports", headers=auth, json={"kind": "exceptions"})
    assert first.status_code == 201
    report = first.json()
    assert [row["receipt"] for row in report["rows"]] == ["DEMO0000001"]
    assert report["rows"][0]["evidence"][0]["sha256"]
    assert report["evidence_cutoff_received_at"]
    assert client.post("/v1/reports", headers=auth, json={}).json() == report
    store.simulate_bank_update()
    assert (
        client.get(f"/v1/reports/{report['id']}", headers=headers(tokens, "limited-reader")).json()
        == report
    )
    assert client.get(f"/v1/reports/{report['id']}", headers=headers(tokens)).status_code == 403
    next_report = client.post(
        "/v1/reports",
        headers=headers(tokens, "limited-reader", "report-demo-002"),
        json={"kind": "exceptions"},
    ).json()
    assert next_report["id"] != report["id"]
    assert next_report["rows"] == []
    assert next_report["evidence_cutoff_received_at"] is None
    store.reset()
    assert (
        client.get(
            f"/v1/reports/{report['id']}", headers=headers(tokens, "limited-reader")
        ).status_code
        == 404
    )


def test_integration_contract_bounds_and_openapi(api):
    client, tokens, store = api
    assert (
        client.post(
            "/v1/payments/search", headers=headers(tokens), json={"query": "DEMO", "limit": 51}
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/v1/payments/search", headers=headers(tokens), json={"query": "DEMO", "offset": -1}
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/v1/ingestion/c2b-confirmations",
            headers=headers(tokens, "connector"),
            content='{"extra":"' + "x" * 65536 + '"}',
        ).status_code
        == 413
    )
    payload = load_fixture("scenarios.json")["c2b_confirmations"][0]
    assert (
        client.post(
            "/v1/ingestion/c2b-confirmations",
            headers=headers(tokens, "connector"),
            json={**payload, "TransAmount": 0.29},
        ).status_code
        == 422
    )
    assert client.post("/v1/status-checks", headers=headers(tokens), json={}).status_code == 404
    schema = client.get("/openapi.json").json()
    search = schema["paths"]["/v1/payments/search"]["post"]
    assert search["security"] == [{"HTTPBearer": []}]
    assert search["responses"]["200"]["content"]["application/json"]["schema"]["$ref"].endswith(
        "/SearchResponse"
    )
    ingestion = schema["paths"]["/v1/ingestion/c2b-confirmations"]["post"]
    assert ingestion["requestBody"]["content"]["application/json"]["schema"]["$ref"].endswith(
        "/C2BConfirmation"
    )


def test_missing_configuration_fails_explicitly_and_credentials_are_owner_only(tmp_path):
    path = tmp_path / "clients.json"
    with TestClient(
        create_app(tmp_path / "empty.sqlite3", clients_path=path), base_url="http://localhost"
    ) as client:
        response = client.get("/v1/capabilities", headers={"Authorization": "Bearer unknown"})
        assert response.status_code == 503
        assert response.json()["detail"]["code"] == "integration_not_configured"
    create_credentials(path)
    assert path.stat().st_mode & 0o777 == 0o600
    with pytest.raises(FileExistsError):
        create_credentials(path)
    path.chmod(0o644)
    with pytest.raises(RuntimeError, match="Invalid demo integration credentials"):
        ClientRegistry(path)
