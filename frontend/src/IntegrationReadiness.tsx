import { useEffect, useState } from 'react';
import { errorMessage, request } from './api';

interface Capabilities {
  api_version: string;
  integration_configured: boolean;
  api_docs_url: string;
  openapi_url: string;
  mcp_transport: string;
  mcp_tools: string[];
  ingestion: string[];
  unavailable: string[];
  notice: string;
  model_configured: boolean;
  model_connected: boolean;
}

export function IntegrationReadiness() {
  const [data, setData] = useState<Capabilities | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request<Capabilities>('/api/integrations', 'GET', controller.signal)
      .then(setData)
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [attempt]);
  return <section className="card contract-library" aria-labelledby="integration-title">
    <p className="eyebrow">VERSIONED APIS / TYPED MCP TOOLS</p>
    <h2 id="integration-title">One engine. Two integration interfaces.</h2>
    {error && <div role="alert" className="error">{error}
      <button onClick={() => { setError(''); setAttempt(attempt + 1); }}>Retry capabilities</button></div>}
    {!data && !error && <p role="status">Loading integration capabilities...</p>}
    {data && <>
      <p className="notice">{data.notice}</p>
      <div className="integration-grid">
        <article className="integration-card"><h3>HTTP API / {data.api_version}</h3>
          <p>Validated JSON ingestion, account-scoped payment search, evidence, case management, escalation drafts
            and stored reports. Integration calls require an owner-issued bearer credential.</p>
          <p><strong>Client profiles:</strong> {data.integration_configured ? 'Configured for the local demo' : 'Not configured - run make credentials and restart'}</p>
          <a href={data.api_docs_url} target="_blank" rel="noreferrer">Open API reference</a>
          {' / '}<a href={data.openapi_url} target="_blank" rel="noreferrer">OpenAPI JSON</a>
        </article>
        <article className="integration-card"><h3>MCP / {data.mcp_transport}</h3>
          <p>The local MCP process uses the official SDK and calls these same versioned APIs.
            It holds a fixed client profile, not permissions supplied by a model.</p>
          <p><strong>Model connection:</strong> {data.model_configured
            ? data.model_connected
              ? 'Verified by a successful synthetic chat request. Availability and free-tier quota can change.'
              : 'Configured, not connectivity-tested. See Investigation chat for usage and evidence.'
            : 'not configured. Tools are available to an authorized MCP host; no AI conversation or model billing is enabled.'}</p>
        </article>
      </div>
      <h3>Implemented tool catalogue</h3>
      <ul className="tool-list">{data.mcp_tools.map(tool => <li key={tool}><code>{tool}</code></li>)}</ul>
      <p className="muted small">Search and read tools inspect stored evidence. Case-management, draft and report tools
        write operational records only and require an idempotency key for safe retries.
        No tool creates payments, changes ledger entries or grants itself access.
        Case-management writes require the separate case-manager profile and cases:manage permission.
        Investigation chat remains read-only and cannot invoke these writes.
        Demo reset clears case work, stored reports, idempotency keys and demonstration audit records.</p>
      <h3>Inbound adapter contracts</h3>
      <p>{data.ingestion.join(' and ')}. These are demo adapter interfaces, not registered
        Safaricom callback URLs or verified bank integrations.</p>
      <pre tabIndex={0}><code>{`POST /v1/ingestion/c2b-confirmations
POST /v1/ingestion/bank-postings
GET  /v1/imports
POST /v1/imports/preview
GET  /v1/imports/{batch_id}
POST /v1/imports/{batch_id}/commit
POST /v1/payments/search
GET  /v1/cases/{receipt}
GET  /v1/cases/{receipt}/workflow
POST /v1/cases/{receipt}/workflow
POST /v1/cases/{receipt}/notes
GET  /v1/payments/{receipt}/evidence
GET  /v1/payments/{receipt}/bank-evidence
POST /v1/cases/{receipt}/escalations
POST /v1/reports
GET  /v1/reports/{report_id}
GET  /v1/capabilities`}</code></pre>
      <p><strong>Chat API:</strong> <code>POST /v1/chat/messages</code> uses the caller's fixed
        account scope and requires bearer authentication. The browser uses a separate local-demo route.
        No provider settings, keys or permissions are accepted in a chat request.</p>
      <p><strong>CSV imports:</strong> the Imports page uses the connector profile and the same
        evidence-write permission as ingestion APIs. Download exact synthetic templates, preview
        at most 100 rows / 32 KiB, then explicitly commit the entire valid batch.
        Preview/commit need idempotency keys; commit also needs the preview run ID.
        Batch retrieval is bound to the creating client and exact scope. Chat cannot invoke import writes.</p>
      <details><summary>Local integration setup</summary>
        <p>From the PesaLens project directory, after installing dependencies:</p>
        <pre tabIndex={0}><code>{`make credentials   # creates owner-only local demo profiles; never overwrites
make build         # builds browser app and MCP bridge
make serve         # restart the local backend to load the profiles
make mcp-config    # prints host configuration, not token values`}</code></pre>
        <p>For an existing demo installation, run <code>python -m pesalens.access --enable-case-management</code>
          {' '}from the backend with the project virtual environment, then restart.
          This adds a separate case-manager profile without changing chat credentials or scopes.</p>
        <p className="small muted">Credentials stay in the ignored data directory, not browser storage or prompts.
          Do not start a second server on an occupied port. Register a host only after approving its data handling;
          connecting a model is a separate step.</p>
      </details>
      <h3>Not implemented or connected</h3>
      <ul>{data.unavailable.map(item => <li key={item}>{item}</li>)}</ul>
    </>}
  </section>;
}
