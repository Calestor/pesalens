import getpass
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def configure_gemini(root: Path, key: str, free_tier_confirmed: bool):
    if not free_tier_confirmed:
        raise ValueError("Confirm Free tier with no billing attached before configuring Gemini.")
    key = key.strip()
    if not re.fullmatch(r"[A-Za-z0-9._-]{20,4096}", key):
        raise ValueError("Enter one API key, without quotes or extra whitespace.")
    data = root / "data"
    key_path = data / "gemini-api-key"
    config_path = data / "model-config.json"
    if key_path.exists() or config_path.exists():
        raise FileExistsError("Local model settings already exist; refusing to overwrite them.")
    data.mkdir(mode=0o700, parents=True, exist_ok=True)
    with open(key_path, "x", opener=lambda name, flags: os.open(name, flags, 0o600)) as stream:
        stream.write(key + "\n")
    try:
        with open(
            config_path, "x", opener=lambda name, flags: os.open(name, flags, 0o600)
        ) as stream:
            json.dump(
                {
                    "enabled": True,
                    "provider": "gemini",
                    "model": "gemini-3.5-flash-lite",
                    "api_key_file": str(key_path.resolve()),
                    "usage_approved": True,
                    "external_data_approved": True,
                },
                stream,
                indent=2,
            )
            stream.write("\n")
    except OSError:
        key_path.unlink()
        raise


def main():
    if not sys.stdin.isatty():
        raise SystemExit("Run setup in your own Terminal so the API key can be entered privately.")
    print("PesaLens / Gemini synthetic demo setup")
    print("Only continue if this key's project is Free tier with NO billing account attached.")
    print("Google may use free-tier questions and synthetic evidence to improve its products.")
    print("No model request is made by this setup. No retries or paid fallback will be enabled.")
    if input("Type FREE to confirm and approve synthetic-data testing: ").strip() != "FREE":
        raise SystemExit("Setup cancelled. No configuration was written.")
    key = getpass.getpass("Paste the NEW Gemini API key (hidden), then press Return: ")
    try:
        configure_gemini(ROOT, key, True)
    except (OSError, ValueError) as error:
        raise SystemExit(str(error)) from error
    print("Saved owner-only local key and model settings. The key was not displayed.")
    print("Return to the PesaLens conversation. The backend still needs restarting before tests.")


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        raise SystemExit("\nSetup cancelled.")
