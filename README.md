# PesaLens 0.3.0 — technical handoff and local installation

**This is source-delivered, synthetic-data demonstration software, not a production bank installation.** There is no downloadable PesaLens SDK, packaged installer, container/Kubernetes deployment, bank connector or production SSO. Install the engine once on a local evaluation machine; staff use its browser workspace. A bank application can call its versioned HTTP APIs without installing the engine in every client. MCP is an optional AI-host integration, not a prerequisite for deterministic reconciliation.

The companion product guide is included in [`docs/guide/`](docs/guide/), with an [**Install & run** page](docs/guide/install.html), architecture, requirements, diagrams and the POC checklist. This README remains the self-contained source handoff/runbook.

To view the complete guide locally, run from the repository root:

```sh
python3 -m http.server 4186 --bind 127.0.0.1 --directory docs/guide
```

Open <http://127.0.0.1:4186/install.html>. If the existing guide already occupies port 4186, use it instead of starting a duplicate. Guide links to the application assume its separate local server on port 4187. Publishing these HTML files to GitHub does not deploy either the guide or the application.

## 1. What runs where

```text
Local evaluation machine — bind only to 127.0.0.1
  Browser ── HTTP ──> Python/FastAPI :4187
                     ├─ serves frontend/dist (React/TypeScript built by Vite)
                     ├─ deterministic reconciliation + evidence/case/report APIs
                     ├─ SQLite: data/demo.sqlite3
                     └─ optional chat subprocess: node mcp/dist/src/chat.js
                          ├─ optional approved tool-capable model endpoint
                          └─ MCP stdio client → mcp/dist/src/index.js
                                               └─ /v1 HTTP APIs above

  Optional external MCP host ── stdio ──> mcp/dist/src/index.js → /v1 APIs
  Bank application prototype ── HTTP ─────────────────────────> /v1 APIs
```

The backend is authoritative for permissions, account scope, evidence and findings. The model cannot widen its server-configured identity/scope. Matching uses rules, not inference. SQLite remains the default laptop-demo choice. An explicit `PESALENS_DATABASE_URL` selects PostgreSQL for a fresh persistent synthetic installation; see section 7. This does not copy or migrate the laptop's SQLite records.

**Today:** five fictional incoming C2B seed cases, stored evidence, search, deterministic findings, escalation drafts, report snapshots, operational casework, an operations dashboard, preview-first synthetic CSV imports and optional read-only investigation chat. A matched record is **not settlement confirmation**; missing evidence is **not proof of missing money**. No real bank/M-PESA connection, payment initiation or ledger write is implemented or approved.

**Bank-target placement (planned, not installation instructions):** approved browser/CRM → bank identity and TLS gateway → scoped application/API and optional MCP/model → approved evidence/database and authorized bank/provider adapters. Identity, connectors, hardened deployment, production storage and operating controls still need implementation and bank acceptance. The local mode must remain on loopback. A separate Render/Supabase private synthetic POC package is described in section 7; it is not bank SSO or production hosting.

## 2. Recipient prerequisites and package contents

Use an ordinary, non-administrator account on a controlled evaluation machine and synthetic records only.

| Requirement | Evidence and compatibility boundary |
| --- | --- |
| Python with `venv` and pip | The current installation was validated on Python 3.9.6, Intel macOS 13. Ruff targets `py39`; there is no declared `requires-python` support matrix. Python 3.11/3.12 is a sensible fresh-machine evaluation choice, **not yet clean-machine validated** for this release. |
| Node.js and npm | `mcp/package.json` declares Node `>=20`; official MCP split packages require `>=20`. The current Node 20.18.0 environment worked, but a nested frontend `eslint-visitor-keys` 5.0.1 requires `^20.19.0 \|\| ^22.13.0 \|\| >=24`. For a fresh evaluation, prefer an organization-approved Node 22 release **at least 22.13**, then validate the locks; do not assume Node 20.18 meets every dev-tool requirement. |
| Shell, Make and browser | Commands below use a POSIX shell and Make. Windows/other OS installation has not been validated; no native Windows installer is supplied. Ordinary browser use does not require Chrome specifically; the separate Playwright suite does. |
| Dependency access | `make setup` downloads locked Python/npm dependencies. Air-gapped delivery would need a separately prepared, approved dependency bundle; none is supplied. No database server, Docker, Kubernetes or local model installation is required. |

Deliver the reviewed `backend/` source, synthetic `backend/fixtures/`, `requirements.lock`, example model configuration, `frontend/` and `mcp/` source with both npm lockfiles, `Makefile`, `.gitignore`, this README and `setup-gemini.command`. Preserve the source directory structure. Agree distribution/licensing terms and record the reviewed version; source availability does not itself grant an open-source licence.

**Exclude** the entire existing `data/` directory, `.env`, private configuration/key files anywhere else, real records, chats/history, exports/logs/support artifacts, `.venv/`, all `node_modules/`, caches, test output and both `dist/` directories. Do not copy the developer's credentials or Gemini settings. Build clean artifacts on the recipient machine. `.gitignore` is guidance, **not an export/redaction mechanism**; explicitly inspect a proposed handoff archive before delivery. No signed release or supply-chain attestation is supplied yet.

## 3. Clean local install

These are instructions for a **new recipient installation**, not commands to rerun against the existing presenter instance.

Extract the reviewed source as `pesalens`, open an interactive Terminal in its parent, then:

```sh
cd pesalens
python3 --version
node --version
npm --version
make --version
make setup
make build
make credentials
make serve
```

- `make setup` creates `.venv`, installs `backend/requirements.lock`, then runs `npm ci` in `frontend` and `mcp`. It does not install system runtimes.
- `make build` builds the frontend and MCP/chat TypeScript. Vite development mode is **not** needed: FastAPI serves the built UI.
- `make credentials` creates `data/integration-clients.json` with owner-only permissions (0600), without printing tokens. It deliberately refuses to overwrite an existing file.
- `make serve` runs `../.venv/bin/python -m uvicorn pesalens.main:app --host 127.0.0.1 --port 4187` from `backend/`, in the foreground. Leave that Terminal open.
- First backend startup initializes SQLite and seeds five C2B cases if the database has no demo `run_id`. Subsequent startups preserve records, casework, reports, audit and chat history. No model is enabled when the private model configuration is absent.

In another Terminal:

```sh
curl -fsS http://127.0.0.1:4187/api/health
curl -fsS http://127.0.0.1:4187/openapi.json -o /dev/null
```

Expect health `status: "ok"` and `mode: "synthetic-demo"`. On a model-free installation, `ai_enabled` is false; that is normal. An `ai_enabled: true` flag means configured readiness, not guaranteed provider connectivity. `/api/integrations` distinguishes configuration from a successful chat connection. Health is not a production dependency probe or bank acceptance test.

Open:

- Workspace: <http://127.0.0.1:4187/>
- Operations dashboard: <http://127.0.0.1:4187/#dashboard>
- API explorer: <http://127.0.0.1:4187/docs>
- Contract: <http://127.0.0.1:4187/openapi.json>

The API explorer may fetch its Swagger UI assets externally; the JSON contract is also available locally. `make openapi` writes a fresh contract to `backend/integration-openapi.json` without running the server.

### A first walkthrough without AI

On the recipient's new synthetic instance, search `DEMO0000001`, open its original evidence and read the pending finding. Inspect `DEMO0000003` for conflicting evidence. Compare all five scenarios before any deliberate demo mutation. Normal search/evidence/matching work without a model.

Case management allows `open`, `in_progress`, `waiting` and `resolved`, demo staff assignment and notes. Resolving requires a reason; a resolved case must reopen to `open` before progressing again. **Resolving an investigation never changes its deterministic accounting finding or source evidence.** `DEMO-OPS-*` assignees are labels, not authenticated employees. Notes record the authenticated service profile as actor.

The **Dashboard** (`/#dashboard`, browser-demo `GET /api/dashboard`) summarizes current stored findings and investigation progress in one read-only database snapshot. Unresolved means any investigation not operationally resolved, including matched payments. Age is measured from provider confirmation to the visibly labelled fixed scenario reference time, **not today's clock or time since case opening**. Bands are under 1 hour, 1 to under 24 hours, 1 to under 7 days and 7 days or more. Records after the reference time are counted separately with no assigned age and listed last; other unresolved cases are oldest first. Resolve/reopen changes the operational queue, not financial findings. Refresh explicitly or reopen Dashboard after mutations. It is not a historical as-of report, live feed, SLA monitor or alerting system. No new `/v1` endpoint or MCP tool is introduced.

Presenter controls for delayed evidence and reset mutate the dataset. Use only in a disposable, approved demonstration; do not use them to diagnose a live installation.

## 4. Versioned HTTP integration, not a separate SDK download

Use `/docs` or the OpenAPI JSON for exact bodies, response schemas and errors. `/api/*` is the broad local browser-demo surface; use `/v1/*` for integration contracts.

| Interface | Current route(s) |
| --- | --- |
| Capability discovery | `GET /v1/capabilities` |
| Search | `POST /v1/payments/search` |
| Case and stored evidence | `GET /v1/cases/{receipt}`, `GET /v1/payments/{receipt}/evidence`, `GET /v1/payments/{receipt}/bank-evidence` |
| Draft escalation | `POST /v1/cases/{receipt}/escalations` |
| Stored exception report | `POST /v1/reports`, `GET /v1/reports/{report_id}` |
| Synthetic ingestion | `POST /v1/ingestion/c2b-confirmations`, `POST /v1/ingestion/bank-postings` |
| CSV imports | `GET /v1/imports`, `POST /v1/imports/preview`, `GET /v1/imports/{batch_id}`, `POST /v1/imports/{batch_id}/commit`, `GET /v1/imports/templates/{source}.csv` |
| Casework | `GET/POST /v1/cases/{receipt}/workflow`, `POST /v1/cases/{receipt}/notes` |
| Chat/history | `POST /v1/chat/messages`, `GET /v1/chat/history` |

Ingestion accepts fictional adapter contracts, **not registered Safaricom callbacks or a universal core-banking API**. Identical source ID/payload replays are duplicates; conflicting payloads return 409. Escalations are review-only drafts; reports are stored snapshots, not delivered regulatory submissions.

### Bulk CSV import: implemented, preview first and commit explicitly

Open <http://127.0.0.1:4187/#imports> on your recipient's synthetic instance. Imports use the existing `connector` / `evidence:write` profile; browser requests select that fixed profile. There are **no additional installation steps, dependencies, profiles or scope changes** for imports.

1. Download the matching synthetic template: `/api/imports/templates/c2b.csv` or `/api/imports/templates/bank.csv`. Templates contain a header and one fictional example row, not empty files. Integration clients use the authenticated `/v1/imports/templates/{source}.csv` equivalent (`source` is `c2b` or `bank`).
2. Prepare UTF-8 CSV, at most **32 KiB (32,768 bytes) and 100 data rows**, with no NUL characters. Use exactly the selected contract's field names: no extra, missing or duplicate columns. The file must have at least one data row. These are synthetic C2B and fictional bank-adapter contracts, **not an arbitrary bank export or real Safaricom integration**.
3. Preview and review every row/error/duplicate. Preview persists the original CSV text, SHA-256 hash and batch result but **does not ingest evidence**. Invalid rows/conflicting payloads block the entire batch; correct the file and preview again.
4. Commit only after explicit human review. Commit revalidates the original file against current evidence in **one database transaction**. Identical source-ID/payload replays within the file or already stored are skipped; a different payload for an existing/repeated source identifier blocks **all** rows. No partial import is performed. Committed evidence is reconciled, but no external payment or financial posting is executed.
5. Reopen persisted batch history after a page refresh. `GET /v1/imports` returns metadata/limits plus the 20 most recent batches for the current client, exact permission/account scope and current run. Detail/commit access is also owner-, exact-scope- and run-protected.

Exact CSV header sets (the supplied templates give the canonical order):

```csv
TransactionType,TransID,TransTime,TransAmount,BusinessShortCode,BillRefNumber,MSISDN
```

```csv
entry_id,external_reference,account_reference,amount,currency,direction,status,posted_at
```

The first is `c2b`; the second is `bank`. Validation retains synthetic identifiers, fixed demo shortcode/currency and contract-specific time/amount rules; inspect the template/OpenAPI rather than mapping a real bank file by guesswork.

API preview body: `{"source":"c2b","file_name":"synthetic-c2b.csv","csv_text":"<UTF-8 CSV text>"}`. Provide a unique `Idempotency-Key` header for preview; inspect returned `id`, `run_id`, `state`, `rows` and `sha256`. To commit, send `POST /v1/imports/{batch_id}/commit` with body `{"run_id":"<preview.run_id>"}` and its own `Idempotency-Key`. Read detail with `GET /v1/imports/{batch_id}`; browser `/api/` counterparts use the same local-demo mutation header as other browser writes. Replays with identical keys/payloads reuse prior results; conflicting key reuse or changed/reset state requires review, not blind retry.

The three import MCP tools are `preview_import`, `get_import_batch` and `commit_import`, bringing the registered catalogue to twelve. An approved external import host must select `connector`; default `assistant` lacks import authority. Built-in chat still has **only its original three read-only tools** and cannot preview or commit imports. Demo reset clears batches and original CSV text as well as imported evidence; protect the database accordingly.

Generated demo profiles:

| Profile | Permissions/account boundary |
| --- | --- |
| `assistant` | Read payments/cases; create escalation drafts and reports; read own reports; all demo accounts. No ingestion or case-management permission. |
| `connector` | `evidence:write`, all demo accounts; synthetic JSON ingestion and CSV import preview/history/commit/templates. |
| `limited-reader` | Read payments/cases, create/read own reports; only `DEMO-001`. |
| `case-manager` | Read payments/cases plus `cases:manage`, all demo accounts. |

Bearer/profile checks are **demo service identities, not bank employee authentication**. The browser has broad local demo access and uses `X-PesaLens-Demo: synthetic-only` for `/api/` mutations; this header is not a security substitute for SSO/roles. Browser casework uses `/api/case-management/{receipt}` and the local case-manager profile.

### Non-financial API example with a privately entered placeholder

In an interactive Terminal at the source root, obtain **only your own generated `assistant` token** through an approved private local workflow. Enter it at the hidden prompt below in place of `<assistant-profile-token>`. Do not paste it into chat, a URL, source code, a command argument or a shared terminal transcript. This search does not alter source evidence or findings, but authenticated API operations may append demo audit records. **Do not run it against the presenter's instance during this documentation handoff.**

```sh
.venv/bin/python - <<'PY'
import getpass
import json
import urllib.request

token = getpass.getpass("Local assistant bearer token (hidden): ")
request = urllib.request.Request(
    "http://127.0.0.1:4187/v1/payments/search",
    data=json.dumps({"query": "DEMO0000001", "limit": 5}).encode(),
    headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
    method="POST",
)
with urllib.request.urlopen(request, timeout=10) as response:
    print(response.read().decode())
PY
```

No PesaLens client package is required; any approved HTTP/OpenAPI client can use the same contract. Do not distribute tokens with example requests. Expect 401 for missing/invalid credentials, 403 for denied permission/account, 404 for absent scoped records and 422 for invalid payloads.

### Casework concurrency and idempotency

Read the current workflow first. Progress writes need `cases:manage`, an `Idempotency-Key`, current `run_id`, `expected_version`, requested status and `assignee` (a permitted demo label or null). Notes need `cases:manage`, an idempotency key, current `run_id` and nonblank `note`. Escalations and report creation also require idempotency keys; consult the schema for allowed key syntax.

Retrying an identical write with its original key returns its prior result; reusing the key with a different payload, a stale workflow version or an old run can conflict (409). Reload and review state rather than blind overwrite. Do not change credentials/scopes to work around an authorization error.

## 5. Optional MCP host

`npm ci` already installs the official TypeScript MCP SDK split packages at 2.4.0: `@modelcontextprotocol/server` and the development/test `@modelcontextprotocol/client`. These are upstream protocol dependencies, **not a PesaLens SDK**.

With the backend running, use another Terminal at the root:

```sh
make mcp-config
```

This builds MCP then prints a host configuration containing local executable/file paths, **not token values**. Copy the JSON object (not npm/Make progress messages) into your approved MCP host's configuration. It launches `node mcp/dist/src/index.js` using stdio; no separate MCP network port is opened. Generated absolute paths belong to **that recipient's machine**: regenerate them after relocation. The host needs read access to the owner-only credential file and the backend must remain running.

`PESALENS_API_URL` defaults to `http://127.0.0.1:4187`; the demo MCP bridge accepts only an `http://127.0.0.1:<port>` origin. `PESALENS_CLIENTS_FILE` selects the local file; `PESALENS_MCP_CLIENT` selects the server-side profile (default `assistant`). The generated configuration chooses `assistant`; a separately approved casework host must deliberately select `case-manager`, or an import host `connector`, never broaden `assistant` to give the model writes.

Twelve registered tools:

```text
search_payments               get_reconciliation_case
get_bank_posting_evidence     create_escalation_draft
request_report                get_report
get_case_workflow             update_case_workflow
add_case_note                 preview_import
get_import_batch              commit_import
```

Registration does not grant authorization; each call still passes backend permission/account checks. Built-in chat uses `mcp/dist/src/chat.js` and allows **only search_payments, get_reconciliation_case and get_bank_posting_evidence**, even though the full server has twelve tools. No model is needed for API/MCP deterministic tools; an AI host's own inference remains its operator's responsibility.

## 6. Optional model configuration — disabled by default

Leave the model absent/disabled for the initial handoff. No external model request is needed to install, build, inspect status or reconcile. A configured model is not a proven connection. Existing live Gemini acceptance is incomplete: some synthetic questions succeeded, a later ambiguity check returned 503, and a limited-reader lookup was safely denied. Further live-model acceptance is paused; there is no production accuracy/reliability promise.

`backend/model-config.example.json` documents the disabled schema. The server-side adapter uses OpenAI-compatible chat-completions/tool-calling semantics for the configured provider, including a Gemini compatibility endpoint; provider independence does **not** guarantee every model or wire protocol works. A different protocol may require another adapter. A local model runtime/weights are not included.

Only if the owner has explicitly approved synthetic external inference and independently confirmed a **Free-tier project with no billing account attached**, optional private setup is:

```sh
bash setup-gemini.command
```

The helper prompts for `FREE` confirmation, then reads the API key with a hidden Terminal prompt. It writes owner-only `data/gemini-api-key` and `data/model-config.json` referencing that key file; it refuses to overwrite either existing file and makes no inference call. Its current configured model is `gemini-3.5-flash-lite`; availability/quota can change. Google Free-tier data handling is suitable here only for approved synthetic examples, never bank/customer data.

Restart the recipient backend after approved configuration changes. Do not paste keys into chat/frontend/tracked files, enable billing, authorize paid fallback, or add automatic retries. Changing approval booleans in a file is not bank security/data approval. The helper always uses the source-root `data/` directory; it does not honor path overrides described below.

### Hard demo safeguards

- Ten saved chat attempts per demo run **across clients**, including failed reserved attempts; new conversation/page refresh/restart does not reset that counter.
- One active question per backend process; at most four model calls and six tool calls per question.
- Whole turn: 90 seconds; individual model call: 45 seconds; MCP calls/bridge HTTP requests: 10 seconds; Python subprocess outer guard: 110 seconds. These are bounded ceilings, not response-time guarantees.
- No automatic model retries, continuation or provider/paid fallback.
- The current presenter run has reached its cap. **Do not reset, increase or bypass it.** Continue with deterministic features while live acceptance is paused.

## 7. Data, secrets and daily operation

| Setting/artifact | Default and handling |
| --- | --- |
| `PESALENS_DB` | SQLite file at source-root `data/demo.sqlite3`. Backend creates its parent directory. Not a database URL. |
| `PESALENS_DATABASE_URL` | Optional private PostgreSQL URL. When configured it takes precedence over `PESALENS_DB`; invalid configuration or database failure is explicit, with no SQLite fallback. Never put it in Git, browser code, chat or logs. |
| `PESALENS_VIEWER_USERNAME` / `PESALENS_VIEWER_PASSWORD` | Hosted browser/docs HTTP Basic login. Both are required on Render; the password must contain at least 24 ASCII characters. They do not replace `/v1` bearer tokens. |
| `PESALENS_PRESENTER_SECRET` | Separate hosted secret, at least 24 ASCII characters and different from the viewer password. The browser prompts for it only when reset or simulated-bank evidence is requested. |
| `PESALENS_TRUSTED_HOSTS` | Optional comma-separated exact custom hostnames. Render's own hostname is accepted from `RENDER_EXTERNAL_HOSTNAME`; ports, paths and wildcard host values are rejected. |
| `PESALENS_CLIENTS_FILE` | Source-root `data/integration-clients.json`. Loaded on backend startup; must be owner-only (0600). Missing file leaves versioned integration auth unavailable until credentials are generated and the backend restarted. |
| `PESALENS_MODEL_CONFIG` | Source-root `data/model-config.json`. Missing file disables the model; existing configuration must be 0600. A configured `api_key_file` must also be a small owner-only file; otherwise `api_key_env` names the backend-inherited environment variable. |
| `PESALENS_API_URL` | MCP/chat's backend origin; default `http://127.0.0.1:4187`. Set it too when running an isolated backend on another port. |
| Built output | `frontend/dist` and `mcp/dist`; regenerate after source updates. |

Use **absolute paths** for overrides and `api_key_file`. Overrides are plain filesystem paths, relative to the launching process's current working directory, not automatically source-root-relative; Make starts the backend inside `backend/`, and an external MCP host may start elsewhere. Do not use a quoted `~` expecting automatic expansion. Defaults, unlike overrides, are resolved from source locations. Owner-only files do not replace machine/disk access controls.

### Optional PostgreSQL storage for a fresh synthetic installation

The locked Psycopg driver is included in `make setup`. Configure `PESALENS_DATABASE_URL` through the backend's private secret environment. To evaluate locally without putting the URL in shell history, use an interactive **Bash** terminal:

```sh
printf 'Private PostgreSQL URL: '
read -r -s PESALENS_DATABASE_URL
printf '\n'
export PESALENS_DATABASE_URL
make serve
```

For the planned Supabase Free database, use its **session pooler** connection string (port 5432), or a reachable direct PostgreSQL connection, with `sslmode=require` for remote access. Transaction pooling has not been validated; do not use it for this release. The backend database role must be able to create and own the private `pesalens` schema and its tables. Do not expose that schema through Supabase's Data API or share the database-owner credential with the frontend. Tables have row-level security enabled without public policies; application authorization remains enforced by the backend.

First startup creates schema version 1 and seeds five fictional cases. Subsequent startup preserves the run, evidence, casework, imports, reports and saved chats. Money uses `BIGINT` minor units, and imports/chat have explicit insertion order. Write transactions take a database-wide advisory lock, preserving SQLite's single-writer demo behavior across processes; read snapshots use repeatable-read isolation. This is correctness for a small POC, not a scaling claim. Connections, statements and lock waits are bounded to ten seconds. An unrecognized schema version fails rather than guessing an upgrade.

**No SQLite-to-PostgreSQL data transfer, general migration framework or PostgreSQL backup/restore rehearsal is included.** Use approved PostgreSQL backup tooling and verify recovery separately; the SQLite file-copy instructions below do not apply to PostgreSQL.

### Private Render Free + Supabase Free synthetic POC

`Dockerfile`, `.dockerignore` and `render.yaml` package one non-root, single-worker Python 3.12/Node 22 service using current multi-platform base-image digests recorded on 20 December 2026. The build compiles the browser and MCP bridge, then prunes development Node packages; the runtime installs `backend/requirements-runtime.lock`. Local databases, credentials, model configuration, test output and build directories are excluded from the image context. `/api/health` remains unauthenticated for Render. The browser, static files, `/api`, `/docs` and OpenAPI are protected by the shared viewer login; `/v1` remains separately protected by existing bearer-token clients. Reset and simulated-bank evidence additionally require the presenter secret.

Render startup deliberately fails if PostgreSQL or any hosted-access setting is missing, rather than exposing the workspace or falling back to ephemeral SQLite. `render.yaml` selects one Free Docker web service, disables automatic deploys, prompts for all four private values and leaves AI disabled. It does not contain secret values or create Supabase. A missing `PESALENS_CLIENTS_FILE` keeps versioned integration clients unavailable; that is the intended initial browser-only hosted state.

Use Render's Blueprint flow only after creating an approved Supabase Free project and privately supplying its session-pooler URL. The selected POC region is **Frankfurt** for both services. Use `sslmode=require`, select the Free service plan, and do not add a payment method or paid fallback for this POC. Render Free can sleep after inactivity and lose local files; Supabase Free has quotas and inactivity behavior. Persistent records depend on the external PostgreSQL connection. Initial hosted acceptance must verify login denial, presenter denial, AI-disabled status, restart persistence and absence of SQLite fallback before sharing the URL.

The private synthetic POC is deployed at **<https://pesalens-poc.onrender.com>** from commit `e56c1c0`. It requires the separately shared viewer login; credentials are not in source or this runbook. Live acceptance on 20 December 2026 verified unauthenticated health, anonymous browser/API denial, separate `/v1` bearer challenge, viewer login, wrong-presenter denial, correct presenter actions, AI disabled, Supabase state surviving a Render process restart, and a final clean demo reset. This does not verify a 15-minute cold start, PostgreSQL backup/restore, load, uptime, bank identity or real data.

**Stop:** Ctrl-C in the foreground server Terminal and wait for shutdown. **Restart:** rerun `make serve` with the same environment. Avoid multiple workers/instances sharing one demo database: concurrency/production scaling has not been accepted. Do not kill unrelated processes if port 4187 is busy.

Ordinary restart preserves the database and ten-attempt accounting; it only clears the process-local model `connection_verified` indication. Startup can mark a valid configuration ready without probing the provider. Do not send a new question just to make the status look green.

**Backup:** no production backup automation exists. For a careful offline demo snapshot, stop the server and any writer first, confirm they have exited, then copy the SQLite database **and any associated SQLite sidecar files as a consistent stopped set** to an access-controlled location. Do not simply copy a running database. Protect private credentials/model config/key separately; do not include them in a source distribution or support bundle. Test restoration only into an isolated copy with compatible source/dependencies. No turnkey recovery script or bank-grade RPO/RTO has been validated.

**Reset is destructive:** the explicit demo reset removes source/evidence records, import batches/original CSV text, casework/notes, reports, chat attempts/history, audit/history and idempotency records, then reseeds a new run. It is not a restart or backup strategy. Do not delete the database or call reset to fix configuration, preserve a cap bypass, or reproduce a screenshot.

### Existing-installation upgrade

Stop only the recipient's own server; take the offline snapshot above. Review release differences, preserve private files/data outside the replacement source, keep existing credentials/scopes and rebuild from the reviewed locks. `make setup` is for dependency installation; `make build` is needed for changed UI/MCP source. No general migration/rollback framework or cross-version compatibility guarantee is supplied. Test a copied synthetic installation before replacing the working one; restore a matching source/database snapshot if rollback is required.

For an older credential file missing the new separate case-manager profile, **do not regenerate existing credentials**:

```sh
cd backend
../.venv/bin/python -m pesalens.access --enable-case-management
cd ..
make serve
```

The opt-in helper adds `case-manager` without rotating existing tokens or changing existing scopes and does nothing if the profile already exists. The backend must restart to load it. Chat history is scoped to service identity and permission/account scope; widening or replacing `assistant` can make existing conversations inaccessible. Preserve it.

## 8. Validation and safe browser-test isolation

`make check` builds MCP, runs backend pytest, Ruff lint/format checks, frontend lint/build and Node MCP/model tests. It does **not** run Playwright. Tests must use isolated synthetic instances with no live reset or inference; passing them is not clean-machine installation validation or bank acceptance. Backend tests isolate model configuration; model tests use fixtures, not external inference.

The backend suite also runs against real PostgreSQL when `PESALENS_TEST_POSTGRES_URL` is privately set to a **disposable local database**:

```sh
cd backend
../.venv/bin/python -m pytest -q
```

Those fixtures **reset the PostgreSQL demo data before each storage test**. They reject remote database URLs; never supply the presenter or hosted database. Without that variable, tests use isolated SQLite files and skip the two PostgreSQL-only checks. Validation used disposable PostgreSQL 16.2 on this laptop, including existing scope/import/chat regressions, concurrent ingestion/report replay, large money, consistent snapshots and schema-version rejection. This is not a Supabase connection or independent-machine certification.

**Browser tests reset/mutate their target.** `frontend/playwright.config.ts` defaults to the live port 4187, uses installed Google Chrome and does not start a server. Never run `npm run test:e2e` unqualified against the presenter.

For a new, disposable test instance, first finish dependency installation/build. In a separate Terminal at the source root, create a **new** test directory (if it already exists, stop and review it, do not overwrite):

```sh
mkdir -p data
mkdir -m 700 data/browser-test
export PESALENS_DB="$PWD/data/browser-test/demo.sqlite3"
export PESALENS_CLIENTS_FILE="$PWD/data/browser-test/integration-clients.json"
export PESALENS_MODEL_CONFIG="$PWD/data/browser-test/model-config.json"
export PESALENS_API_URL="http://127.0.0.1:4188"
install -m 600 backend/model-config.example.json "$PESALENS_MODEL_CONFIG"
make credentials
cd backend
../.venv/bin/python -m uvicorn pesalens.main:app --host 127.0.0.1 --port 4188
```

Keep all these variables together in that server Terminal. The disabled example prevents inherited private live-model configuration from being used. In another Terminal at the source root:

```sh
curl -fsS http://127.0.0.1:4188/api/health
# Verify synthetic-demo and ai_enabled:false before continuing.
cd frontend
PESALENS_TEST_URL=http://127.0.0.1:4188 npm run test:e2e
```

Use an unused port and a different fresh directory if either is occupied. These are separate-process instructions, not a change to `make serve`'s fixed 4187 port. Tests use synthetic fixtures/model interception; no external inference should be configured. Stop only the isolated server with Ctrl-C when finished and retain/delete only its disposable files under your approved retention policy.

## 9. Troubleshooting without data loss

| Symptom | Check/action |
| --- | --- |
| Missing UI / stale UI | Run `make build` from reviewed source; confirm `frontend/dist` exists. Restart your own backend after backend changes. |
| `chat_not_built` / Node not found | Build MCP; ensure the backend process inherits a PATH containing the selected Node executable. Search/evidence still work. |
| Credential 503 / no case management | Generate credentials once for a fresh install, or use the opt-in case-manager upgrade for an older file; restart. Never overwrite the credential file as a quick fix. |
| Permission error at startup | Check path ownership/mode without printing contents. Credentials, model config and key files must be owner-only 0600. |
| 401 / 403 | Verify selected service profile and permitted account. `limited-reader` is restricted to `DEMO-001`; do not widen it to make a demonstration pass. |
| 409 on workflow | Reload current run/version, inspect the prior outcome and idempotency key; do not blindly resubmit. |
| Chat disabled / provider 503 or 429 | Inspect local status/error code, approvals, availability/quota and adapter compatibility without exposing keys. Ready is not connectivity-tested. Do not enable billing, loop retries or switch provider automatically. |
| `chat_run_limit` / `chat_busy` | Respect the shared cap or wait for the active turn. Do not reset a valued run or start another instance to bypass controls. |
| Port already in use | Identify the owner with your approved local tools; leave an existing service untouched. Isolate evaluation on another loopback port and update MCP API origin. |
| npm engine warning / install failure | Compare selected runtime to declared/nested engines and locks; validate in a fresh reviewed environment rather than changing global runtimes or lockfiles on a working presenter machine. |

## 10. Bank production gates and ownership

None of the following is enabled by these local install commands:

- Approved deployment/OS/runtime matrix, signed reproducible releases, dependency inventory/licences and vulnerability review; installer/container packaging and capacity/load testing.
- TLS termination, employee SSO, bank roles and account entitlement, verified caller context, network segmentation/egress policy, secrets/key management and approved support access.
- Authorized bank/M-PESA connectors, real source mappings/freshness, durable ingestion/replay, bank-approved reconciliation rules and evidence validation.
- Approved production database and implemented migrations, encryption, immutable audit/retention, observability/alerts, offline/online backup design and tested restoration, HA/DR and incident response.
- Model/data residency and privacy approval, protocol compatibility, grounded-answer/access-denial acceptance, cost/quota controls and explicit no-paid-fallback policy. Deterministic work must remain usable without inference.
- Separate approval and engineering for any financial write/maker-checker workflow; none is implemented.

**Product team:** supply reviewed source/contracts, explain limitations, implement missing controls, support reproducible fixes and agree update/licensing terms. **Bank technology/security:** nominate hosting, identity, network, secrets, database, operations and source-system owners. **Bank operations/finance:** approve evidence mapping, findings and casework interpretation. **Jointly:** agree one evaluation flow, data boundaries, acceptance tests, support/incident responsibilities and a go/no-go gate before real data.

Ask before a pilot: Who owns each source and authorizes access? Where may evidence/prompts/backups reside? Which identity/roles must be enforced? Who operates recovery and updates? What latency, freshness, concurrency and correctness thresholds will be measured? Who signs off reconciliation versus settlement? This local demo answers “how does it run?”, not “has the bank approved it?”.

## 11. Synthetic POC acceptance checklist — 17 December 2026

**Decision:** the deterministic workflow passes this local synthetic rehearsal. This is not acceptance of the complete AI-led presentation, a real-data pilot or production deployment. No real bank data, external model requests, live resets, credential changes or usage-cap changes were involved.

| Check | Expected outcome | Rehearsal result |
| --- | --- | --- |
| Source-only installation | Source and locks install without the presenter's data, credentials, private model configuration, existing dependencies or builds. | **PASS, same laptop:** staged source only; new `.venv` and `node_modules`; `make setup`, `make build`, `make credentials`, `make check` and the browser acceptance journey passed. This reuses the laptop's runtimes/network/cache/Chrome, not a separately validated machine or bank-led install. |
| Invalid CSV and preview | One invalid row blocks the entire file; preview never ingests financial evidence. | **PASS:** mixed valid/invalid batch could not commit (409); original five payments unchanged. Valid preview likewise left them unchanged. |
| Duplicate-safe commit | Duplicate rows/replays do not create extra payments or change existing source evidence. | **PASS:** three C2B rows created two cases and skipped the duplicate; complete replay created zero records and left the workspace unchanged. |
| Deterministic findings | Matching bank evidence produces a match; conflicting amounts remain a discrepancy. | **PASS:** `DEMO0000006` matched KES 1,200.00; `DEMO0000007` retained KES 7,000.00 versus KES 6,900.00. |
| Evidence integrity | Uploaded CSV text and stored canonical JSON retain their SHA-256 integrity. | **PASS:** browser checked uploaded CSV hash and both conflict evidence hashes; database checks verified every stored CSV/evidence hash. This is integrity checking, not immutable audit certification. |
| Casework | Assignment, notes and required resolution reasons persist; resolving does not change accounting. | **PASS:** assigned `DEMO-OPS-002`, progressed, noted and resolved case 7; blank reason disabled save; reload retained casework and left findings, postings and evidence unchanged. Attribution is the case-manager service profile, not employee SSO. |
| Drafts and reports | Generate a human-review draft and exceptions report from actual records. | **PASS:** unsent escalation generated; downloaded CSV and stored report retained the resolved accounting conflict and excluded the matched payment. Stored report replay returned the same snapshot. |
| Dashboard | Operational resolution and reconciliation remain distinct; fixed-reference ageing is explicit. | **PASS:** seven payments, five unreconciled and six operationally unresolved; resolved case 7 absent from operational queue; matched case 6 still open and labelled after reference time. |
| Demo integration access | Scoped clients cannot retrieve/search out-of-scope cases, ingest without permission or read another owner's report. | **PASS:** actual HTTP checks returned scoped empty search/403 as appropriate. Broad `/api` browser access is still the declared local demo boundary, not bank authorization. |
| Operation without AI | Search/import/reconciliation/casework/reporting work while the model is disabled, without fake AI answers. | **PASS:** model status explicitly disconnected; question entry/send disabled; zero chat attempts and zero external browser requests. Real-provider availability and answer quality were not tested. |
| Restart | Persisted cases, evidence, casework, imports and reports survive stopping/restarting the isolated process. | **PASS:** every database table hash matched immediately after startup; API snapshots and stored report were unchanged. |
| Offline backup/restore | A stopped synthetic SQLite snapshot restores to a different database path with integrity and records preserved. | **PASS for exercised records:** no sidecars were present; all table hashes and API/report snapshots matched after restore. The same freshly generated test credentials were retained separately. Chat history was empty; populated chat recovery, key recovery, another-machine restore and production RPO/RTO remain unverified. |

### Repeat the browser acceptance journey

Prepare a **new disposable, model-disabled** instance using section 8. This test resets its target and must never run against the presenter or an installation whose data should be retained. The test requires an explicit `PESALENS_TEST_URL`, refuses port 4187 and checks synthetic mode with AI disabled **before** reset.

```sh
cd frontend
PESALENS_TEST_URL=http://127.0.0.1:4188 npm run test:e2e -- tests/poc-acceptance.spec.ts
```

`frontend/tests/poc-acceptance.spec.ts` uploads the templates through the actual browser and covers the import-to-report journey above. It attaches a synthetic exceptions CSV, dashboard screenshot and per-step JSON evidence to Playwright results. It does not configure or call a model. Permission, process-restart and offline-copy restoration checks were performed separately against disposable instances; the browser test does not automate them.

The source-only rehearsal passed 61 backend tests, 19 MCP/model-fixture tests, Ruff, frontend lint/typecheck/build and MCP build, then repeated the browser acceptance journey on the newly installed source. The final existing browser suite passed all 18 tests in another isolated, AI-disabled instance. Dependency installation still emits the already documented transitive Node engine warning on Node 20.18; this does not establish support for that runtime on other machines.

**Dependency release gate remediated for the reported advisories:** npm's compatible lockfile update replaced `cross-spawn` 7.0.6 with 7.1.2 in both projects and frontend `minimatch` 11.0.9 with 11.0.19. The MCP client is now correctly declared as a production dependency because the built chat bridge imports it at runtime. `npm audit --audit-level=low` reports zero known vulnerabilities in both trees; frontend lint/build, MCP build and the complete checks pass. This closes only the specifically reported audit gate, not a full supply-chain or licence assessment. Node 20.18 still emits the documented nested engine warning; the container uses the pinned Node 22 base-image digest.

### Remaining POC gates

- **Independent recipient installation:** have another technical person follow this runbook on a fresh, approved environment; validate its chosen OS/runtime and dependency access. The same-laptop rehearsal does not close this gate.
- **Hosted acceptance and recovery:** deploy only after private Supabase/Render configuration is approved; verify cold start, authentication, presenter controls, persisted restart, failure behavior and PostgreSQL backup/restore. Packaging and local hosted-mode tests do not establish that evidence.
- **Complete live-AI acceptance:** clarification/ambiguity, changed evidence, follow-ups and unavailable-provider behavior on the approved actual model remain incomplete. The presenter's existing ten-attempt cap is exhausted and unchanged. Agree explicit test capacity and data/cost boundaries before any new calls; no reset, implicit retry or paid fallback.
- **Populated conversation recovery:** exercise restore with completed synthetic conversations under a controlled fixture or separately approved live test; do not imply that restoring an empty chat table validates this.
- **Bank-agreed acceptance:** name operations/technical owners, supported C2B sources, test cases, measurable success criteria, exclusions and the person signing off. Investigation-time savings, model accuracy, performance and source completeness have not been established.
- **Real data or bank access:** the shared POC login is suitable only for named synthetic-demo viewers, not employee identity or account entitlement. Obtain bank identity, hosting/network, secrets, source and model/data-handling approval before real data. No financial writes are authorized.
