from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal

RULE_VERSION = "incoming-c2b-demo-v1"


@dataclass(frozen=True)
class Finding:
    state: Literal["matched", "pending", "exception", "ambiguous"]
    code: str
    title: str
    explanation: str
    next_step: str


def reconcile(payment: dict, postings: list[dict]) -> Finding:
    candidates = [row for row in postings if row["external_reference"] == payment["receipt"]]
    if not candidates:
        return Finding(
            "pending",
            "bank_evidence_pending",
            "Bank evidence pending",
            "The synthetic C2B confirmation records provider receipt. No bank posting with "
            "this reference is available in this demo dataset. "
            "This does not prove a missing credit.",
            "Check bank feed freshness and permitted source evidence before escalating.",
        )
    if len(candidates) > 1:
        return Finding(
            "ambiguous",
            "multiple_bank_candidates",
            "Multiple bank candidates",
            "More than one bank entry carries this receipt reference. The engine will not "
            "choose one or assume that a duplicate credit occurred.",
            "Review both original entries and their bank identifiers with operations.",
        )
    row = candidates[0]
    discrepancies = []
    if row["account_reference"] != payment["account_reference"]:
        discrepancies.append("destination account")
    if row["amount_minor"] != payment["amount_minor"]:
        discrepancies.append("amount")
    if row["currency"] != payment["currency"]:
        discrepancies.append("currency")
    if row["direction"] != "credit" or row["status"] != "posted":
        discrepancies.append("posting direction or finality")
    occurred = datetime.fromisoformat(payment["occurred_at"])
    posted = datetime.fromisoformat(row["posted_at"])
    if not timedelta(0) <= posted - occurred <= timedelta(days=1):
        discrepancies.append("posting time (outside the demo's forward 24-hour window)")
    if discrepancies:
        return Finding(
            "exception",
            "bank_evidence_conflict",
            "Evidence needs review",
            "The receipt reference agrees, but these checks differ: "
            + ", ".join(discrepancies)
            + ". No fee adjustment, account remapping or corrective posting has been assumed.",
            "Review the cited evidence and approved mappings; prepare an escalation if needed.",
        )
    return Finding(
        "matched",
        "exact_match",
        "Matched bank posting",
        "One posted bank credit agrees on receipt reference, destination account, currency "
        "and exact amount, within the demo's forward 24-hour window. "
        "This establishes a match in the fictional records, not settlement confirmation.",
        "Review the evidence before communicating the outcome.",
    )
