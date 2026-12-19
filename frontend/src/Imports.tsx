import { useEffect, useRef, useState } from 'react';
import { errorMessage } from './api';

type Source = 'c2b' | 'bank';
interface BatchSummary {
  id: string;
  run_id: string;
  source: Source;
  file_name: string;
  state: 'ready' | 'invalid' | 'committed';
  total_rows: number;
  created: number;
  duplicates: number;
  sha256: string;
}
interface Batch extends BatchSummary {
  rows: { number: number; reference: string; account: string; amount: string;
    status: 'new' | 'duplicate' | 'invalid'; errors: string[] }[];
}
interface Metadata { max_csv_bytes: number; max_rows: number; batches: BatchSummary[] }

async function responseJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const failure: { detail?: string | { message?: string } } = await response.json();
    const detail = typeof failure.detail === 'string' ? failure.detail : failure.detail?.message;
    throw new Error(detail ?? `Import request failed (${response.status}). No automatic retry was made.`);
  }
  return response.json();
}

export function Imports({ onCommitted, onInvestigate }: {
  onCommitted: () => Promise<void>; onInvestigate: () => void;
}) {
  const [metadata, setMetadata] = useState<Metadata | null>(null);
  const [source, setSource] = useState<Source>('c2b');
  const [file, setFile] = useState<File | null>(null);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const keys = useRef(new Map<string, string>());
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    fetch('/api/imports', { signal: controller.signal }).then(responseJson<Metadata>)
      .then(setMetadata).catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          console.error('PesaLens import history failed', cause);
          setError(errorMessage(cause));
        }
      });
    return () => controller.abort();
  }, [attempt]);

  async function post(path: string, body: object) {
    const signature = JSON.stringify([path, body]);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    return fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-PesaLens-Demo': 'synthetic-only', 'Idempotency-Key': key },
      body: JSON.stringify(body),
    }).then(responseJson<Batch>);
  }

  async function run(commit = false) {
    if (busy || !metadata) return;
    setBusy(true); setError('');
    let saved = false;
    try {
      let result: Batch;
      if (commit) {
        if (!batch || batch.state !== 'ready') return;
        result = await post(`/api/imports/${batch.id}/commit`, { run_id: batch.run_id });
      } else {
        if (!file) return;
        if (file.size > metadata.max_csv_bytes) throw new Error('CSV exceeds the 32 KiB limit.');
        const csv = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
        result = await post('/api/imports/preview', { source, file_name: file.name, csv_text: csv });
      }
      saved = true;
      setBatch(result);
      setMetadata(await fetch('/api/imports').then(responseJson<Metadata>));
      if (commit) await onCommitted();
    } catch (cause) {
      console.error('PesaLens CSV import failed', cause);
      setError(`${saved ? 'Batch saved, but the workspace refresh failed. Reload to check the saved result. ' : ''}${errorMessage(cause)}`);
    } finally { setBusy(false); }
  }

  async function openBatch(id: string) {
    setBusy(true); setError('');
    try {
      setBatch(await fetch(`/api/imports/${id}`).then(responseJson<Batch>));
    } catch (cause) {
      console.error('PesaLens import batch load failed', cause);
      setError(errorMessage(cause));
    } finally { setBusy(false); }
  }

  return <section className="card imports-panel" aria-labelledby="imports-title">
    <p className="eyebrow">SYNTHETIC CSV / PREVIEW BEFORE COMMIT</p>
    <h2 id="imports-title">Validate the file. Import the whole batch.</h2>
    <p className="notice">Synthetic data only. These templates are our demo contracts, not universal
      Safaricom or bank statement formats. No money moves and no live source is contacted.</p>
    <p>UTF-8 CSV, up to 100 data rows and 32 KiB. Headers must match the selected template.
      Preview stores a batch record but does not ingest evidence. Invalid rows block the entire batch.
      Identical source replays are skipped; conflicting payloads are rejected.</p>
    {error && <div className="error" role="alert">{error}{' '}
      <button className="text-button" disabled={busy} onClick={() => setAttempt(value => value + 1)}>Refresh import history</button>
    </div>}
    {!metadata && !error && <p role="status">Loading import configuration...</p>}
    <div className="link-row">
      <a href="/api/imports/templates/c2b.csv" download>Download M-PESA demo CSV</a>
      <a href="/api/imports/templates/bank.csv" download>Download bank demo CSV</a>
    </div>
    <form onSubmit={event => { event.preventDefault(); void run(); }}>
      <label className="search-label" htmlFor="import-source">Import source</label>
      <select id="import-source" value={source} disabled={busy} onChange={event => {
        setSource(event.target.value === 'bank' ? 'bank' : 'c2b'); setBatch(null); setError('');
      }}><option value="c2b">M-PESA C2B confirmations / demo</option>
        <option value="bank">Bank postings / fictional adapter</option></select>
      <label className="search-label" htmlFor="import-file">Choose synthetic CSV</label>
      <input id="import-file" type="file" accept=".csv,text/csv" disabled={busy}
        onChange={event => { setFile(event.target.files?.[0] ?? null); setBatch(null); setError(''); }} />
      <button className="button secondary" type="submit" disabled={busy || !metadata || !file}>Preview CSV</button>
    </form>
    {busy && <p role="status">Processing the synthetic batch...</p>}
    {batch && <section className="import-result" aria-label="Import batch preview">
      <h3>{batch.state === 'committed' ? 'Batch committed' : batch.state === 'ready' ? 'Batch ready for import' : 'Batch has invalid rows'}</h3>
      <p><strong>{batch.file_name}</strong> / {batch.source === 'c2b' ? 'M-PESA demo' : 'Bank demo'}</p>
      <p>{batch.total_rows} rows / {batch.duplicates} identical duplicates
        {batch.state === 'committed' ? ` / ${batch.created} new source records imported` : ' / no source records imported yet'}.</p>
      {batch.state === 'invalid' && <p className="notice">Nothing was ingested. Correct the listed errors and preview a new file.</p>}
      <p className="hash">Batch {batch.id}<br />SHA-256 of uploaded UTF-8 CSV: {batch.sha256}</p>
      <div className="table-scroll" role="region" aria-label="CSV validation results" tabIndex={0}>
        <table><thead><tr><th>CSV record</th><th>Source ID / account</th><th>Amount / KES</th><th>Validation</th></tr></thead>
          <tbody>{batch.rows.map(row => <tr key={row.number}>
            <td>{row.number}</td><td>{row.reference || 'Unavailable'}<small>{row.account}</small></td>
            <td>{row.amount}</td><td>{row.status === 'new' && batch.state === 'committed' ? 'Imported' : row.status}
              {!!row.errors.length && <ul>{row.errors.map((message, index) => <li key={index}>{message}</li>)}</ul>}</td>
          </tr>)}</tbody></table>
      </div>
      <p className="muted small">Commit rechecks current evidence and authorization. A match does not establish settlement.
        Reset demo deletes import batches and imported synthetic records.</p>
      <button className="button primary" disabled={busy || batch.state !== 'ready'} onClick={() => void run(true)}>
        Commit entire batch
      </button>{' '}
      {batch.state === 'committed' && <button className="button secondary" onClick={onInvestigate}>Open investigations</button>}
    </section>}
    {!!metadata?.batches.length && <section className="import-history" aria-label="Import history">
      <h3>Recent batches</h3><p className="muted small">Latest 20 batches from the current demo run. Reopen a batch after refreshing.</p>
      <ul>{metadata.batches.map(item => <li key={item.id}>
        <button className="text-button" disabled={busy} onClick={() => void openBatch(item.id)}>{item.file_name}</button>
        {' / '}{item.source} / {item.state} / {item.total_rows} rows
      </li>)}</ul>
    </section>}
  </section>;
}
