from typing import Literal, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

WorkflowStatus = Literal["open", "in_progress", "waiting", "resolved"]
DemoAssignee = Literal["DEMO-OPS-001", "DEMO-OPS-002", "DEMO-OPS-003"]
DEMO_ASSIGNEES = ["DEMO-OPS-001", "DEMO-OPS-002", "DEMO-OPS-003"]


class WorkflowUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    run_id: UUID
    expected_version: int = Field(ge=1, strict=True)
    status: WorkflowStatus
    assignee: Optional[DemoAssignee]
    reason: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def resolution_requires_reason(self):
        if self.status == "resolved" and not self.reason:
            raise ValueError("Resolving an investigation requires a reason.")
        return self


class CaseNoteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    run_id: UUID
    note: str = Field(min_length=1, max_length=2000)


class CaseNote(BaseModel):
    id: int
    actor: str
    note: str
    at: str


class WorkflowResponse(BaseModel):
    mode: Literal["synthetic-demo"] = "synthetic-demo"
    receipt: str
    run_id: str
    status: WorkflowStatus
    assignee: Optional[DemoAssignee]
    resolution_reason: Optional[str]
    version: int
    updated_at: str
    can_manage: bool
    demo_assignees: list[str]
    notes: list[CaseNote]
    history: list["HistoryResponse"]


TOOLS = [
    "search_payments",
    "get_reconciliation_case",
    "get_bank_posting_evidence",
    "create_escalation_draft",
    "request_report",
    "get_report",
    "get_case_workflow",
    "update_case_workflow",
    "add_case_note",
    "preview_import",
    "get_import_batch",
    "commit_import",
]


class SearchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    query: str = Field(min_length=1, max_length=80)
    limit: int = Field(default=20, ge=1, le=50, strict=True)
    offset: int = Field(default=0, ge=0, le=10000, strict=True)


class ReportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["exceptions"] = "exceptions"


class IngestionResult(BaseModel):
    mode: Literal["synthetic-demo"] = "synthetic-demo"
    reference: str
    created: bool
    duplicate: bool


class FindingResponse(BaseModel):
    state: Literal["matched", "pending", "exception", "ambiguous"]
    code: str
    title: str
    explanation: str
    next_step: str


class PaymentResponse(BaseModel):
    receipt: str
    account_reference: str
    amount: str
    currency: str
    occurred_at: str
    evidence_id: int
    rule_version: str
    finding: FindingResponse


class EvidenceCitation(BaseModel):
    id: int
    sha256: str
    source: str
    recorded_at: str
    received_at: str


class EvidenceResponse(EvidenceCitation):
    event_key: str
    payload: dict


class PostingResponse(BaseModel):
    entry_id: str
    external_reference: str
    account_reference: str
    amount: str
    currency: str
    direction: str
    status: str
    posted_at: str
    evidence_id: int


class HistoryResponse(BaseModel):
    id: int
    receipt: str
    kind: str
    description: str
    at: str


class CaseResponse(PaymentResponse):
    mode: Literal["synthetic-demo"]
    source_notice: str
    postings: list[PostingResponse]
    evidence: list[EvidenceResponse]
    history: list[HistoryResponse]


class SearchResponse(BaseModel):
    mode: Literal["synthetic-demo"]
    items: list[PaymentResponse]
    total: int
    limit: int
    offset: int
    run_id: str
    source_notice: str


class BankEvidenceResponse(BaseModel):
    mode: Literal["synthetic-demo"]
    receipt: str
    source_notice: str
    postings: list[PostingResponse]
    evidence: list[EvidenceResponse]


class PaymentEvidenceResponse(BaseModel):
    mode: Literal["synthetic-demo"]
    receipt: str
    source_notice: str
    evidence: list[EvidenceResponse]


class EscalationResponse(BaseModel):
    mode: Literal["synthetic-demo"]
    draft: str
    evidence_ids: list[int]
    sent: Literal[False]
    created_at: str
    run_id: str
    rule_version: str
    case_finding_code: str


class ReportRow(PaymentResponse):
    evidence: list[EvidenceCitation]
    related_accounts: list[str]


class ReportResponse(BaseModel):
    id: str
    mode: Literal["synthetic-demo"]
    kind: Literal["exceptions"]
    run_id: str
    generated_at: str
    scenario_as_of: str
    rule_version: str
    evidence_cutoff_received_at: Optional[str]
    source_notice: str
    rows: list[ReportRow]


def capabilities(
    configured: bool, model_configured: bool = False, model_verified: bool = False
) -> dict:
    return {
        "mode": "synthetic-demo",
        "api_version": "v1",
        "integration_configured": configured,
        "openapi_url": "/openapi.json",
        "api_docs_url": "/docs",
        "mcp_transport": "stdio",
        "mcp_tools": TOOLS,
        "model_connected": model_verified,
        "model_configured": model_configured,
        "chat_api": "/v1/chat/messages",
        "ingestion": [
            "daraja-shaped C2B confirmation",
            "fictional bank posting adapter",
            "preview-first atomic UTF-8 CSV batches (100 rows / 32 KiB)",
        ],
        "unavailable": [
            "live bank/M-PESA connections",
            "payment initiation",
            "balance/status jobs",
            "provider status callbacks",
            "bank SSO",
            "financial posting",
        ]
        + ([] if model_configured else ["model-backed chat (model not configured)"]),
        "notice": (
            "Local synthetic sandbox. Bearer client profiles exercise API/tool scope checks, "
            "not bank SSO or a production security boundary. The local browser demo retains "
            "its broad demonstration access. Do not expose this service publicly."
        ),
    }
