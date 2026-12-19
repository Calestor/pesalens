from concurrent.futures import ThreadPoolExecutor

import psycopg
import pytest

from pesalens.access import Principal
from pesalens.store import Store, load_fixture


@pytest.fixture
def store(tmp_path, storage_url):
    instance = Store(tmp_path / "demo.sqlite3", database_url=storage_url)
    instance.initialize()
    return instance


def test_large_minor_units_evidence_and_run_survive_reinitialization(store):
    payload = {
        **load_fixture("scenarios.json")["c2b_confirmations"][0],
        "TransID": "DEMO0000006",
        "TransAmount": "999999999999.99",
    }
    assert store.ingest_c2b(payload) is True
    before = store.case(payload["TransID"])
    run_id = store.metadata()["run_id"]
    assert before["amount"] == payload["TransAmount"]
    restarted = Store(store.path, database_url=store.database_url)
    restarted.initialize()
    assert restarted.metadata()["run_id"] == run_id
    assert restarted.case(payload["TransID"]) == before


def test_concurrent_report_replays_commit_one_snapshot(store):
    principal = Principal("assistant", frozenset({"reports:create"}), frozenset({"*"}))
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(
            pool.map(lambda _: store.create_report(principal, "same-report-key"), range(2))
        )
    assert results[0] == results[1]
    with store.connection() as connection:
        assert connection.execute("SELECT count(*) FROM reports").fetchone()[0] == 1
        assert (
            connection.execute(
                "SELECT count(*) FROM integration_audit WHERE action='request_report'"
            ).fetchone()[0]
            == 1
        )


def test_postgres_failure_does_not_create_a_sqlite_fallback(tmp_path):
    path = tmp_path / "must-not-exist.sqlite3"
    store = Store(path, database_url="postgresql://localhost:1/pesalens?connect_timeout=1")
    with pytest.raises(psycopg.OperationalError):
        store.initialize()
    assert not path.exists()


def test_postgres_read_snapshot_is_consistent_during_a_committed_write(store):
    if not store.database_url:
        pytest.skip("Requires PESALENS_TEST_POSTGRES_URL and a disposable PostgreSQL server.")
    with store.connection() as connection:
        connection.begin_read()
        statement = "SELECT count(*) AS total FROM postings WHERE external_reference='DEMO0000001'"
        assert connection.execute(statement).fetchone()["total"] == 0
        with ThreadPoolExecutor(max_workers=1) as pool:
            assert pool.submit(store.simulate_bank_update).result(timeout=10) is True
        assert connection.execute(statement).fetchone()["total"] == 0
    assert store.case("DEMO0000001")["finding"]["state"] == "matched"


def test_postgres_rejects_an_unknown_schema_and_keeps_tables_private(store):
    if not store.database_url:
        pytest.skip("Requires PESALENS_TEST_POSTGRES_URL and a disposable PostgreSQL server.")
    before = store.metadata()["run_id"]
    with store.connection() as connection:
        rows = connection.execute(
            "SELECT relname,relrowsecurity FROM pg_class JOIN pg_namespace "
            "ON pg_namespace.oid=pg_class.relnamespace "
            "WHERE nspname='pesalens' AND relkind='r'"
        ).fetchall()
        assert len(rows) == 14
        assert all(row["relrowsecurity"] for row in rows)
        connection.execute("UPDATE schema_version SET version=2")
    try:
        with pytest.raises(RuntimeError, match="Unsupported PesaLens PostgreSQL schema"):
            store.initialize()
        assert store.metadata()["run_id"] == before
    finally:
        with store.connection() as connection:
            connection.execute("UPDATE schema_version SET version=1")
