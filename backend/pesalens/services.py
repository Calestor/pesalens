import logging
from collections.abc import Callable
from typing import TypeVar

from .access import AccessError, Principal
from .contracts import BankPosting, C2BConfirmation
from .store import CaseNotFound, DemoConflict, Store

logger = logging.getLogger("pesalens.services")
Result = TypeVar("Result")


class IntegrationService:
    def __init__(self, store: Store):
        self.store = store

    def invoke(
        self, client: Principal, action: str, target: str, operation: Callable[[], Result]
    ) -> Result:
        try:
            result = operation()
        except (AccessError, CaseNotFound, DemoConflict):
            self.store.record_access(client, action, target, "denied_or_failed")
            logger.warning(
                "Integration action rejected: client=%s action=%s", client.client_id, action
            )
            raise
        return result

    def search(self, client: Principal, query: str, limit: int, offset: int) -> dict:
        client.require("payments:read")
        snapshot = self.store.snapshot()
        rows = [
            row
            for row in snapshot["cases"]
            if client.permits_account(row["account_reference"])
            and query.casefold() in f"{row['receipt']} {row['account_reference']}".casefold()
        ]
        self.store.record_access(client, "search_payments", "payments", "read")
        return {
            "mode": "synthetic-demo",
            "items": rows[offset : offset + limit],
            "total": len(rows),
            "limit": limit,
            "offset": offset,
            "run_id": snapshot["metadata"]["run_id"],
            "source_notice": snapshot["metadata"]["source_notice"],
        }

    def case(self, client: Principal, receipt: str) -> dict:
        client.require("cases:read")
        case = self.store.case(receipt)
        client.require_account(case["account_reference"])
        for posting in case["postings"]:
            client.require_account(posting["account_reference"])
        self.store.record_access(client, "get_reconciliation_case", receipt, "read")
        return {
            **case,
            "mode": "synthetic-demo",
            "source_notice": "Stored synthetic evidence only.",
        }

    def bank_evidence(self, client: Principal, receipt: str) -> dict:
        case = self.case(client, receipt)
        bank_ids = {row["evidence_id"] for row in case["postings"]}
        return {
            "mode": "synthetic-demo",
            "receipt": receipt,
            "postings": case["postings"],
            "evidence": [item for item in case["evidence"] if item["id"] in bank_ids],
            "source_notice": "Stored synthetic bank evidence, not a live bank query. "
            "No posting in this dataset does not establish a missing credit.",
        }

    def ingest_c2b(self, client: Principal, payload: dict) -> dict:
        message = C2BConfirmation.model_validate(payload)
        created = self.store.ingest_c2b(payload, client)
        return {
            "reference": message.TransID,
            "mode": "synthetic-demo",
            "created": created,
            "duplicate": not created,
        }

    def ingest_bank(self, client: Principal, payload: dict) -> dict:
        message = BankPosting.model_validate(payload)
        created = self.store.ingest_bank(payload, client)
        return {
            "reference": message.entry_id,
            "mode": "synthetic-demo",
            "created": created,
            "duplicate": not created,
        }
