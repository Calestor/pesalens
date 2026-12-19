import json

import pytest

from pesalens.configure_model import configure_gemini

TEST_KEY = "test-only-not-a-real-gemini-key"


def test_setup_requires_free_tier_confirmation_and_never_overwrites(tmp_path, capsys):
    with pytest.raises(ValueError, match="Free tier"):
        configure_gemini(tmp_path, TEST_KEY, False)
    assert not (tmp_path / "data").exists()
    configure_gemini(tmp_path, TEST_KEY, True)
    key_path = tmp_path / "data" / "gemini-api-key"
    config_path = tmp_path / "data" / "model-config.json"
    assert key_path.stat().st_mode & 0o777 == 0o600
    assert config_path.stat().st_mode & 0o777 == 0o600
    config = json.loads(config_path.read_text())
    assert config["api_key_file"] == str(key_path)
    assert TEST_KEY not in config_path.read_text()
    assert TEST_KEY not in capsys.readouterr().out
    with pytest.raises(FileExistsError):
        configure_gemini(tmp_path, "another-test-only-not-real-key", True)
    assert key_path.read_text().strip() == TEST_KEY


@pytest.mark.parametrize("key", ["", "invalid value with spaces", "x" * 4097])
def test_setup_rejects_malformed_keys_before_creating_files(tmp_path, key):
    with pytest.raises(ValueError):
        configure_gemini(tmp_path, key, True)
    assert not (tmp_path / "data").exists()
