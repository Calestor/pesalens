import hashlib
import json
import sqlite3
from contextlib import contextmanager
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional, Union
from uuid import uuid4

from .access import AccessError, Principal
from .contracts import BankPosting, C2BConfirmation, minor_units
from .database import PostgreSQLConnection, SQLiteConnection, connect_postgres
from .integration_contracts import DEMO_ASSIGNEES, CaseNoteRequest, WorkflowUpdate
from .rules import RULE_VERSION, reconcile

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures"


class DemoConflict(Exception):
    pass


class CaseNotFound(Exception):
    pass


def load_fixture(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text())


def money(amount: int) -> str:
    return f"{amount // 100}.{amount % 100:02d}"


class Store:
    def __init__(self, path: Path, database_url: Optional[str] = None):
        self.path = path
        self.database_url = database_url
        if database_url is not None and not database_url.startswith(
            ("postgresql://", "postgres://")
        ):
            raise ValueError("PESALENS_DATABASE_URL must be a PostgreSQL connection URL.")

    @contextmanager
    def connection(self):
        if self.database_url:
            with connect_postgres(self.database_url) as connection:
                yield PostgreSQLConnection(connection)
            return
        connection = sqlite3.connect(self.path, timeout=10, factory=SQLiteConnection)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def initialize(self):
        if self.database_url:
            with self.connection() as connection:
                connection.initialize()
                self._initialize_records(connection)
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connection() as connection:
            connection.executescript("""
                CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS evidence (
                    id INTEGER PRIMARY KEY,
                    event_key TEXT NOT NULL UNIQUE,
                    source TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    sha256 TEXT NOT NULL,
                    recorded_at TEXT NOT NULL,
                    received_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS payments (
                    receipt TEXT PRIMARY KEY,
                    account_reference TEXT NOT NULL,
                    amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
                    currency TEXT NOT NULL,
                    occurred_at TEXT NOT NULL,
                    evidence_id INTEGER NOT NULL REFERENCES evidence(id)
                );
                CREATE TABLE IF NOT EXISTS postings (
                    entry_id TEXT PRIMARY KEY,
                    external_reference TEXT NOT NULL,
                    account_reference TEXT NOT NULL,
                    amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
                    currency TEXT NOT NULL,
                    direction TEXT NOT NULL,
                    status TEXT NOT NULL,
                    posted_at TEXT NOT NULL,
                    evidence_id INTEGER NOT NULL REFERENCES evidence(id)
                );
                CREATE TABLE IF NOT EXISTS cases (
                    receipt TEXT PRIMARY KEY REFERENCES payments(receipt),
                    finding TEXT NOT NULL,
                    rule_version TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS history (
                    id INTEGER PRIMARY KEY,
                    receipt TEXT NOT NULL REFERENCES payments(receipt),
                    kind TEXT NOT NULL,
                    description TEXT NOT NULL,
                    at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS postings_reference ON postings(external_reference);
                CREATE TABLE IF NOT EXISTS integration_audit (
                    id INTEGER PRIMARY KEY,
                    client_id TEXT NOT NULL,
                    action TEXT NOT NULL,
                    target TEXT NOT NULL,
                    outcome TEXT NOT NULL,
                    at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS reports (
                    id TEXT PRIMARY KEY,
                    client_id TEXT NOT NULL,
                    payload TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS idempotent_responses (
                    client_id TEXT NOT NULL,
                    operation TEXT NOT NULL,
                    request_key TEXT NOT NULL,
                    target TEXT NOT NULL,
                    response TEXT NOT NULL,
                    PRIMARY KEY(client_id, operation, request_key)
                );
                CREATE TABLE IF NOT EXISTS chat_turns (
                    request_id TEXT PRIMARY KEY,
                    conversation_id TEXT NOT NULL,
                    client_id TEXT NOT NULL,
                    message TEXT NOT NULL,
                    response TEXT,
                    run_id TEXT NOT NULL,
                    scope TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS case_workflows (
                    receipt TEXT PRIMARY KEY REFERENCES payments(receipt),
                    status TEXT NOT NULL
                        CHECK(status IN ('open','in_progress','waiting','resolved')),
                    assignee TEXT,
                    resolution_reason TEXT,
                    version INTEGER NOT NULL CHECK(version > 0),
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS case_notes (
                    id INTEGER PRIMARY KEY,
                    receipt TEXT NOT NULL REFERENCES payments(receipt),
                    actor TEXT NOT NULL,
                    note TEXT NOT NULL,
                    at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS import_batches (
                    id TEXT PRIMARY KEY,
                    client_id TEXT NOT NULL,
                    scope TEXT NOT NULL,
                    run_id TEXT NOT NULL,
                    csv_text TEXT NOT NULL,
                    result TEXT NOT NULL
                );
            """)
            connection.begin_write()
            self._initialize_records(connection)

    def _initialize_records(self, connection):
        if not connection.execute("SELECT 1 FROM metadata WHERE key='run_id'").fetchone():
            self._seed(connection)
        connection.execute(
            "INSERT INTO case_workflows "
            "SELECT receipt,'open',NULL,NULL,1,? FROM payments WHERE TRUE "
            "ON CONFLICT(receipt) DO NOTHING",
            (datetime.now(timezone.utc).isoformat(),),
        )

    def _history(self, connection, receipt: str, kind: str, description: str):
        connection.execute(
            "INSERT INTO history(receipt,kind,description,at) VALUES (?,?,?,?)",
            (receipt, kind, description, datetime.now(timezone.utc).isoformat()),
        )

    def _evidence(self, connection, event_key: str, source: str, payload: dict, recorded_at: str):
        serialized = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        digest = hashlib.sha256(serialized.encode()).hexdigest()
        existing = connection.execute(
            "SELECT id,sha256 FROM evidence WHERE event_key=?", (event_key,)
        ).fetchone()
        if existing:
            if existing["sha256"] != digest:
                raise DemoConflict("An existing source identifier has a conflicting payload.")
            return existing["id"], False
        evidence_id = connection.insert_id(
            "INSERT INTO evidence(event_key,source,payload,sha256,recorded_at,received_at) "
            "VALUES (?,?,?,?,?,?)",
            (
                event_key,
                source,
                serialized,
                digest,
                recorded_at,
                datetime.now(timezone.utc).isoformat(),
            ),
        )
        return evidence_id, True

    def _c2b(self, connection, payload: dict) -> bool:
        message = C2BConfirmation.model_validate(payload)
        evidence_id, created = self._evidence(
            connection,
            f"c2b:{message.TransID}",
            "Synthetic Daraja C2B confirmation",
            payload,
            message.occurred_at(),
        )
        if created:
            connection.execute(
                "INSERT INTO payments VALUES (?,?,?,?,?,?)",
                (
                    message.TransID,
                    message.BillRefNumber,
                    minor_units(message.TransAmount),
                    "KES",
                    message.occurred_at(),
                    evidence_id,
                ),
            )
            connection.execute(
                "INSERT INTO case_workflows VALUES (?,'open',NULL,NULL,1,?)",
                (message.TransID, datetime.now(timezone.utc).isoformat()),
            )
            self._history(
                connection,
                message.TransID,
                "provider_evidence",
                f"Stored synthetic C2B confirmation as evidence #{evidence_id}.",
            )
        return created

    def _bank(self, connection, payload: dict) -> bool:
        message = BankPosting.model_validate(payload)
        evidence_id, created = self._evidence(
            connection,
            f"bank:{message.entry_id}",
            "Synthetic bank posting adapter",
            payload,
            message.posted_at.isoformat(),
        )
        if created:
            connection.execute(
                "INSERT INTO postings VALUES (?,?,?,?,?,?,?,?,?)",
                (
                    message.entry_id,
                    message.external_reference,
                    message.account_reference,
                    minor_units(message.amount),
                    message.currency,
                    message.direction,
                    message.status,
                    message.posted_at.isoformat(),
                    evidence_id,
                ),
            )
            if connection.execute(
                "SELECT 1 FROM payments WHERE receipt=?", (message.external_reference,)
            ).fetchone():
                self._history(
                    connection,
                    message.external_reference,
                    "bank_evidence",
                    f"Stored simulated bank record {message.entry_id} as evidence #{evidence_id}.",
                )
        return created

    def _reconcile(self, connection):
        postings = [dict(row) for row in connection.execute("SELECT * FROM postings")]
        for payment in connection.execute("SELECT * FROM payments").fetchall():
            finding = json.dumps(asdict(reconcile(dict(payment), postings)), sort_keys=True)
            existing = connection.execute(
                "SELECT finding,rule_version FROM cases WHERE receipt=?", (payment["receipt"],)
            ).fetchone()
            if (
                existing
                and existing["finding"] == finding
                and existing["rule_version"] == RULE_VERSION
            ):
                continue
            connection.execute(
                "INSERT INTO cases VALUES (?,?,?) ON CONFLICT(receipt) DO UPDATE SET "
                "finding=excluded.finding,rule_version=excluded.rule_version",
                (payment["receipt"], finding, RULE_VERSION),
            )
            self._history(
                connection,
                payment["receipt"],
                "reconciliation",
                f"{RULE_VERSION}: {json.loads(finding)['title']}.",
            )

    def _seed(self, connection):
        fixture = load_fixture("scenarios.json")
        connection.execute("INSERT INTO metadata VALUES ('run_id',?)", (str(uuid4()),))
        connection.execute("INSERT INTO metadata VALUES ('as_of',?)", (fixture["as_of"],))
        for payload in fixture["c2b_confirmations"]:
            self._c2b(connection, payload)
        for payload in fixture["bank_postings"]:
            self._bank(connection, payload)
        self._reconcile(connection)

    def reset(self):
        with self.connection() as connection:
            connection.begin_write()
            for table in (
                "import_batches",
                "case_notes",
                "case_workflows",
                "chat_turns",
                "idempotent_responses",
                "reports",
                "integration_audit",
                "history",
                "cases",
                "postings",
                "payments",
                "evidence",
                "metadata",
            ):
                connection.execute(f"DELETE FROM {table}")
            self._seed(connection)

    def simulate_bank_update(self) -> bool:
        with self.connection() as connection:
            connection.begin_write()
            created = self._bank(connection, load_fixture("scenarios.json")["delayed_bank_posting"])
            self._reconcile(connection)
            return created

    def ingest_c2b(self, payload: dict, client: Optional[Principal] = None) -> bool:
        with self.connection() as connection:
            connection.begin_write()
            if client:
                client.require("evidence:write")
                message = C2BConfirmation.model_validate(payload)
                client.require_account(message.BillRefNumber)
                self._check_posting_accounts(connection, message.TransID, client)
            created = self._c2b(connection, payload)
            self._reconcile(connection)
            if client:
                self._audit(connection, client, "ingest_c2b", message.TransID, "accepted")
            return created

    def ingest_bank(self, payload: dict, client: Principal) -> bool:
        with self.connection() as connection:
            connection.begin_write()
            client.require("evidence:write")
            message = BankPosting.model_validate(payload)
            client.require_account(message.account_reference)
            related = connection.execute(
                "SELECT account_reference FROM payments WHERE receipt=?",
                (message.external_reference,),
            ).fetchone()
            if related:
                client.require_account(related["account_reference"])
            created = self._bank(connection, payload)
            self._reconcile(connection)
            self._audit(connection, client, "ingest_bank", message.entry_id, "accepted")
            return created

    def list_cases(self, query: str = "") -> list[dict]:
        with self.connection() as connection:
            return self._list_cases(connection, query)

    def _list_cases(self, connection, query: str = "") -> list[dict]:
        rows = connection.execute(
            "SELECT payments.*,cases.finding,cases.rule_version FROM payments "
            "JOIN cases USING(receipt) ORDER BY receipt"
        ).fetchall()
        result = []
        for row in rows:
            item = dict(row)
            if query.casefold() not in f"{row['receipt']} {row['account_reference']}".casefold():
                continue
            item["finding"] = json.loads(item["finding"])
            item["amount"] = money(item.pop("amount_minor"))
            result.append(item)
        return result

    def metadata(self) -> dict:
        return self.snapshot()["metadata"]

    def dashboard(self) -> dict:
        with self.connection() as connection:
            connection.begin_read()
            metadata = {
                row["key"]: row["value"]
                for row in connection.execute("SELECT key,value FROM metadata")
            }
            cases = self._list_cases(connection)
            workflows = {
                row["receipt"]: dict(row)
                for row in connection.execute("SELECT receipt,status,assignee FROM case_workflows")
            }
        reference = datetime.fromisoformat(metadata["as_of"])
        findings = {state: 0 for state in ("matched", "pending", "exception", "ambiguous")}
        progress = {status: 0 for status in ("open", "in_progress", "waiting", "resolved")}
        ageing = {bucket: 0 for bucket in ("under_1h", "1h_to_24h", "1d_to_7d", "7d_plus")}
        after_reference = 0
        unresolved = []
        for case in cases:
            findings[case["finding"]["state"]] += 1
            workflow = workflows[case["receipt"]]
            progress[workflow["status"]] += 1
            if workflow["status"] == "resolved":
                continue
            age_seconds = int(
                (reference - datetime.fromisoformat(case["occurred_at"])).total_seconds()
            )
            if age_seconds < 0:
                after_reference += 1
            else:
                bucket = (
                    "under_1h"
                    if age_seconds < 3600
                    else "1h_to_24h"
                    if age_seconds < 86400
                    else "1d_to_7d"
                    if age_seconds < 604800
                    else "7d_plus"
                )
                ageing[bucket] += 1
            unresolved.append(
                {
                    "receipt": case["receipt"],
                    "account_reference": case["account_reference"],
                    "finding": case["finding"]["state"],
                    "status": workflow["status"],
                    "assignee": workflow["assignee"],
                    "occurred_at": case["occurred_at"],
                    "age_seconds": age_seconds if age_seconds >= 0 else None,
                }
            )
        unresolved.sort(
            key=lambda row: (
                row["age_seconds"] is None,
                -(row["age_seconds"] or 0),
                row["receipt"],
            )
        )
        return {
            "mode": "synthetic-demo",
            "run_id": metadata["run_id"],
            "reference_at": metadata["as_of"],
            "total": len(cases),
            "findings": findings,
            "progress": progress,
            "unresolved_count": len(unresolved),
            "ageing": ageing,
            "after_reference_count": after_reference,
            "unresolved": unresolved,
            "source_notice": (
                "Current stored synthetic records, aged from provider confirmation to the fixed "
                "demo reference time, not today's clock or time since case opening. "
                "Ageing bands are descriptive, not SLA thresholds or alerts. "
                "Investigation resolution does not change reconciliation findings or settlement."
            ),
        }

    def snapshot(self) -> dict:
        with self.connection() as connection:
            connection.begin_read()
            metadata = {
                row["key"]: row["value"]
                for row in connection.execute("SELECT key,value FROM metadata")
            }
            simulated = bool(
                connection.execute(
                    "SELECT 1 FROM postings WHERE entry_id='DEMO-POST-001'"
                ).fetchone()
            )
            cases = self._list_cases(connection)
        counts = {state: 0 for state in ("matched", "pending", "exception", "ambiguous")}
        for case in cases:
            counts[case["finding"]["state"]] += 1
        metadata = {
            **metadata,
            "counts": counts,
            "bank_update_released": simulated,
            "rule_version": RULE_VERSION,
            "ai_enabled": False,
            "source_notice": (
                "Fixed fictional snapshot, not a live feed or proof of source completeness."
            ),
        }
        return {"metadata": metadata, "cases": cases}

    def case(self, receipt: str) -> dict:
        with self.connection() as connection:
            connection.begin_read()
            cases = [case for case in self._list_cases(connection) if case["receipt"] == receipt]
            if not cases:
                raise CaseNotFound(receipt)
            case = cases[0]
            postings = [
                dict(row)
                for row in connection.execute(
                    "SELECT * FROM postings WHERE external_reference=? ORDER BY entry_id",
                    (receipt,),
                )
            ]
            ids = [case["evidence_id"]] + [row["evidence_id"] for row in postings]
            placeholders = ",".join("?" for _ in ids)
            evidence = [
                dict(row)
                for row in connection.execute(
                    f"SELECT * FROM evidence WHERE id IN ({placeholders}) ORDER BY id", ids
                )
            ]
            history = [
                dict(row)
                for row in connection.execute(
                    "SELECT * FROM history WHERE receipt=? ORDER BY id", (receipt,)
                )
            ]
        for row in postings:
            row["amount"] = money(row.pop("amount_minor"))
        for row in evidence:
            row["payload"] = json.loads(row["payload"])
        return {**case, "postings": postings, "evidence": evidence, "history": history}

    def escalation(
        self, receipt: str, client: Optional[Principal] = None, request_key: Optional[str] = None
    ) -> dict:
        with self.connection() as connection:
            connection.begin_write()
            row = connection.execute(
                "SELECT payments.*,cases.finding FROM payments JOIN cases USING(receipt) "
                "WHERE receipt=?",
                (receipt,),
            ).fetchone()
            if not row:
                raise CaseNotFound(receipt)
            if client:
                client.require("cases:escalate")
                client.require_account(row["account_reference"])
                self._check_posting_accounts(connection, receipt, client)
                cached = self._cached(connection, client, "escalation", request_key, receipt)
                if cached:
                    return cached
            finding = json.loads(row["finding"])
            if finding["state"] == "matched":
                raise DemoConflict(
                    "This case is matched. An unresolved-case escalation is not needed."
                )
            ids = [row["evidence_id"]] + [
                item["evidence_id"]
                for item in connection.execute(
                    "SELECT evidence_id FROM postings WHERE external_reference=?", (receipt,)
                )
            ]
            draft = (
                f"SYNTHETIC DEMO - REVIEW REQUIRED - NOT SENT\n"
                f"Payment: {receipt}; account: {row['account_reference']}\n"
                f"Amount: KES {money(row['amount_minor'])}\n"
                f"Finding: {finding['title']}\n{finding['explanation']}\n"
                f"Next step: {finding['next_step']}\n"
                f"Evidence IDs: {', '.join(str(item) for item in ids)}\n"
                f"Rules: {RULE_VERSION}\n"
                "Unknown: actual bank source completeness and settlement.\n"
                "No refund or corrective posting is authorized. This is a rule-based draft, not AI."
            )
            self._history(connection, receipt, "escalation_draft", draft)
            result = {
                "draft": draft,
                "evidence_ids": ids,
                "sent": False,
                "mode": "synthetic-demo",
                "created_at": datetime.now(timezone.utc).isoformat(),
                "run_id": connection.execute(
                    "SELECT value FROM metadata WHERE key='run_id'"
                ).fetchone()["value"],
                "rule_version": RULE_VERSION,
                "case_finding_code": finding["code"],
            }
            if client:
                self._save_response(connection, client, "escalation", request_key, receipt, result)
                self._audit(connection, client, "create_escalation_draft", receipt, "created")
        return result

    def _audit(self, connection, client: Principal, action: str, target: str, outcome: str):
        connection.execute(
            "INSERT INTO integration_audit(client_id,action,target,outcome,at) VALUES (?,?,?,?,?)",
            (client.client_id, action, target, outcome, datetime.now(timezone.utc).isoformat()),
        )

    def _authorize_workflow(self, connection, receipt, client, write=False):
        client.require("payments:read")
        client.require("cases:read")
        if write:
            client.require("cases:manage")
        row = connection.execute(
            "SELECT account_reference FROM payments WHERE receipt=?", (receipt,)
        ).fetchone()
        if not row:
            raise CaseNotFound(receipt)
        client.require_account(row["account_reference"])
        self._check_posting_accounts(connection, receipt, client)

    def _workflow(self, connection, receipt, client):
        row = connection.execute(
            "SELECT * FROM case_workflows WHERE receipt=?", (receipt,)
        ).fetchone()
        return {
            **dict(row),
            "mode": "synthetic-demo",
            "run_id": connection.execute(
                "SELECT value FROM metadata WHERE key='run_id'"
            ).fetchone()["value"],
            "can_manage": "cases:manage" in client.permissions,
            "demo_assignees": DEMO_ASSIGNEES,
            "notes": [
                dict(item)
                for item in connection.execute(
                    "SELECT id,actor,note,at FROM case_notes WHERE receipt=? ORDER BY id",
                    (receipt,),
                )
            ],
            "history": [
                dict(item)
                for item in connection.execute(
                    "SELECT * FROM history WHERE receipt=? AND kind='case_management' ORDER BY id",
                    (receipt,),
                )
            ],
        }

    def case_workflow(self, receipt: str, client: Principal):
        with self.connection() as connection:
            connection.begin_read()
            self._authorize_workflow(connection, receipt, client)
            return self._workflow(connection, receipt, client)

    def change_workflow(
        self,
        receipt: str,
        client: Principal,
        request_key: str,
        body: Union[WorkflowUpdate, CaseNoteRequest],
    ):
        with self.connection() as connection:
            connection.begin_write()
            self._authorize_workflow(connection, receipt, client, write=True)
            current = self._workflow(connection, receipt, client)
            if str(body.run_id) != current["run_id"]:
                raise DemoConflict("The demo was reset. Reload the case before changing it.")
            operation = (
                "update_case_workflow" if isinstance(body, WorkflowUpdate) else "add_case_note"
            )
            target = json.dumps(
                {
                    "receipt": receipt,
                    "body": body.model_dump(mode="json"),
                    "scope": [sorted(client.permissions), sorted(client.accounts)],
                },
                sort_keys=True,
            )
            cached = self._cached(connection, client, operation, request_key, target)
            if cached:
                return cached
            now = datetime.now(timezone.utc).isoformat()
            if isinstance(body, WorkflowUpdate):
                if current["version"] != body.expected_version:
                    raise DemoConflict("Another update changed this case. Reload before saving.")
                if current["status"] == "resolved" and body.status not in ("resolved", "open"):
                    raise DemoConflict("Reopen a resolved investigation before progressing it.")
                if current["status"] == body.status and current["assignee"] == body.assignee:
                    raise DemoConflict("No assignment or status change was requested.")
                connection.execute(
                    "UPDATE case_workflows SET status=?,assignee=?,resolution_reason=?,"
                    "version=version+1,updated_at=? WHERE receipt=?",
                    (
                        body.status,
                        body.assignee,
                        body.reason if body.status == "resolved" else None,
                        now,
                        receipt,
                    ),
                )
                description = (
                    f"Client {client.client_id}: status {current['status']} -> {body.status}; "
                    f"demo assignee {current['assignee'] or 'unassigned'} -> "
                    f"{body.assignee or 'unassigned'}. "
                    f"Reason: {body.reason or 'Not supplied.'} "
                    "Accounting finding unchanged."
                )
            else:
                note_id = connection.insert_id(
                    "INSERT INTO case_notes(receipt,actor,note,at) VALUES (?,?,?,?)",
                    (receipt, client.client_id, body.note, now),
                )
                description = f"Client {client.client_id} added operational note #{note_id}."
            self._history(connection, receipt, "case_management", description)
            result = self._workflow(connection, receipt, client)
            self._save_response(connection, client, operation, request_key, target, result)
            self._audit(connection, client, operation, receipt, "accepted")
            return result

    def record_access(self, client: Principal, action: str, target: str, outcome: str):
        with self.connection() as connection:
            connection.begin_write()
            self._audit(connection, client, action, target, outcome)

    def _check_posting_accounts(self, connection, receipt: str, client: Principal):
        for row in connection.execute(
            "SELECT account_reference FROM postings WHERE external_reference=?", (receipt,)
        ):
            client.require_account(row["account_reference"])

    def _cached(self, connection, client, operation, request_key, target):
        if not request_key:
            raise DemoConflict("An idempotency key is required for this integration action.")
        row = connection.execute(
            "SELECT target,response FROM idempotent_responses WHERE "
            "client_id=? AND operation=? AND request_key=?",
            (client.client_id, operation, request_key),
        ).fetchone()
        if not row:
            return None
        if row["target"] != target:
            raise DemoConflict("This idempotency key was already used with different arguments.")
        return json.loads(row["response"])

    def _save_response(self, connection, client, operation, request_key, target, response):
        connection.execute(
            "INSERT INTO idempotent_responses VALUES (?,?,?,?,?)",
            (client.client_id, operation, request_key, target, json.dumps(response)),
        )

    def _check_report_accounts(self, report: dict, client: Principal):
        for case in report["rows"]:
            for account in case["related_accounts"]:
                client.require_account(account)

    def create_report(self, client: Principal, request_key: str) -> dict:
        client.require("reports:create")
        with self.connection() as connection:
            connection.begin_write()
            cached = self._cached(connection, client, "report", request_key, "exceptions")
            if cached:
                self._check_report_accounts(cached, client)
                return cached
            metadata = {
                row["key"]: row["value"]
                for row in connection.execute("SELECT key,value FROM metadata")
            }
            rows = []
            cutoff = None
            for case in self._list_cases(connection):
                if not client.permits_account(case["account_reference"]):
                    continue
                if case["finding"]["state"] == "matched":
                    continue
                self._check_posting_accounts(connection, case["receipt"], client)
                ids = [case["evidence_id"]] + [
                    item["evidence_id"]
                    for item in connection.execute(
                        "SELECT evidence_id FROM postings WHERE external_reference=?",
                        (case["receipt"],),
                    )
                ]
                evidence = []
                for evidence_id in ids:
                    item = dict(
                        connection.execute(
                            "SELECT id,sha256,source,recorded_at,received_at "
                            "FROM evidence WHERE id=?",
                            (evidence_id,),
                        ).fetchone()
                    )
                    cutoff = max(cutoff or item["received_at"], item["received_at"])
                    evidence.append(item)
                related_accounts = {case["account_reference"]} | {
                    item["account_reference"]
                    for item in connection.execute(
                        "SELECT account_reference FROM postings WHERE external_reference=?",
                        (case["receipt"],),
                    )
                }
                rows.append(
                    {
                        **case,
                        "evidence": evidence,
                        "related_accounts": sorted(related_accounts),
                    }
                )
            report = {
                "id": str(uuid4()),
                "mode": "synthetic-demo",
                "kind": "exceptions",
                "run_id": metadata["run_id"],
                "generated_at": datetime.now(timezone.utc).isoformat(),
                "scenario_as_of": metadata["as_of"],
                "rule_version": RULE_VERSION,
                "evidence_cutoff_received_at": cutoff,
                "source_notice": (
                    "Stored synthetic evidence only; not a live completeness watermark."
                ),
                "rows": rows,
            }
            connection.execute(
                "INSERT INTO reports VALUES (?,?,?)",
                (report["id"], client.client_id, json.dumps(report)),
            )
            self._save_response(connection, client, "report", request_key, "exceptions", report)
            self._audit(connection, client, "request_report", report["id"], "created")
            return report

    def get_report(self, report_id: str, client: Principal) -> dict:
        client.require("reports:read")
        with self.connection() as connection:
            connection.begin_write()
            row = connection.execute(
                "SELECT client_id,payload FROM reports WHERE id=?", (report_id,)
            ).fetchone()
            if not row:
                raise CaseNotFound(report_id)
            if row["client_id"] != client.client_id:
                raise AccessError(403, "report_denied", "This report belongs to another client.")
            report = json.loads(row["payload"])
            self._check_report_accounts(report, client)
            self._audit(connection, client, "get_report", report_id, "read")
            return report
