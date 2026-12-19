import pytest


@pytest.fixture(autouse=True)
def isolate_model_configuration(monkeypatch, tmp_path):
    monkeypatch.setenv("PESALENS_MODEL_CONFIG", str(tmp_path / "unconfigured-model.json"))
