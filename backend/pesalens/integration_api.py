import logging
from collections import deque
from typing import Optional

from fastapi import APIRouter, Depends, Header, Path, Request
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from starlette.concurrency import run_in_threadpool

from .access import AccessError, Principal
from .contracts import BankPosting, C2BConfirmation
from .integration_contracts import (
    BankEvidenceResponse,
    CaseResponse,
    EscalationResponse,
    IngestionResult,
    PaymentEvidenceResponse,
    ReportRequest,
    ReportResponse,
    SearchRequest,
    SearchResponse,
    capabilities,
)

logger = logging.getLogger("pesalens.integration")
router = APIRouter(
    prefix="/v1",
    tags=["Synthetic integration API v1"],
    responses={
        401: {"description": "Missing or invalid bearer credential."},
        403: {"description": "Permission, account scope or report ownership denied."},
        404: {"description": "Requested synthetic record not found."},
        409: {"description": "Conflicting source payload, idempotency key or case state."},
        413: {"description": "Request body exceeds 64 KiB."},
        503: {"description": "Local integration credentials are not configured."},
    },
)
bearer = HTTPBearer(auto_error=False, description="Owner-managed local demo client credential.")
IDEMPOTENCY_PATTERN = r"^[A-Za-z0-9._:-]{8,120}$"
RECEIPT_PATTERN = r"^DEMO[A-Z0-9]{7}$"


class IntegrationBodyLimit:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not (
            scope["path"].startswith("/v1/")
            or scope["path"] == "/api/chat/messages"
            or scope["path"].startswith("/api/case-management/")
            or scope["path"].startswith("/api/imports")
        ):
            return await self.app(scope, receive, send)
        messages = deque()
        size = 0
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                logger.warning("Integration client disconnected before body was received")
                return
            size += len(message.get("body", b""))
            if size > 65536:
                logger.warning("Rejected oversized integration body")
                response = JSONResponse(
                    {
                        "detail": {
                            "code": "body_too_large",
                            "message": "Maximum JSON body is 64 KiB.",
                        }
                    },
                    status_code=413,
                )
                return await response(scope, receive, send)
            messages.append(message)
            if not message.get("more_body", False):
                break

        async def replay():
            return messages.popleft() if messages else await receive()

        await self.app(scope, replay, send)


def principal(
    request: Request,
    credential: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
) -> Principal:
    if not credential:
        raise AccessError(
            401, "credential_required", "An integration bearer credential is required."
        )
    return request.app.state.integration_clients.authenticate(credential.credentials)


def execute(request: Request, client: Principal, action: str, target: str, operation):
    return request.app.state.integration_service.invoke(client, action, target, operation)


@router.get("/capabilities", summary="Inspect implemented and unavailable integration features")
def get_capabilities(request: Request, client: Principal = Depends(principal)):
    return capabilities(
        bool(request.app.state.integration_clients.clients),
        request.app.state.chat.readiness["state"] == "ready",
        request.app.state.chat.readiness.get("connection_verified", False),
    )


@router.post(
    "/payments/search",
    response_model=SearchResponse,
    summary="Search only the authenticated client's account scope",
)
def search(body: SearchRequest, request: Request, client: Principal = Depends(principal)):
    service = request.app.state.integration_service
    return execute(
        request,
        client,
        "search_payments",
        "payments",
        lambda: service.search(
            client,
            body.query,
            body.limit,
            body.offset,
        ),
    )


@router.get(
    "/cases/{receipt}",
    response_model=CaseResponse,
    summary="Retrieve a scoped case and its stored evidence",
)
def get_case(
    request: Request,
    receipt: str = Path(pattern=RECEIPT_PATTERN),
    client: Principal = Depends(principal),
):
    service = request.app.state.integration_service
    return execute(
        request, client, "get_reconciliation_case", receipt, lambda: service.case(client, receipt)
    )


@router.get(
    "/payments/{receipt}/evidence",
    response_model=PaymentEvidenceResponse,
    summary="Retrieve scoped provider and bank evidence",
)
def get_evidence(
    request: Request,
    receipt: str = Path(pattern=RECEIPT_PATTERN),
    client: Principal = Depends(principal),
):
    case = get_case(request, receipt, client)
    return {
        "mode": "synthetic-demo",
        "receipt": receipt,
        "evidence": case["evidence"],
        "source_notice": case["source_notice"],
    }


@router.get(
    "/payments/{receipt}/bank-evidence",
    response_model=BankEvidenceResponse,
    summary="Retrieve stored bank evidence, not a live query",
)
def get_bank_evidence(
    request: Request,
    receipt: str = Path(pattern=RECEIPT_PATTERN),
    client: Principal = Depends(principal),
):
    service = request.app.state.integration_service
    return execute(
        request,
        client,
        "get_bank_posting_evidence",
        receipt,
        lambda: service.bank_evidence(client, receipt),
    )


@router.post(
    "/cases/{receipt}/escalations",
    response_model=EscalationResponse,
    summary="Create an idempotent review-only draft",
)
def escalation(
    request: Request,
    receipt: str = Path(pattern=RECEIPT_PATTERN),
    idempotency_key: str = Header(alias="Idempotency-Key", pattern=IDEMPOTENCY_PATTERN),
    client: Principal = Depends(principal),
):
    service = request.app.state.integration_service
    return execute(
        request,
        client,
        "create_escalation_draft",
        receipt,
        lambda: service.store.escalation(receipt, client, idempotency_key),
    )


@router.post(
    "/reports",
    status_code=201,
    response_model=ReportResponse,
    summary="Create an idempotent, stored exceptions snapshot",
)
def report(
    body: ReportRequest,
    request: Request,
    idempotency_key: str = Header(alias="Idempotency-Key", pattern=IDEMPOTENCY_PATTERN),
    client: Principal = Depends(principal),
):
    service = request.app.state.integration_service
    return execute(
        request,
        client,
        "request_report",
        body.kind,
        lambda: service.store.create_report(client, idempotency_key),
    )


@router.get(
    "/reports/{report_id}",
    response_model=ReportResponse,
    summary="Retrieve a stored report owned by this client",
)
def get_report(
    request: Request,
    report_id: str = Path(pattern=r"^[a-f0-9-]{36}$"),
    client: Principal = Depends(principal),
):
    service = request.app.state.integration_service
    return execute(
        request,
        client,
        "get_report",
        report_id,
        lambda: service.store.get_report(report_id, client),
    )


@router.post(
    "/ingestion/c2b-confirmations",
    response_model=IngestionResult,
    summary="Ingest a synthetic Daraja-shaped confirmation through an authorized adapter",
    description="Not a registered Safaricom callback. Demo identifiers only. "
    "Identical source ID and payload replay is a duplicate; conflicting payloads return 409.",
)
async def ingest_c2b(
    body: C2BConfirmation, request: Request, client: Principal = Depends(principal)
):
    payload = await request.json()
    service = request.app.state.integration_service
    return await run_in_threadpool(
        execute,
        request,
        client,
        "ingest_c2b",
        body.TransID,
        lambda: service.ingest_c2b(client, payload),
    )


@router.post(
    "/ingestion/bank-postings",
    response_model=IngestionResult,
    summary="Ingest our fictional bank adapter contract, not a universal bank API",
)
async def ingest_bank(body: BankPosting, request: Request, client: Principal = Depends(principal)):
    payload = await request.json()
    service = request.app.state.integration_service
    return await run_in_threadpool(
        execute,
        request,
        client,
        "ingest_bank",
        body.entry_id,
        lambda: service.ingest_bank(client, payload),
    )
