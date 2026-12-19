import os
from urllib.parse import parse_qs, urlparse

import pytest

from pesalens.store import Store


@pytest.fixture(autouse=True)
def isolate_model_configuration(monkeypatch, tmp_path):
    monkeypatch.setenv("PESALENS_MODEL_CONFIG", str(tmp_path / "unconfigured-model.json"))


@pytest.fixture
def storage_url(tmp_path):
    url = os.environ.get("PESALENS_TEST_POSTGRES_URL")
    if url:
        parsed = urlparse(url)
        host = parsed.hostname or parse_qs(parsed.query).get("host", [""])[0]
        if host not in ("localhost", "127.0.0.1", "::1") and not host.startswith("/"):
            pytest.fail("PostgreSQL tests require an explicitly disposable local database.")
        store = Store(tmp_path / "unused.sqlite3", database_url=url)
        store.initialize()
        store.reset()
    return url
