PYTHON = .venv/bin/python

.PHONY: setup check build serve help credentials mcp-config openapi

help:
	@printf 'PesaLens local synthetic demo\nmake setup       - install locked backend, frontend and MCP dependencies\nmake check       - test/lint backend, build/lint frontend, test/build MCP\nmake build       - build browser workspace and MCP bridge\nmake serve       - run at http://127.0.0.1:4187 (build first)\nmake credentials - generate local demo client credentials (never overwrite)\nmake mcp-config  - print local stdio host configuration, without credential values\n'

setup:
	python3 -m venv .venv
	$(PYTHON) -m pip install -r backend/requirements.lock
	cd frontend && npm ci
	cd mcp && npm ci

check:
	cd mcp && npm run build
	cd backend && ../$(PYTHON) -m pytest -q
	cd backend && ../$(PYTHON) -m ruff check .
	cd backend && ../$(PYTHON) -m ruff format --check .
	cd frontend && npm run lint && npm run build
	cd mcp && node --test dist/tests/*.test.js

build:
	cd frontend && npm run build
	cd mcp && npm run build

credentials:
	cd backend && ../$(PYTHON) -m pesalens.access

mcp-config:
	cd mcp && npm run build && npm run config

openapi:
	cd backend && ../$(PYTHON) -c 'import json; from pesalens.main import app; print(json.dumps(app.openapi(), indent=2))' > integration-openapi.json

serve:
	cd backend && ../$(PYTHON) -m uvicorn pesalens.main:app --host 127.0.0.1 --port 4187
