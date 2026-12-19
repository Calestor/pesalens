import hmac
import json
import logging
import os
import secrets
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, SecretStr, ValidationError

ROOT = Path(__file__).resolve().parents[2]
logger = logging.getLogger("pesalens.access")
Permission = Literal[
    "payments:read",
    "cases:read",
    "cases:escalate",
    "cases:manage",
    "reports:create",
    "reports:read",
    "evidence:write",
]


class AccessError(Exception):
    def __init__(self, status: int, code: str, message: str):
        self.status = status
        self.code = code
        super().__init__(message)


class ClientConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    client_id: str = Field(pattern=r"^[a-z][a-z0-9-]{1,39}$")
    token: SecretStr = Field(min_length=32)
    permissions: list[Permission] = Field(min_length=1)
    accounts: list[str] = Field(min_length=1)


class ClientFile(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["synthetic-demo"]
    clients: list[ClientConfig] = Field(min_length=1)


@dataclass(frozen=True)
class Principal:
    client_id: str
    permissions: frozenset[str]
    accounts: frozenset[str]

    def require(self, permission: str):
        if permission not in self.permissions:
            raise AccessError(
                403, "permission_denied", "This client lacks the required permission."
            )

    def permits_account(self, account: str) -> bool:
        return "*" in self.accounts or account in self.accounts

    def require_account(self, account: str):
        if not self.permits_account(account):
            raise AccessError(403, "account_denied", "This account is outside the client's scope.")


class ClientRegistry:
    def __init__(self, path: Path):
        self.path = path
        self.clients = []
        if not path.exists():
            return
        try:
            config = ClientFile.model_validate_json(path.read_text())
            ids = [client.client_id for client in config.clients]
            tokens = [client.token.get_secret_value() for client in config.clients]
            if len(set(ids)) != len(ids) or len(set(tokens)) != len(tokens):
                raise ValueError("Duplicate client identifiers or credentials.")
            if path.stat().st_mode & 0o077:
                raise ValueError("Credential file must be accessible only to its owner.")
            for client in config.clients:
                for account in client.accounts:
                    if account != "*" and (
                        not account.startswith("DEMO-")
                        or len(account) != 8
                        or not account[5:].isascii()
                        or not account[5:].isdigit()
                    ):
                        raise ValueError("Only synthetic account scopes are supported.")
            self.clients = config.clients
        except (OSError, ValidationError, ValueError) as error:
            raise RuntimeError(
                "Invalid demo integration credentials. Check schema, uniqueness and file mode 0600."
            ) from error

    def authenticate(self, token: str) -> Principal:
        if not self.clients:
            raise AccessError(
                503,
                "integration_not_configured",
                "Integration credentials are not configured. Run make credentials, then restart.",
            )
        for client in self.clients:
            if hmac.compare_digest(token.encode(), client.token.get_secret_value().encode()):
                return Principal(
                    client.client_id, frozenset(client.permissions), frozenset(client.accounts)
                )
        logger.warning("Rejected invalid integration credential")
        raise AccessError(
            401, "invalid_credential", "A valid integration bearer credential is required."
        )


def credentials_path() -> Path:
    return Path(
        os.environ.get("PESALENS_CLIENTS_FILE", str(ROOT / "data" / "integration-clients.json"))
    )


def create_credentials(path: Path):
    permissions = [
        "payments:read",
        "cases:read",
        "cases:escalate",
        "reports:create",
        "reports:read",
    ]
    config = {
        "mode": "synthetic-demo",
        "clients": [
            {
                "client_id": "assistant",
                "token": secrets.token_urlsafe(32),
                "permissions": permissions,
                "accounts": ["*"],
            },
            {
                "client_id": "connector",
                "token": secrets.token_urlsafe(32),
                "permissions": ["evidence:write"],
                "accounts": ["*"],
            },
            {
                "client_id": "limited-reader",
                "token": secrets.token_urlsafe(32),
                "permissions": ["payments:read", "cases:read", "reports:create", "reports:read"],
                "accounts": ["DEMO-001"],
            },
            {
                "client_id": "case-manager",
                "token": secrets.token_urlsafe(32),
                "permissions": ["payments:read", "cases:read", "cases:manage"],
                "accounts": ["*"],
            },
        ],
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "x", opener=lambda name, flags: os.open(name, flags, 0o600)) as stream:
        json.dump(config, stream, indent=2)
        stream.write("\n")


def enable_case_management(path: Path):
    registry = ClientRegistry(path)
    if not registry.clients:
        raise ValueError("Existing demo profiles are required.")
    if any(item.client_id == "case-manager" for item in registry.clients):
        return
    payload = json.loads(path.read_text())
    payload["clients"].append(
        {
            "client_id": "case-manager",
            "token": secrets.token_urlsafe(32),
            "permissions": ["payments:read", "cases:read", "cases:manage"],
            "accounts": ["*"],
        }
    )
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as stream:
            temporary = Path(stream.name)
            json.dump(payload, stream, indent=2)
            stream.write("\n")
        os.replace(temporary, path)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("--enable-case-management", action="store_true")
    arguments = parser.parse_args()
    path = credentials_path()
    if arguments.enable_case_management:
        enable_case_management(path)
        print("Case-manager demo profile available; existing credentials and scopes unchanged.")
        raise SystemExit(0)
    try:
        create_credentials(path)
    except FileExistsError:
        raise SystemExit(
            "Credentials already exist; refusing to overwrite or rotate them implicitly."
        )
    print(f"Created owner-only demo credentials at {path}. No credentials were printed.")
