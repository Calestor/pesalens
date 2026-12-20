import base64
import csv
import io
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from dataclasses import asdict
from datetime import datetime, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from pesalens.contracts import BankPosting, C2BConfirmation, minor_units
from pesalens.main import create_app
from pesalens.rules import reconcile
from pesalens.store import DemoConflict, Store, load_fixture


@pytest.fixture
def store(tmp_path, storage_url):
    instance = Store(tmp_path / "demo.sqlite3", database_url=storage_url)
    instance.initialize()
    return instance


def test_synthetic_scenarios_are_computed_from_original_json(store):
    cases = store.list_cases()
    assert [case["finding"]["state"] for case in cases] == [
        "pending",
        "matched",
        "exception",
        "ambiguous",
        "exception",
    ]
    assert store.metadata()["counts"] == {
        "pending": 1,
        "matched": 1,
        "exception": 2,
        "ambiguous": 1,
    }
    original = load_fixture("scenarios.json")["c2b_confirmations"][0]
    detail = store.case("DEMO0000001")
    assert detail["evidence"][0]["payload"] == original
    assert detail["amount"] == "5000.00"
    assert "does not prove a missing credit" in detail["finding"]["explanation"]
    assert "amount" in store.case("DEMO0000003")["finding"]["explanation"]
    assert "destination account" in store.case("DEMO0000005")["finding"]["explanation"]


def test_delayed_bank_json_reconciles_once_and_survives_restart(store):
    assert store.simulate_bank_update() is True
    detail = store.case("DEMO0000001")
    assert detail["finding"]["state"] == "matched"
    assert (
        detail["evidence"][1]["payload"] == load_fixture("scenarios.json")["delayed_bank_posting"]
    )
    assert store.simulate_bank_update() is False
    assert store.case("DEMO0000001")["history"] == detail["history"]
    restarted = Store(store.path, database_url=store.database_url)
    restarted.initialize()
    assert restarted.case("DEMO0000001") == detail


def test_concurrent_repeated_bank_delivery_does_not_duplicate(store):
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: store.simulate_bank_update(), range(2)))
    assert sorted(results) == [False, True]
    assert len(store.case("DEMO0000001")["postings"]) == 1


def test_c2b_replay_is_idempotent_and_conflict_rolls_back(store):
    payload = load_fixture("scenarios.json")["c2b_confirmations"][0]
    original = store.case("DEMO0000001")
    assert store.ingest_c2b(payload) is False
    changed = {**payload, "TransAmount": "5001.00"}
    with pytest.raises(DemoConflict, match="conflicting payload"):
        store.ingest_c2b(changed)
    assert store.case("DEMO0000001") == original


def test_reset_replaces_demo_run_and_removes_simulation_and_drafts(store):
    before = store.metadata()["run_id"]
    baseline = store.case("DEMO0000001")
    store.escalation("DEMO0000001")
    store.simulate_bank_update()
    store.reset()
    assert store.metadata()["run_id"] != before
    after = store.case("DEMO0000001")
    assert after["finding"] == baseline["finding"]
    assert len(after["history"]) == len(baseline["history"])
    assert after["postings"] == []


@pytest.mark.parametrize("value", ["NaN", "Infinity", "-1", "0", "1.001", "bad", "1e20"])
def test_invalid_or_inexact_amounts_are_rejected(value):
    payload = load_fixture("scenarios.json")["c2b_confirmations"][0]
    with pytest.raises(ValidationError):
        C2BConfirmation.model_validate({**payload, "TransAmount": value})


def test_decimal_amounts_are_normalized_exactly_without_binary_float():
    assert minor_units("5000.10") == 500010
    assert minor_units("0.29") == 29
    assert Decimal(minor_units("0.29")) / 100 == Decimal("0.29")
    payload = load_fixture("scenarios.json")["c2b_confirmations"][0]
    with pytest.raises(ValidationError):
        C2BConfirmation.model_validate({**payload, "TransAmount": 0.29})
    with pytest.raises(ValidationError):
        C2BConfirmation.model_validate({**payload, "TransTime": "20260230090000"})
    bank = load_fixture("scenarios.json")["delayed_bank_posting"]
    with pytest.raises(ValidationError):
        BankPosting.model_validate({**bank, "posted_at": "2026-11-23T09:00:00"})


@pytest.mark.parametrize(
    "field,value",
    [
        ("account_reference", "DEMO-099"),
        ("amount_minor", 500001),
        ("currency", "USD"),
        ("direction", "debit"),
        ("status", "pending"),
        ("posted_at", "2026-11-23T08:59:59+03:00"),
        ("posted_at", "2026-11-24T09:00:01+03:00"),
    ],
)
def test_reference_alone_cannot_establish_a_match(store, field, value):
    payment = {
        "receipt": "DEMO0000001",
        "account_reference": "DEMO-001",
        "amount_minor": 500000,
        "currency": "KES",
        "occurred_at": "2026-11-23T09:00:00+03:00",
    }
    bank = {
        "external_reference": "DEMO0000001",
        "account_reference": "DEMO-001",
        "amount_minor": 500000,
        "currency": "KES",
        "direction": "credit",
        "status": "posted",
        "posted_at": "2026-11-23T09:06:00+03:00",
    }
    assert reconcile(payment, [bank]).state == "matched"
    assert reconcile(payment, [{**bank, field: value}]).state == "exception"
    assert reconcile(payment, [bank, deepcopy(bank)]).state == "ambiguous"
    assert reconcile(payment, [{**bank, "external_reference": "OTHER"}]).state == "pending"


@pytest.mark.parametrize(
    "posted_at,state",
    [
        ("9999-12-30T23:59:59+03:00", "exception"),
        ("9999-12-31T00:00:00+03:00", "matched"),
        ("9999-12-31T23:59:59+03:00", "matched"),
        ("2026-11-24T06:00:00+00:00", "matched"),
        ("2026-11-24T06:00:00.000001+00:00", "exception"),
    ],
)
def test_time_window_handles_date_limits_and_inclusive_timezone_boundaries(posted_at, state):
    payment = {
        "receipt": "DEMO0000001",
        "account_reference": "DEMO-001",
        "amount_minor": 500000,
        "currency": "KES",
        "occurred_at": (
            "9999-12-31T00:00:00+03:00"
            if posted_at.startswith("9999")
            else "2026-11-23T09:00:00+03:00"
        ),
    }
    bank = {
        "external_reference": payment["receipt"],
        "account_reference": payment["account_reference"],
        "amount_minor": payment["amount_minor"],
        "currency": "KES",
        "direction": "credit",
        "status": "posted",
        "posted_at": posted_at,
    }
    assert reconcile(payment, [bank]).state == state


def test_dashboard_ageing_boundaries_imported_records_and_future_evidence(store):
    fixture = load_fixture("scenarios.json")
    reference = datetime.fromisoformat(fixture["as_of"])
    for index, seconds in enumerate([0, 3599, 3600, 86399, 86400, 604799, 604800, -1], start=6):
        message = {
            **fixture["c2b_confirmations"][0],
            "TransID": f"DEMO{index:07d}",
            "BillRefNumber": f"DEMO-{index:03d}",
            "TransTime": (reference - timedelta(seconds=seconds)).strftime("%Y%m%d%H%M%S"),
        }
        assert store.ingest_c2b(message)
    dashboard = store.dashboard()
    assert dashboard["total"] == dashboard["unresolved_count"] == 13
    assert dashboard["ageing"] == {
        "under_1h": 7,
        "1h_to_24h": 2,
        "1d_to_7d": 2,
        "7d_plus": 1,
    }
    assert dashboard["after_reference_count"] == 1
    assert sum(dashboard["ageing"].values()) + dashboard["after_reference_count"] == 13
    assert dashboard["unresolved"][0]["receipt"] == "DEMO0000012"
    assert dashboard["unresolved"][0]["age_seconds"] == 604800
    assert dashboard["unresolved"][-1]["receipt"] == "DEMO0000013"
    assert dashboard["unresolved"][-1]["age_seconds"] is None
    assert (
        next(row for row in dashboard["unresolved"] if row["receipt"] == "DEMO0000006")[
            "age_seconds"
        ]
        == 0
    )


def test_dashboard_handles_an_empty_dataset(store):
    with store.connection() as connection:
        for table in ("history", "case_workflows", "cases", "payments"):
            connection.execute(f"DELETE FROM {table}")
    dashboard = store.dashboard()
    assert dashboard["total"] == dashboard["unresolved_count"] == 0
    assert dashboard["unresolved"] == []
    assert sum(dashboard["ageing"].values()) == 0
    assert sum(dashboard["findings"].values()) == 0
    assert sum(dashboard["progress"].values()) == 0


def test_api_actions_reports_and_explicit_failures(tmp_path):
    with TestClient(create_app(tmp_path / "api.sqlite3"), base_url="http://localhost") as client:
        headers = {"X-PesaLens-Demo": "synthetic-only"}
        assert client.get("/api/health").json()["ai_enabled"] is False
        assert client.post("/api/demo/reset").status_code == 403
        assert client.get("/api/cases/does-not-exist").status_code == 404
        assert len(client.get("/api/cases?q=demo-003").json()) == 1
        draft = client.post("/api/cases/DEMO0000003/escalation", headers=headers).json()
        assert draft["sent"] is False
        assert "7000.00" in draft["draft"]
        assert "Evidence IDs:" in draft["draft"]
        assert client.post("/api/cases/DEMO0000002/escalation", headers=headers).status_code == 409
        rows = list(csv.DictReader(io.StringIO(client.get("/api/reports/exceptions.csv").text)))
        assert len(rows) == 4
        assert all(row["mode"] == "SYNTHETIC DEMO" for row in rows)
        assert {row["receipt"] for row in rows} == {
            "DEMO0000001",
            "DEMO0000003",
            "DEMO0000004",
            "DEMO0000005",
        }
        assert client.post("/api/demo/bank-update", headers=headers).json()["created"] is True
        assert client.post("/api/demo/bank-update", headers=headers).json()["created"] is False
        assert client.get("/api/cases/DEMO0000001").json()["finding"]["state"] == "matched"
        assert client.post("/api/demo/reset", headers=headers).status_code == 200
        assert client.get("/api/cases/DEMO0000001").json()["finding"]["state"] == "pending"
        examples = client.get("/api/demo/contracts").json()
        assert len(examples["examples"]) == 4
        assert "reference JSON" in examples["supported_ingestion"]
        assert client.post("/api/payments", headers=headers).status_code == 404


def test_hosted_browser_auth_and_separate_presenter_secret(tmp_path, monkeypatch):
    monkeypatch.setenv("PESALENS_VIEWER_USERNAME", "poc-viewer")
    monkeypatch.setenv("PESALENS_VIEWER_PASSWORD", "viewer-password-with-24-characters")
    monkeypatch.setenv("PESALENS_PRESENTER_SECRET", "different-presenter-secret-24")
    monkeypatch.setenv("RENDER_EXTERNAL_HOSTNAME", "pesalens-demo.onrender.com")
    app = create_app(tmp_path / "hosted.sqlite3")
    viewer = base64.b64encode(b"poc-viewer:viewer-password-with-24-characters").decode()
    viewer_headers = {
        "Authorization": f"Basic {viewer}",
        "X-PesaLens-Demo": "synthetic-only",
    }
    with TestClient(app, base_url="https://pesalens-demo.onrender.com") as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.headers["strict-transport-security"] == "max-age=31536000"
        denied = client.get("/")
        assert denied.status_code == 401
        assert denied.headers["www-authenticate"].startswith('Basic realm="PesaLens POC"')
        assert client.get("/api/workspace").status_code == 401
        malformed = client.get("/api/workspace", headers={"Authorization": "Basic invalid"})
        assert malformed.status_code == 401
        workspace = client.get("/api/workspace", headers=viewer_headers)
        assert workspace.status_code == 200
        assert workspace.json()["metadata"]["presenter_secret_required"] is True
        assert workspace.headers["x-frame-options"] == "DENY"
        integration = client.get("/v1/capabilities")
        assert integration.status_code == 401
        assert integration.headers["www-authenticate"] == "Bearer"
        assert client.post("/api/demo/reset", headers=viewer_headers).status_code == 403
        wrong = {**viewer_headers, "X-PesaLens-Presenter": "wrong-presenter-secret"}
        assert client.post("/api/demo/reset", headers=wrong).status_code == 403
        allowed = {
            **viewer_headers,
            "X-PesaLens-Presenter": "different-presenter-secret-24",
        }
        assert client.post("/api/demo/reset", headers=allowed).status_code == 200


def test_hosted_access_configuration_fails_closed(tmp_path, monkeypatch):
    monkeypatch.setenv("PESALENS_VIEWER_PASSWORD", "viewer-password-with-24-characters")
    with pytest.raises(ValueError, match="Hosted access requires"):
        create_app(tmp_path / "invalid-hosted.sqlite3")


def test_render_configuration_refuses_public_or_ephemeral_startup(tmp_path, monkeypatch):
    monkeypatch.setenv("RENDER", "true")
    with pytest.raises(ValueError, match="private viewer and presenter"):
        create_app(tmp_path / "must-not-start.sqlite3")
    monkeypatch.setenv("PESALENS_VIEWER_USERNAME", "poc-viewer")
    monkeypatch.setenv("PESALENS_VIEWER_PASSWORD", "viewer-password-with-24-characters")
    monkeypatch.setenv("PESALENS_PRESENTER_SECRET", "different-presenter-secret-24")
    with pytest.raises(ValueError, match="PESALENS_DATABASE_URL"):
        create_app(tmp_path / "must-not-start.sqlite3")


def test_finding_is_a_serializable_explanation_not_an_ai_result(store):
    case = store.case("DEMO0000001")
    finding = reconcile(
        {**case, "amount_minor": minor_units(case["amount"])},
        [],
    )
    assert asdict(finding) == case["finding"]
