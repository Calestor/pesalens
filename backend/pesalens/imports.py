import csv
import hashlib
import io
import json
from datetime import datetime, timezone
from typing import Literal, Optional
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, Request
from fastapi.responses import Response
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from .access import AccessError, Principal
from .contracts import BankPosting, C2BConfirmation
from .integration_api import IDEMPOTENCY_PATTERN, bearer, execute, principal
from .store import CaseNotFound, DemoConflict, Store

MAX_CSV_BYTES = 32768
MAX_ROWS = 100
Source = Literal["c2b", "bank"]
router = APIRouter(tags=["Synthetic CSV imports"])


class PreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: Source
    file_name: str = Field(min_length=1, max_length=120)
    csv_text: str = Field(min_length=1, max_length=MAX_CSV_BYTES)

    @field_validator("file_name")
    @classmethod
    def file_name_only(cls, value: str):
        if not value.lower().endswith(".csv") or any(
            character in "/\\" or ord(character) < 32 for character in value
        ):
            raise ValueError("Provide a CSV filename, not a path.")
        return value

    @field_validator("csv_text")
    @classmethod
    def bounded_utf8(cls, value: str):
        try:
            size = len(value.encode("utf-8"))
        except UnicodeEncodeError as error:
            raise ValueError("CSV must be valid UTF-8 text.") from error
        if size > MAX_CSV_BYTES or "\x00" in value:
            raise ValueError("CSV must be UTF-8 without NUL characters, maximum 32 KiB.")
        return value


class CommitRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    run_id: UUID


class ImportRow(BaseModel):
    number: int
    reference: str
    account: str
    amount: str
    status: Literal["new", "duplicate", "invalid"]
    errors: list[str]


class ImportBatch(BaseModel):
    mode: Literal["synthetic-demo"] = "synthetic-demo"
    id: UUID
    run_id: str
    source: Source
    file_name: str
    sha256: str
    state: Literal["ready", "invalid", "committed"]
    total_rows: int
    created: int
    duplicates: int
    created_at: str
    committed_at: Optional[str]
    rows: list[ImportRow]


def scope_key(client: Principal):
    return json.dumps([sorted(client.permissions), sorted(client.accounts)])


def parse_rows(body: PreviewRequest):
    model = C2BConfirmation if body.source == "c2b" else BankPosting
    reader = csv.reader(io.StringIO(body.csv_text.removeprefix("\ufeff")), strict=True)
    try:
        header = next(reader, [])
        if len(set(header)) != len(header) or set(header) != set(model.model_fields):
            raise AccessError(
                422,
                "csv_headers",
                "CSV headers must match the selected template exactly; "
                "duplicate, missing and extra columns are not accepted.",
            )
        rows = []
        for values in reader:
            if not values:
                continue
            if len(rows) >= MAX_ROWS:
                raise AccessError(422, "csv_row_limit", "Maximum 100 data rows per CSV batch.")
            if len(values) != len(header):
                rows.append((None, [f"Expected {len(header)} cells, received {len(values)}."]))
                continue
            payload = dict(zip(header, values))
            try:
                model.model_validate(payload)
                errors = []
            except ValidationError as error:
                errors = [
                    f"{'.'.join(str(part) for part in item['loc'])}: {item['msg']}"
                    for item in error.errors(include_input=False, include_url=False)
                ]
            rows.append((payload, errors))
    except csv.Error as error:
        raise AccessError(
            422, "csv_syntax", "CSV quoting or row structure is malformed."
        ) from error
    if not rows:
        raise AccessError(422, "csv_empty", "The CSV must contain at least one data row.")
    return rows


def inspect_rows(store: Store, connection, body: PreviewRequest, client: Principal):
    seen = {}
    result = []
    for number, (payload, errors) in enumerate(parse_rows(body), start=2):
        item = payload or {}
        reference = item.get("TransID" if body.source == "c2b" else "entry_id", "")
        account = item.get("BillRefNumber" if body.source == "c2b" else "account_reference", "")
        amount = item.get("TransAmount" if body.source == "c2b" else "amount", "")
        status = "new"
        if not errors:
            message = (
                C2BConfirmation.model_validate(item)
                if body.source == "c2b"
                else BankPosting.model_validate(item)
            )
            if isinstance(message, C2BConfirmation):
                reference, account, receipt = (
                    message.TransID,
                    message.BillRefNumber,
                    message.TransID,
                )
            else:
                reference, account, receipt = (
                    message.entry_id,
                    message.account_reference,
                    message.external_reference,
                )
            client.require_account(account)
            if body.source == "c2b":
                store._check_posting_accounts(connection, receipt, client)
            else:
                payment = connection.execute(
                    "SELECT account_reference FROM payments WHERE receipt=?", (receipt,)
                ).fetchone()
                if payment:
                    client.require_account(payment["account_reference"])
            serialized = json.dumps(item, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
            digest = hashlib.sha256(serialized.encode()).hexdigest()
            key = f"{'c2b' if body.source == 'c2b' else 'bank'}:{reference}"
            existing = connection.execute(
                "SELECT sha256 FROM evidence WHERE event_key=?", (key,)
            ).fetchone()
            prior = seen.get(key)
            if (prior and prior != digest) or (existing and existing["sha256"] != digest):
                errors = [
                    "Source identifier has a different payload in this file or stored evidence."
                ]
            elif prior or existing:
                status = "duplicate"
            seen[key] = digest
        result.append(
            {
                "number": number,
                "reference": reference,
                "account": account,
                "amount": amount,
                "status": "invalid" if errors else status,
                "errors": errors,
            }
        )
    return result


def current_run(connection):
    return connection.execute("SELECT value FROM metadata WHERE key='run_id'").fetchone()["value"]


def owned_batch(connection, batch_id: UUID, client: Principal):
    client.require("evidence:write")
    row = connection.execute("SELECT * FROM import_batches WHERE id=?", (str(batch_id),)).fetchone()
    if not row:
        raise CaseNotFound(str(batch_id))
    if row["client_id"] != client.client_id or row["scope"] != scope_key(client):
        raise AccessError(
            403, "import_owner_denied", "This batch belongs to another client or scope."
        )
    if row["run_id"] != current_run(connection):
        raise DemoConflict("The demo was reset. Preview a new batch.")
    return row, json.loads(row["result"])


def preview(store: Store, body: PreviewRequest, client: Principal, key: str):
    client.require("evidence:write")
    with store.connection() as connection:
        connection.begin_write()
        run_id = current_run(connection)
        digest = hashlib.sha256(body.csv_text.encode("utf-8")).hexdigest()
        target = json.dumps([body.source, body.file_name, digest, run_id, scope_key(client)])
        cached = store._cached(connection, client, "preview_import", key, target)
        if cached:
            return cached
        rows = inspect_rows(store, connection, body, client)
        result = {
            "mode": "synthetic-demo",
            "id": str(uuid4()),
            "run_id": run_id,
            "source": body.source,
            "file_name": body.file_name,
            "sha256": digest,
            "state": "invalid" if any(item["errors"] for item in rows) else "ready",
            "total_rows": len(rows),
            "created": 0,
            "duplicates": sum(item["status"] == "duplicate" for item in rows),
            "created_at": datetime.now(timezone.utc).isoformat(),
            "committed_at": None,
            "rows": rows,
        }
        connection.execute(
            "INSERT INTO import_batches(id,client_id,scope,run_id,csv_text,result) "
            "VALUES (?,?,?,?,?,?)",
            (
                result["id"],
                client.client_id,
                scope_key(client),
                run_id,
                body.csv_text,
                json.dumps(result),
            ),
        )
        store._save_response(connection, client, "preview_import", key, target, result)
        store._audit(connection, client, "preview_import", result["id"], result["state"])
        return result


def commit(store: Store, batch_id: UUID, body: CommitRequest, client: Principal, key: str):
    with store.connection() as connection:
        connection.begin_write()
        row, result = owned_batch(connection, batch_id, client)
        if str(body.run_id) != result["run_id"]:
            raise DemoConflict("The demo was reset. Preview a new batch.")
        target = json.dumps([str(batch_id), str(body.run_id), scope_key(client)])
        cached = store._cached(connection, client, "commit_import", key, target)
        if cached:
            return cached
        if result["state"] == "invalid":
            raise DemoConflict(
                "This batch has invalid rows. Correct the file and preview it again."
            )
        if result["state"] != "committed":
            source = PreviewRequest(
                source=result["source"],
                file_name=result["file_name"],
                csv_text=row["csv_text"],
            )
            checked = inspect_rows(store, connection, source, client)
            invalid = next((item for item in checked if item["errors"]), None)
            if invalid:
                raise DemoConflict(
                    f"CSV record {invalid['number']} no longer passes validation: "
                    f"{invalid['errors'][0]} No rows were imported; preview the file again."
                )
            created = 0
            for payload, _ in parse_rows(source):
                created += (
                    store._c2b(connection, payload)
                    if source.source == "c2b"
                    else store._bank(connection, payload)
                )
            store._reconcile(connection)
            result.update(
                {
                    "state": "committed",
                    "created": created,
                    "duplicates": len(checked) - created,
                    "rows": checked,
                    "committed_at": datetime.now(timezone.utc).isoformat(),
                }
            )
            connection.execute(
                "UPDATE import_batches SET result=? WHERE id=?",
                (json.dumps(result), str(batch_id)),
            )
            store._audit(connection, client, "commit_import", str(batch_id), "committed")
        store._save_response(connection, client, "commit_import", key, target, result)
        return result


def import_principal(
    request: Request,
    credential: Optional[HTTPAuthorizationCredentials] = Depends(bearer),
):
    if not request.url.path.startswith("/api/"):
        return principal(request, credential)
    registry = request.app.state.integration_clients
    config = next((item for item in registry.clients if item.client_id == "connector"), None)
    if not config:
        raise AccessError(
            503, "integration_not_configured", "Generate demo integration profiles first."
        )
    return registry.authenticate(config.token.get_secret_value())


@router.get("/api/imports")
@router.get("/v1/imports")
def list_imports(request: Request, client: Principal = Depends(import_principal)):
    client.require("evidence:write")
    with request.app.state.store.connection() as connection:
        connection.begin_read()
        run_id = current_run(connection)
        rows = connection.execute(
            "SELECT result FROM import_batches WHERE client_id=? AND scope=? AND run_id=? "
            f"ORDER BY {connection.insertion_order} DESC LIMIT 20",
            (client.client_id, scope_key(client), run_id),
        ).fetchall()
    batches = [json.loads(row["result"]) for row in rows]
    return {
        "mode": "synthetic-demo",
        "run_id": run_id,
        "max_csv_bytes": MAX_CSV_BYTES,
        "max_rows": MAX_ROWS,
        "batches": [
            {key: value for key, value in item.items() if key != "rows"} for item in batches
        ],
    }


@router.get("/api/imports/templates/{source}.csv")
@router.get("/v1/imports/templates/{source}.csv")
def template(source: Source, client: Principal = Depends(import_principal)):
    client.require("evidence:write")
    data = {
        "c2b": {
            "TransactionType": "Pay Bill",
            "TransID": "DEMO0000006",
            "TransTime": "20261123093000",
            "TransAmount": "1200.00",
            "BusinessShortCode": "600000",
            "BillRefNumber": "DEMO-006",
            "MSISDN": "254000000006",
        },
        "bank": {
            "entry_id": "DEMO-POST-006",
            "external_reference": "DEMO0000006",
            "account_reference": "DEMO-006",
            "amount": "1200.00",
            "currency": "KES",
            "direction": "credit",
            "status": "posted",
            "posted_at": "2026-11-23T10:00:00+03:00",
        },
    }[source]
    output = io.StringIO(newline="")
    writer = csv.DictWriter(output, fieldnames=list(data))
    writer.writeheader()
    writer.writerow(data)
    return Response(
        output.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="pesalens-{source}-template.csv"'},
    )


@router.post("/api/imports/preview", response_model=ImportBatch)
@router.post("/v1/imports/preview", response_model=ImportBatch)
def preview_import(
    body: PreviewRequest,
    request: Request,
    idempotency_key: str = Header(alias="Idempotency-Key", pattern=IDEMPOTENCY_PATTERN),
    client: Principal = Depends(import_principal),
):
    return execute(
        request,
        client,
        "preview_import",
        body.file_name,
        lambda: preview(request.app.state.store, body, client, idempotency_key),
    )


@router.get("/api/imports/{batch_id}", response_model=ImportBatch)
@router.get("/v1/imports/{batch_id}", response_model=ImportBatch)
def get_import(batch_id: UUID, request: Request, client: Principal = Depends(import_principal)):
    def read():
        with request.app.state.store.connection() as connection:
            connection.begin_read()
            return owned_batch(connection, batch_id, client)[1]

    return execute(request, client, "get_import_batch", str(batch_id), read)


@router.post("/api/imports/{batch_id}/commit", response_model=ImportBatch)
@router.post("/v1/imports/{batch_id}/commit", response_model=ImportBatch)
def commit_import(
    batch_id: UUID,
    body: CommitRequest,
    request: Request,
    idempotency_key: str = Header(alias="Idempotency-Key", pattern=IDEMPOTENCY_PATTERN),
    client: Principal = Depends(import_principal),
):
    return execute(
        request,
        client,
        "commit_import",
        str(batch_id),
        lambda: commit(request.app.state.store, batch_id, body, client, idempotency_key),
    )
