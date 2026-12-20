import csv
import io
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, Query, Request
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .access import AccessError, ClientRegistry, credentials_path
from .case_workflow import router as workflow_router
from .chat import ChatService
from .chat import router as chat_router
from .hosting import HostedAccess
from .imports import router as imports_router
from .integration_api import IntegrationBodyLimit
from .integration_api import router as integration_router
from .integration_contracts import capabilities
from .services import IntegrationService
from .store import CaseNotFound, DemoConflict, Store, load_fixture

ROOT = Path(__file__).resolve().parents[2]
logger = logging.getLogger("pesalens")


def create_app(
    database_path: Optional[Path] = None,
    static_path: Optional[Path] = None,
    clients_path: Optional[Path] = None,
    database_url: Optional[str] = None,
) -> FastAPI:
    hosted_access = HostedAccess.from_environment()
    configured_database_url = (
        database_url
        if database_url is not None
        else (None if database_path is not None else os.environ.get("PESALENS_DATABASE_URL"))
    )
    if os.environ.get("RENDER") == "true" and not configured_database_url:
        raise ValueError("Render hosting requires PESALENS_DATABASE_URL; SQLite is not persistent.")
    store = Store(
        database_path or Path(os.environ.get("PESALENS_DB", str(ROOT / "data" / "demo.sqlite3"))),
        configured_database_url,
    )

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        store.initialize()
        app.state.integration_clients = ClientRegistry(clients_path or credentials_path())
        app.state.chat = ChatService(store, app.state.integration_clients.path)
        await app.state.chat.initialize()
        yield

    app = FastAPI(
        title="PesaLens synthetic demo",
        version="0.3.0",
        lifespan=lifespan,
        swagger_ui_parameters={"persistAuthorization": False},
    )
    app.state.store = store
    app.state.hosted_access = hosted_access
    app.state.integration_service = IntegrationService(store)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(hosted_access.allowed_hosts))
    app.add_middleware(IntegrationBodyLimit)

    @app.middleware("http")
    async def demo_boundary(request: Request, call_next):
        response = hosted_access.authorize_viewer(request)
        if response is not None:
            return hosted_access.secure(response)
        response = hosted_access.authorize_presenter(request)
        if response is not None:
            return hosted_access.secure(response)
        if request.url.path.startswith("/api/") and request.method not in (
            "GET",
            "HEAD",
            "OPTIONS",
        ):
            if request.headers.get("x-pesalens-demo") != "synthetic-only":
                logger.warning("Rejected demo mutation without the synthetic-only request header")
                return hosted_access.secure(
                    JSONResponse(
                        {"detail": "Demo actions require the synthetic-only request header."},
                        status_code=403,
                    )
                )
        response = await call_next(request)
        return hosted_access.secure(response)

    @app.exception_handler(CaseNotFound)
    async def case_not_found(request: Request, error: CaseNotFound):
        logger.info("Case not found: %s", error)
        return JSONResponse(
            {"detail": "The requested synthetic record was not found."}, status_code=404
        )

    @app.exception_handler(AccessError)
    async def access_error(request: Request, error: AccessError):
        return JSONResponse(
            {"detail": {"code": error.code, "message": str(error)}},
            status_code=error.status,
            headers={"WWW-Authenticate": "Bearer"} if error.status == 401 else {},
        )

    @app.exception_handler(DemoConflict)
    async def demo_conflict(request: Request, error: DemoConflict):
        logger.warning("Demo action conflict: %s", error)
        return JSONResponse({"detail": str(error)}, status_code=409)

    @app.get("/api/health")
    def health(request: Request):
        return {
            "status": "ok",
            "mode": "synthetic-demo",
            "ai_enabled": request.app.state.chat.readiness["state"] == "ready",
        }

    @app.get("/api/demo")
    def metadata():
        return {
            **store.metadata(),
            "presenter_secret_required": hosted_access.enabled,
        }

    @app.get("/api/integrations")
    def integration_readiness(request: Request):
        return capabilities(
            bool(request.app.state.integration_clients.clients),
            request.app.state.chat.readiness["state"] == "ready",
            request.app.state.chat.readiness.get("connection_verified", False),
        )

    @app.get("/api/workspace")
    def workspace():
        snapshot = store.snapshot()
        snapshot["metadata"]["presenter_secret_required"] = hosted_access.enabled
        return snapshot

    @app.get("/api/dashboard")
    def dashboard():
        return store.dashboard()

    @app.get("/api/cases")
    def cases(q: str = Query(default="", max_length=80)):
        return store.list_cases(q.strip())

    @app.get("/api/cases/{receipt}")
    def case(receipt: str):
        return store.case(receipt)

    @app.post("/api/cases/{receipt}/escalation")
    def escalation(receipt: str):
        return store.escalation(receipt)

    @app.post("/api/demo/bank-update")
    def bank_update():
        created = store.simulate_bank_update()
        return {
            "created": created,
            "detail": "Simulated bank evidence received."
            if created
            else "This simulated bank record was already received; no duplicate was created.",
        }

    @app.post("/api/demo/reset")
    def reset():
        store.reset()
        return {"detail": "Fictional records and case history reset to the initial scenario."}

    @app.get("/api/demo/contracts")
    def contracts():
        return {
            **load_fixture("daraja-examples.json"),
            "supported_ingestion": "C2B confirmation and the fictional bank adapter only. "
            "Other examples are reference JSON, not implemented operations.",
            "scenarios": load_fixture("scenarios.json"),
        }

    @app.get("/api/reports/exceptions.csv")
    def report():
        output = io.StringIO(newline="")
        writer = csv.writer(output)
        writer.writerow(
            [
                "mode",
                "receipt",
                "account",
                "currency",
                "amount",
                "state",
                "finding",
                "next_step",
                "rule_version",
                "snapshot_as_of",
            ]
        )
        snapshot = store.snapshot()
        for case in snapshot["cases"]:
            if case["finding"]["state"] != "matched":
                writer.writerow(
                    [
                        "SYNTHETIC DEMO",
                        case["receipt"],
                        case["account_reference"],
                        case["currency"],
                        case["amount"],
                        case["finding"]["state"],
                        case["finding"]["explanation"],
                        case["finding"]["next_step"],
                        case["rule_version"],
                        snapshot["metadata"]["as_of"],
                    ]
                )
        return Response(
            output.getvalue(),
            media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="pesalens-demo-exceptions.csv"'},
        )

    app.include_router(integration_router)
    app.include_router(chat_router)
    app.include_router(workflow_router)
    app.include_router(imports_router)

    @app.api_route(
        "/v1/{path:path}",
        methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],
        include_in_schema=False,
    )
    def unknown_integration_api(path: str):
        return JSONResponse(
            {"detail": "This v1 operation is not implemented. See /v1/capabilities."},
            status_code=404,
        )

    @app.api_route(
        "/api/{path:path}",
        methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],
        include_in_schema=False,
    )
    def unknown_api(path: str):
        return JSONResponse({"detail": "No such demo API operation."}, status_code=404)

    dist = static_path or ROOT / "frontend" / "dist"
    if dist.is_dir():
        app.mount("/", StaticFiles(directory=dist, html=True), name="workspace")
    return app


app = create_app()
