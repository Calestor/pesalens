import base64
import binascii
import os
import secrets
from dataclasses import dataclass
from typing import Optional

from fastapi import Request
from fastapi.responses import JSONResponse

PRESENTER_PATHS = frozenset({"/api/demo/bank-update", "/api/demo/reset"})


@dataclass(frozen=True)
class HostedAccess:
    username: Optional[str]
    password: Optional[str]
    presenter_secret: Optional[str]
    allowed_hosts: tuple[str, ...]

    @property
    def enabled(self) -> bool:
        return self.username is not None

    @classmethod
    def from_environment(cls):
        username = os.environ.get("PESALENS_VIEWER_USERNAME")
        password = os.environ.get("PESALENS_VIEWER_PASSWORD")
        presenter_secret = os.environ.get("PESALENS_PRESENTER_SECRET")
        supplied = (username, password, presenter_secret)
        if os.environ.get("RENDER") == "true" and not all(supplied):
            raise ValueError("Render hosting requires private viewer and presenter credentials.")
        if any(value is not None for value in supplied) and not all(supplied):
            raise ValueError(
                "Hosted access requires PESALENS_VIEWER_USERNAME, "
                "PESALENS_VIEWER_PASSWORD and PESALENS_PRESENTER_SECRET."
            )
        if username is not None:
            if (
                not username.isascii()
                or ":" in username
                or not 1 <= len(username) <= 64
                or any(character.isspace() for character in username)
            ):
                raise ValueError(
                    "PESALENS_VIEWER_USERNAME must be 1-64 ASCII characters "
                    "without spaces or a colon."
                )
            for name, value in (
                ("PESALENS_VIEWER_PASSWORD", password),
                ("PESALENS_PRESENTER_SECRET", presenter_secret),
            ):
                if value is None or not value.isascii() or len(value) < 24:
                    raise ValueError(f"{name} must contain at least 24 ASCII characters.")
            if secrets.compare_digest(password, presenter_secret):
                raise ValueError("Viewer and presenter secrets must be different.")

        hosts = ["127.0.0.1", "localhost", "testserver"]
        configured_hosts = [
            os.environ.get("RENDER_EXTERNAL_HOSTNAME", ""),
            *os.environ.get("PESALENS_TRUSTED_HOSTS", "").split(","),
        ]
        for host in configured_hosts:
            host = host.strip().lower()
            if not host:
                continue
            if (
                "/" in host
                or ":" in host
                or " " in host
                or host.startswith(".")
                or host.endswith(".")
            ):
                raise ValueError("Trusted hosts must be comma-separated hostnames without ports.")
            if host not in hosts:
                hosts.append(host)
        return cls(username, password, presenter_secret, tuple(hosts))

    def authorize_viewer(self, request: Request):
        if not self.enabled or request.url.path == "/api/health":
            return None
        if request.url.path == "/v1" or request.url.path.startswith("/v1/"):
            return None
        authorization = request.headers.get("authorization", "")
        scheme, separator, encoded = authorization.partition(" ")
        if separator and scheme.lower() == "basic":
            try:
                decoded = base64.b64decode(encoded, validate=True).decode("utf-8")
            except (binascii.Error, UnicodeDecodeError):
                decoded = ""
            supplied_username, separator, supplied_password = decoded.partition(":")
            if (
                separator
                and secrets.compare_digest(supplied_username, self.username or "")
                and secrets.compare_digest(supplied_password, self.password or "")
            ):
                return None
        return JSONResponse(
            {"detail": "Hosted viewer authentication is required."},
            status_code=401,
            headers={"WWW-Authenticate": 'Basic realm="PesaLens POC", charset="UTF-8"'},
        )

    def authorize_presenter(self, request: Request):
        if not self.enabled or request.method != "POST" or request.url.path not in PRESENTER_PATHS:
            return None
        supplied = request.headers.get("x-pesalens-presenter", "")
        if secrets.compare_digest(supplied, self.presenter_secret or ""):
            return None
        return JSONResponse(
            {"detail": "A separate presenter secret is required for this hosted action."},
            status_code=403,
        )

    def secure(self, response):
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
        if self.enabled:
            response.headers["Strict-Transport-Security"] = "max-age=31536000"
        return response
