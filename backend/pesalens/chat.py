import asyncio
import json
import logging
import os
import shutil
from pathlib import Path
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from .access import AccessError, Principal
from .integration_api import principal
from .store import DemoConflict, Store

ROOT = Path(__file__).resolve().parents[2]
logger = logging.getLogger("pesalens.chat")
router = APIRouter(tags=["Synthetic investigation chat"])


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    conversation_id: UUID
    request_id: UUID
    message: str = Field(min_length=1, max_length=2000)


class Citation(BaseModel):
    id: int
    receipt: str
    sha256: str
    source: str
    received_at: str


class ChatFinding(BaseModel):
    receipt: str
    title: str
    explanation: str
    rule_version: str


class ToolTrace(BaseModel):
    name: str
    ok: bool


class ChatUsage(BaseModel):
    prompt_tokens: int
    completion_tokens: int


class ChatResponse(BaseModel):
    conversation_id: UUID
    request_id: UUID
    mode: Literal["synthetic-demo"] = "synthetic-demo"
    run_id: str
    reply: str
    provider: str
    model: str
    citations: list[Citation]
    findings: list[ChatFinding]
    tools: list[ToolTrace]
    model_calls: int
    usage: Optional[ChatUsage]


class SavedTurn(BaseModel):
    question: str
    answer: Optional[ChatResponse] = None
    error: Optional[str] = None


class SavedConversation(BaseModel):
    conversation_id: UUID
    turns: list[SavedTurn]


class ChatHistory(BaseModel):
    run_id: str
    conversations: list[SavedConversation]


class ChatService:
    def __init__(self, store: Store, clients_path: Path):
        self.store = store
        self.clients_path = clients_path
        self.lock = asyncio.Lock()
        self.readiness = {
            "state": "disabled",
            "detail": "No model connected. No provider request has been made.",
        }

    async def command(self, payload=None, client_id="assistant", status=False):
        node = shutil.which("node")
        entry = ROOT / "mcp" / "dist" / "src" / "chat.js"
        if not node or not entry.is_file():
            raise AccessError(503, "chat_not_built", "Chat bridge is unavailable. Run make build.")
        env = {
            **os.environ,
            "PESALENS_CLIENTS_FILE": str(self.clients_path),
            "PESALENS_MCP_CLIENT": client_id,
        }
        process = await asyncio.create_subprocess_exec(
            node,
            str(entry),
            *(["--status"] if status else []),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
            env=env,
        )
        try:
            output, _ = await asyncio.wait_for(
                process.communicate(json.dumps(payload).encode() if payload else None),
                timeout=110,
            )
        except (asyncio.TimeoutError, asyncio.CancelledError) as error:
            process.terminate()
            try:
                await asyncio.wait_for(process.wait(), timeout=3)
            except asyncio.TimeoutError:
                process.kill()
                await process.wait()
            if isinstance(error, asyncio.CancelledError):
                raise
            raise AccessError(
                504, "chat_timeout", "Chat exceeded its time limit. No automatic retry was made."
            ) from error
        try:
            envelope = json.loads(output)
            if not envelope["ok"]:
                failure = envelope["error"]
                logger.warning("Chat bridge rejected request: %s", failure["code"])
                raise AccessError(503, failure["code"], failure["message"])
            if process.returncode:
                raise ValueError("Bridge exited unsuccessfully.")
            return envelope["result"]
        except (ValueError, KeyError, TypeError) as error:
            logger.error("Chat bridge returned an invalid protocol response")
            raise AccessError(
                502, "chat_protocol", "Chat bridge failed. No fallback answer was generated."
            ) from error

    async def initialize(self):
        try:
            self.readiness = await self.command(status=True)
        except AccessError as error:
            logger.warning("Chat configuration unavailable: %s", error.code)
            self.readiness = {"state": "error", "detail": str(error)}

    def history(self, client: Principal):
        client.require("payments:read")
        client.require("cases:read")
        scope = json.dumps([sorted(client.permissions), sorted(client.accounts)])
        with self.store.connection() as connection:
            connection.begin_read()
            run_id = connection.execute("SELECT value FROM metadata WHERE key='run_id'").fetchone()[
                "value"
            ]
            rows = connection.execute(
                "SELECT * FROM chat_turns WHERE client_id=? AND scope=? AND run_id=? "
                f"ORDER BY {connection.insertion_order} DESC",
                (client.client_id, scope, run_id),
            ).fetchall()
        conversations = {}
        for row in rows:
            conversation_id = row["conversation_id"]
            if conversation_id not in conversations:
                conversations[conversation_id] = SavedConversation(
                    conversation_id=conversation_id, turns=[]
                )
            response = json.loads(row["response"]) if row["response"] else None
            conversations[conversation_id].turns.append(
                SavedTurn(
                    question=row["message"],
                    answer=response,
                    error=None
                    if response
                    else "No saved answer for this attempt. It may have failed or been "
                    "interrupted. No request was retried.",
                )
            )
        for conversation in conversations.values():
            conversation.turns.reverse()
        return ChatHistory(run_id=run_id, conversations=list(conversations.values()))

    def prepare(self, body: ChatRequest, client: Principal):
        scope = json.dumps([sorted(client.permissions), sorted(client.accounts)])
        with self.store.connection() as connection:
            connection.begin_write()
            run_id = connection.execute("SELECT value FROM metadata WHERE key='run_id'").fetchone()[
                "value"
            ]
            prior = connection.execute(
                "SELECT * FROM chat_turns WHERE request_id=?", (str(body.request_id),)
            ).fetchone()
            if prior:
                if (
                    prior["client_id"] != client.client_id
                    or prior["scope"] != scope
                    or prior["message"] != body.message
                    or prior["conversation_id"] != str(body.conversation_id)
                ):
                    raise DemoConflict("Chat request identifier was already used differently.")
                if not prior["response"]:
                    raise DemoConflict(
                        "This chat attempt is incomplete or failed. "
                        "Review before submitting a new request."
                    )
                return run_id, [], json.loads(prior["response"])
            rows = connection.execute(
                "SELECT * FROM chat_turns WHERE conversation_id=? "
                f"ORDER BY {connection.insertion_order}",
                (str(body.conversation_id),),
            ).fetchall()
            if any(row["client_id"] != client.client_id or row["scope"] != scope for row in rows):
                raise AccessError(
                    403,
                    "chat_owner_denied",
                    "This conversation belongs to another client or authorization scope.",
                )
            if (
                connection.execute("SELECT count(*) AS total FROM chat_turns").fetchone()["total"]
                >= 10
            ):
                raise AccessError(
                    429,
                    "chat_run_limit",
                    "This demo run reached its ten-attempt limit. "
                    "Reset the demo deliberately to start a new run.",
                )
            history = []
            for row in rows:
                if row["response"]:
                    history.extend(
                        [
                            {"role": "user", "content": row["message"]},
                            {"role": "assistant", "content": json.loads(row["response"])["reply"]},
                        ]
                    )
            connection.execute(
                "INSERT INTO chat_turns(request_id,conversation_id,client_id,message,"
                "response,run_id,scope) VALUES (?,?,?,?,NULL,?,?)",
                (
                    str(body.request_id),
                    str(body.conversation_id),
                    client.client_id,
                    body.message,
                    run_id,
                    scope,
                ),
            )
            return run_id, history, None

    def finish(self, body: ChatRequest, run_id: str, response: dict):
        with self.store.connection() as connection:
            connection.begin_write()
            cursor = connection.execute(
                "UPDATE chat_turns SET response=? WHERE request_id=? AND run_id=?",
                (json.dumps(response), str(body.request_id), run_id),
            )
            if not cursor.rowcount:
                raise DemoConflict(
                    "The demo was reset during this question. Start a new conversation."
                )

    async def send(self, body: ChatRequest, client: Principal):
        client.require("payments:read")
        client.require("cases:read")
        if self.readiness["state"] != "ready":
            raise AccessError(503, "model_not_ready", self.readiness["detail"])
        if self.lock.locked():
            raise AccessError(
                429,
                "chat_busy",
                "One demo question is already running. Wait before sending another.",
            )
        async with self.lock:
            run_id, history, existing = await run_in_threadpool(self.prepare, body, client)
            if existing:
                return ChatResponse.model_validate(existing)
            result = await self.command(
                {"message": body.message, "history": history}, client.client_id
            )
            response = ChatResponse(
                conversation_id=body.conversation_id,
                request_id=body.request_id,
                run_id=run_id,
                **result,
            )
            await run_in_threadpool(self.finish, body, run_id, response.model_dump(mode="json"))
            self.readiness = {
                **self.readiness,
                "connection_verified": True,
                "detail": "The configured model answered a synthetic question successfully. "
                "Availability and free-tier quota can change.",
            }
            return response


@router.get("/api/chat/status")
def chat_status(request: Request):
    return {
        **request.app.state.chat.readiness,
        "read_only": True,
        "notice": "Local synthetic sandbox, not bank SSO. "
        "A configured endpoint is not a tested or free account.",
    }


def browser_principal(request: Request):
    registry = request.app.state.integration_clients
    config = next((item for item in registry.clients if item.client_id == "assistant"), None)
    if not config:
        raise AccessError(
            503, "integration_not_configured", "Generate the demo integration profiles first."
        )
    return registry.authenticate(config.token.get_secret_value())


@router.get("/api/chat/history", response_model=ChatHistory)
def browser_chat_history(request: Request):
    return request.app.state.chat.history(browser_principal(request))


@router.get("/v1/chat/history", response_model=ChatHistory)
def integration_chat_history(request: Request, client: Principal = Depends(principal)):
    return request.app.state.chat.history(client)


@router.post("/api/chat/messages", response_model=ChatResponse)
async def browser_chat(body: ChatRequest, request: Request):
    return await request.app.state.chat.send(body, browser_principal(request))


@router.post("/v1/chat/messages", response_model=ChatResponse)
async def integration_chat(
    body: ChatRequest, request: Request, client: Principal = Depends(principal)
):
    return await request.app.state.chat.send(body, client)
