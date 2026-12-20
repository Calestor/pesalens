import { useCallback, useEffect, useState } from 'react';
import { errorMessage, request } from './api';
import { IntegrationReadiness } from './IntegrationReadiness';
import { Chat } from './Chat';
import { CaseWorkflow } from './CaseWorkflow';
import { Imports } from './Imports';
import { Dashboard } from './Dashboard';
import type { CaseDetail, CaseState, Contracts, DemoMetadata, PaymentCase } from './types';

const labels: Record<CaseState, string> = {
  matched: 'Matched',
  pending: 'Evidence pending',
  exception: 'Needs review',
  ambiguous: 'Ambiguous',
};

function amount(value: string) {
  return new Intl.NumberFormat('en-KE', {
    style: 'currency', currency: 'KES', currencyDisplay: 'code',
  }).format(Number(value));
}

function time(value: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi', dateStyle: 'medium', timeStyle: 'short',
  }).format(new Date(value)) + ' EAT';
}

function Badge({ state }: { state: CaseState }) {
  return <span className={`badge ${state}`}>{labels[state]}</span>;
}

function Json({ value }: { value: unknown }) {
  return <pre tabIndex={0}><code>{JSON.stringify(value, null, 2)}</code></pre>;
}

function ContractLibrary() {
  const [data, setData] = useState<Contracts | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request<Contracts>('/api/demo/contracts', 'GET', controller.signal)
      .then(setData)
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [attempt]);
  return <section className="card contract-library" aria-labelledby="contracts-title">
    <p className="eyebrow">MESSAGE CONTRACTS</p>
    <h2 id="contracts-title">Follow the evidence, down to the JSON.</h2>
    {error && <div role="alert" className="error">{error} <button onClick={() => {
      setError(''); setAttempt(attempt + 1);
    }}>Retry</button></div>}
    {!data && !error && <p role="status">Loading synthetic message examples...</p>}
    {data && <>
      <p className="notice">{data.notice}</p>
      <p><strong>Implemented now:</strong> {data.supported_ingestion}</p>
      <p>{data.scenarios.notice}</p>
      <details open><summary>C2B confirmation - ingested by this demo</summary>
        <Json value={data.scenarios.c2b_confirmations[0]} />
      </details>
      <details><summary>Matching bank posting - our fictional adapter contract</summary>
        <Json value={data.scenarios.delayed_bank_posting} />
      </details>
      {data.examples.map(example => <details key={example.name}>
        <summary>{example.name} - reference only</summary>
        <p>{example.purpose}</p>
        <h3>Request</h3><Json value={example.request} />
        <h3>Immediate acknowledgement</h3><Json value={example.acknowledgement} />
        <h3>Later callback</h3><Json value={example.callback} />
      </details>)}
      <p className="muted">Provider acknowledgement is not completion, bank posting or settlement.
        No external requests are dispatched. Source documentation opens only when you follow a link.</p>
      <div className="link-row">{data.documentation.map(url =>
        <a key={url} href={url} target="_blank" rel="noreferrer">{url.split('/').pop()} docs</a>,
      )}</div>
    </>}
  </section>;
}

function CasePanel({ receipt, revision, actionBusy, onDraft }: {
  receipt: string;
  revision: number;
  actionBusy: boolean;
  onDraft: (receipt: string) => void;
}) {
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setDetail(null);
    setError('');
    request<CaseDetail>(`/api/cases/${encodeURIComponent(receipt)}`, 'GET', controller.signal)
      .then(setDetail)
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [receipt, revision, attempt]);
  return <aside className="card case-panel" aria-labelledby="case-title">
    <div className="panel-heading"><p className="eyebrow">INVESTIGATION FILE</p><span>READ-ONLY FINANCIALLY</span></div>
    <h2 id="case-title">{receipt}</h2>
    {error && <div className="error" role="alert">{error}
      <button onClick={() => setAttempt(attempt + 1)}>Retry case</button></div>}
    {!detail && !error && <p role="status">Retrieving evidence...</p>}
    {detail && <>
      <div className="case-summary"><strong>{amount(detail.amount)}</strong>
        <Badge state={detail.finding.state} /></div>
      <p className="muted">Account {detail.account_reference} / C2B incoming payment</p>
      <section className={`finding finding-${detail.finding.state}`}>
        <h3>{detail.finding.title}</h3>
        <p>{detail.finding.explanation}</p>
        <p><strong>Next step:</strong> {detail.finding.next_step}</p>
      </section>
      <CaseWorkflow key={receipt} receipt={receipt} onChanged={() => setAttempt(value => value + 1)} />
      <h3 className="subheading">Evidence comparison</h3>
      <div className="comparison">
        <article><span>Provider confirmation</span><strong>{amount(detail.amount)}</strong>
          <small>{detail.account_reference} / KES</small>
          <small>{time(detail.occurred_at)}</small>
          <a href={`#evidence-${detail.evidence_id}`}>Evidence #{detail.evidence_id}</a>
        </article>
        {detail.postings.length === 0
          ? <article className="empty-evidence"><span>Bank posting</span>
            <strong>Not available</strong><small>Not proof of a missing credit</small></article>
          : detail.postings.map(row => <article key={row.entry_id}><span>{row.entry_id}</span>
            <strong>{amount(row.amount)}</strong><small>{row.account_reference} / {row.currency}</small>
            <small>{time(row.posted_at)}</small>
            <a href={`#evidence-${row.evidence_id}`}>Evidence #{row.evidence_id}</a>
          </article>)}
      </div>
      <details className="evidence-group" open>
        <summary>Original message evidence ({detail.evidence.length})</summary>
        {detail.evidence.map(item => <article id={`evidence-${item.id}`} key={item.id} className="evidence-item">
          <h4>#{item.id} / {item.source}</h4>
          <p>Source time: {time(item.recorded_at)}<br />
            Demo ingestion: {time(item.received_at)}</p>
          <details><summary>Inspect preserved JSON</summary><Json value={item.payload} />
            <p className="hash">SHA-256 of canonical JSON: {item.sha256}</p>
          </details>
        </article>)}
      </details>
      <details><summary>Case history ({detail.history.length})</summary>
        <ol className="timeline">{detail.history.map(item => <li key={item.id}>
          <strong>{item.kind.replaceAll('_', ' ')}</strong>
          <p>{item.description}</p><small>{time(item.at)}</small>
        </li>)}</ol>
      </details>
      <button className="button secondary full-width" disabled={actionBusy || detail.finding.state === 'matched'}
        onClick={() => onDraft(receipt)}>Prepare escalation draft</button>
      <p className="muted small">Rule-based draft for staff review. Nothing is sent.
        Matched cases do not need an unresolved-case escalation.</p>
      <div className="ai-notice"><strong>Investigation chat</strong>
        <p>Open Investigation chat to check model readiness and ask questions.
          A model must be configured and approved before AI calls are enabled.
          These case findings are deterministic, not AI responses.</p></div>
      <p className="rule-version">Rules: {detail.rule_version}</p>
    </>}
  </aside>;
}

export function App() {
  const [page, setPage] = useState<'workspace' | 'contracts' | 'integrations' | 'chat' | 'imports' | 'dashboard'>(
    () => window.location.hash === '#chat' ? 'chat' : window.location.hash === '#imports' ? 'imports'
      : window.location.hash === '#dashboard' ? 'dashboard' : 'workspace',
  );
  const [modelReady, setModelReady] = useState(false);
  const [chatGeneration, setChatGeneration] = useState(0);
  const [metadata, setMetadata] = useState<DemoMetadata | null>(null);
  const [cases, setCases] = useState<PaymentCase[]>([]);
  const [selected, setSelected] = useState('DEMO0000001');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<CaseState | 'all'>('all');
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');

  const refresh = useCallback(async () => {
    const snapshot = await request<{ metadata: DemoMetadata; cases: PaymentCase[] }>('/api/workspace');
    setMetadata(snapshot.metadata);
    setCases(snapshot.cases);
  }, []);

  useEffect(() => {
    let active = true;
    refresh().catch((cause: unknown) => {
      if (active) setError(errorMessage(cause));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refresh]);

  async function act(action: () => Promise<string>) {
    setBusy(true); setError(''); setNotice('');
    try {
      const message = await action();
      await refresh();
      setRevision(value => value + 1);
      setNotice(message);
    } catch (cause) {
      console.error('PesaLens action failed', cause);
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function presenterAction(path: string) {
    let secret = '';
    if (metadata?.presenter_secret_required) {
      secret = window.prompt('Enter the separate presenter secret for this hosted action:') ?? '';
      if (!secret) throw new Error('Presenter action cancelled.');
    }
    return request<{ detail: string }>(
      path,
      'POST',
      undefined,
      secret ? { 'X-PesaLens-Presenter': secret } : {},
    );
  }

  async function downloadReport() {
    await act(async () => {
      const response = await fetch('/api/reports/exceptions.csv');
      if (!response.ok) throw new Error(`Report download failed (${response.status}).`);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url; link.download = 'pesalens-demo-exceptions.csv'; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      return 'Downloaded the current synthetic exceptions report.';
    });
  }

  const visible = cases.filter(item =>
    (filter === 'all' || item.finding.state === filter)
    && `${item.receipt} ${item.account_reference}`.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return <div className="app-shell">
    <a className="skip-link" href="#main">Skip to workspace</a>
    <aside className="sidebar">
      <a className="brand" href="/"><span className="brand-mark">P</span><span>PesaLens<small>PAYMENT INTELLIGENCE</small></span></a>
      <p className="sidebar-label">OPERATIONS</p>
      <nav aria-label="Application">
        <button aria-current={page === 'dashboard' ? 'page' : undefined}
          onClick={() => setPage('dashboard')}><span aria-hidden="true">00</span> Dashboard</button>
        <button aria-current={page === 'workspace' ? 'page' : undefined}
          onClick={() => setPage('workspace')}><span aria-hidden="true">01</span> Investigations</button>
        <button aria-current={page === 'contracts' ? 'page' : undefined}
          onClick={() => setPage('contracts')}><span aria-hidden="true">02</span> JSON library</button>
        <button aria-current={page === 'integrations' ? 'page' : undefined}
          onClick={() => setPage('integrations')}><span aria-hidden="true">03</span> APIs &amp; MCP</button>
        <button aria-current={page === 'chat' ? 'page' : undefined}
          onClick={() => setPage('chat')}><span aria-hidden="true">04</span> Investigation chat</button>
        <button aria-current={page === 'imports' ? 'page' : undefined}
          onClick={() => setPage('imports')}><span aria-hidden="true">05</span> Imports</button>
      </nav>
      <div className="sidebar-status"><span className="status-dot" /> Local sandbox
        <p>Synthetic records.<br />No live bank connection.<br />No money movement.</p></div>
      <a className="guide-link" href="http://127.0.0.1:4186/demo.html">Demo &amp; pilot guide</a>
    </aside>
    <div className="main-shell">
      <div className="demo-banner"><strong>DEMONSTRATION</strong>
        <span>Synthetic data, simulated integrations. Not banking software approved for production.</span></div>
      <header className="topbar"><span>PesaLens / {page === 'dashboard' ? 'Dashboard' : page === 'workspace' ? 'Investigations' : page === 'contracts' ? 'Message contracts' : page === 'chat' ? 'Investigation chat' : page === 'imports' ? 'Imports' : 'APIs & MCP'}</span>
        <span className="environment-tag">LOCAL DEMO / v0.3</span></header>
      <main id="main">
        <div className="page-heading"><div><p className="eyebrow">CLARITY FOR EVERY PAYMENT</p>
          <h1>{page === 'dashboard' ? 'The operation, at a glance.' : page === 'workspace' ? 'Find the payment. Follow the evidence.' : page === 'contracts' ? 'The messages behind the story.' : page === 'chat' ? 'Ask naturally. Investigate carefully.' : page === 'imports' ? 'Bring the records. Check every row.' : 'Ready for governed integrations.'}</h1>
          <p className="muted">An investigation workspace for bank operations. Evidence first, explanations second.</p>
        </div></div>
        {error && <div className="error" role="alert">{error}
          <button disabled={busy} onClick={() => void act(async () => 'Workspace refreshed.')}>Retry refresh</button>
        </div>}
        {notice && <p className="success-message" role="status">{notice}</p>}
        <div hidden={page !== 'chat'}><Chat key={chatGeneration} onStatus={setModelReady} onCase={receipt => {
          setSelected(receipt); setFilter('all'); setQuery(''); setPage('workspace');
        }} /></div>
        {page === 'chat' ? null : page === 'dashboard' ? <Dashboard onCase={receipt => {
          setSelected(receipt); setFilter('all'); setQuery(''); setDraft(''); setPage('workspace');
        }} /> : page === 'imports' ? <Imports onCommitted={async () => {
          await refresh(); setRevision(value => value + 1);
        }} onInvestigate={() => setPage('workspace')} /> : page === 'integrations' ? <IntegrationReadiness /> : page === 'contracts' ? <ContractLibrary /> : <>
          <details className="presenter card">
            <summary><span>Presenter controls</span><span className="muted">Guided scenario / simulation only</span></summary>
            <p>Start with the KES 5,000 payment, DEMO0000001. Inspect its evidence, then release the delayed
              bank record. Open DEMO0000003 afterwards to prepare an unresolved-case escalation.</p>
            <div className="button-row">
              <button className="button secondary" onClick={() => {
                setSelected('DEMO0000001'); setFilter('all'); setQuery(''); setDraft('');
              }}>Open delayed-payment scenario</button>
              <button className="button primary"
                disabled={busy || !metadata || metadata.bank_update_released}
                onClick={() => void act(async () => {
                  const result = await presenterAction('/api/demo/bank-update');
                  setDraft('');
                  return result.detail;
                })}>{metadata?.bank_update_released ? 'Simulated bank update received' : 'Simulate bank update'}</button>
              <button className="button danger" disabled={busy || !metadata} onClick={() => {
                if (window.confirm('Reset all fictional records, case history and drafts for this local demo?')) {
                  void act(async () => {
                    const result = await presenterAction('/api/demo/reset');
                    setChatGeneration(value => value + 1);
                    setSelected('DEMO0000001'); setQuery(''); setFilter('all'); setDraft('');
                    return result.detail;
                  });
                }
              }}>Reset demo</button>
            </div>
            <p className="small muted">This inserts fictional source evidence, never a credit into a real ledger.
              Repeated delivery of the same simulated entry does not create another posting.</p>
          </details>
          <section className="stats" aria-label="Case overview">
            {(['pending', 'matched', 'exception', 'ambiguous'] as const).map(state =>
              <button key={state} className={`stat stat-${state}`} aria-pressed={filter === state}
                onClick={() => setFilter(filter === state ? 'all' : state)}>
                <span>{labels[state]}</span><strong>{metadata ? metadata.counts[state] : '-'}</strong>
                <small>{state === 'pending' ? 'Awaiting more evidence' : state === 'matched'
                  ? 'Exact rule-based matches' : state === 'exception' ? 'Conflicting evidence' : 'Multiple candidates'}</small>
              </button>)}
          </section>
          {metadata && <p className="snapshot">Scenario snapshot: {time(metadata.as_of)}.
            {' '}{metadata.source_notice}</p>}
          <div className="workspace-grid">
            <section className="card queue" aria-labelledby="queue-title">
              <div className="queue-heading"><div><p className="eyebrow">PAYMENT QUEUE</p>
                <h2 id="queue-title">Investigate with confidence.</h2></div>
                <button className="text-button" disabled={busy || !metadata}
                  onClick={() => void downloadReport()}>Export exceptions</button></div>
              <label className="search-label" htmlFor="search">Search receipt or demo account</label>
              <input id="search" type="search" value={query} placeholder="Try DEMO0000001 or DEMO-003"
                onChange={event => setQuery(event.target.value)} />
              <div className="queue-meta"><span>{visible.length} of {cases.length} payments</span>
                {filter !== 'all' && <button className="text-button" onClick={() => setFilter('all')}>Clear status filter</button>}</div>
              {loading ? <p role="status">Loading fictional payment records...</p>
                : <div className="table-scroll" role="region" aria-label="Synthetic payment queue" tabIndex={0}>
                  <table><thead><tr><th>Receipt / account</th><th>Amount</th><th>Finding</th></tr></thead>
                    <tbody>{visible.map(item => <tr key={item.receipt} className={selected === item.receipt ? 'selected' : ''}>
                      <td><button className="receipt-button" aria-pressed={selected === item.receipt}
                        onClick={() => { setSelected(item.receipt); setDraft(''); }}>{item.receipt}</button>
                        <small>{item.account_reference}</small></td>
                      <td className="money">{amount(item.amount)}</td>
                      <td><Badge state={item.finding.state} /></td>
                    </tr>)}</tbody></table>
                  {visible.length === 0 && <p className="empty-state">No payments match this search and status filter.</p>}
                </div>}
              <div className="queue-note"><strong>What these findings mean</strong>
                <p>A provider confirmation, bank credit and settlement are different facts.
                  Missing evidence is not proof that money is missing. No fees or account mappings are assumed.</p></div>
            </section>
            {metadata && <CasePanel receipt={selected} revision={revision} actionBusy={busy}
              onDraft={receipt => void act(async () => {
                const result = await request<{ draft: string }>(`/api/cases/${receipt}/escalation`, 'POST');
                setDraft(result.draft);
                return 'Escalation draft prepared for review. Nothing was sent.';
              })} />}
          </div>
          {draft && <section className="card draft" aria-labelledby="draft-title">
            <p className="eyebrow">STAFF REVIEW / NOT SENT</p>
            <h2 id="draft-title">Escalation draft</h2><pre tabIndex={0}>{draft}</pre>
          </section>}
        </>}
        <footer>Built for a clearer investigation. Synthetic demonstration only.
          <span>Financial actions disabled / {modelReady ? 'Model configured, review AI answers' : 'AI not connected'}</span></footer>
      </main>
    </div>
  </div>;
}
