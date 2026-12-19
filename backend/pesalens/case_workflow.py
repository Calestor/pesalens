from fastapi import APIRouter, Depends, Header, Path, Request

from .access import AccessError, Principal
from .integration_api import IDEMPOTENCY_PATTERN, RECEIPT_PATTERN, execute, principal
from .integration_contracts import CaseNoteRequest, WorkflowResponse, WorkflowUpdate

router = APIRouter(tags=["Synthetic case management"])


def browser_manager(request: Request):
    registry = request.app.state.integration_clients
    config = next((item for item in registry.clients if item.client_id == "case-manager"), None)
    if not config:
        raise AccessError(
            503,
            "case_management_not_configured",
            "Enable the local case-manager profile with "
            "python -m pesalens.access --enable-case-management, then restart.",
        )
    return registry.authenticate(config.token.get_secret_value())


@router.get("/v1/cases/{receipt}/workflow", response_model=WorkflowResponse)
def get_workflow(
    request: Request,
    receipt: str = Path(pattern=RECEIPT_PATTERN),
    client: Principal = Depends(principal),
):
    return execute(
        request,
        client,
        "get_case_workflow",
        receipt,
        lambda: request.app.state.store.case_workflow(receipt, client),
    )


@router.post("/v1/cases/{receipt}/workflow", response_model=WorkflowResponse)
def update_workflow(
    body: WorkflowUpdate,
    request: Request,
    receipt: str = Path(pattern=RECEIPT_PATTERN),
    idempotency_key: str = Header(alias="Idempotency-Key", pattern=IDEMPOTENCY_PATTERN),
    client: Principal = Depends(principal),
):
    return execute(
        request,
        client,
        "update_case_workflow",
        receipt,
        lambda: request.app.state.store.change_workflow(receipt, client, idempotency_key, body),
    )


@router.post("/v1/cases/{receipt}/notes", response_model=WorkflowResponse)
def add_note(
    body: CaseNoteRequest,
    request: Request,
    receipt: str = Path(pattern=RECEIPT_PATTERN),
    idempotency_key: str = Header(alias="Idempotency-Key", pattern=IDEMPOTENCY_PATTERN),
    client: Principal = Depends(principal),
):
    return execute(
        request,
        client,
        "add_case_note",
        receipt,
        lambda: request.app.state.store.change_workflow(receipt, client, idempotency_key, body),
    )


@router.get("/api/case-management/{receipt}", response_model=WorkflowResponse)
def browser_get(request: Request, receipt: str = Path(pattern=RECEIPT_PATTERN)):
    return get_workflow(request, receipt, browser_manager(request))


@router.post("/api/case-management/{receipt}", response_model=WorkflowResponse)
def browser_update(
    body: WorkflowUpdate,
    request: Request,
    receipt: str = Path(pattern=RECEIPT_PATTERN),
    idempotency_key: str = Header(alias="Idempotency-Key", pattern=IDEMPOTENCY_PATTERN),
):
    return update_workflow(body, request, receipt, idempotency_key, browser_manager(request))


@router.post("/api/case-management/{receipt}/notes", response_model=WorkflowResponse)
def browser_note(
    body: CaseNoteRequest,
    request: Request,
    receipt: str = Path(pattern=RECEIPT_PATTERN),
    idempotency_key: str = Header(alias="Idempotency-Key", pattern=IDEMPOTENCY_PATTERN),
):
    return add_note(body, request, receipt, idempotency_key, browser_manager(request))
