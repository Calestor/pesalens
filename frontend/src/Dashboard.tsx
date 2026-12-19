import { useEffect, useState } from 'react';
import { errorMessage, request } from './api';
import type { CaseState } from './types';

type Progress = 'open' | 'in_progress' | 'waiting' | 'resolved';
interface DashboardData {
  reference_at: string;
  total: number;
  findings: Record<CaseState, number>;
  progress: Record<Progress, number>;
  unresolved_count: number;
  ageing: Record<'under_1h' | '1h_to_24h' | '1d_to_7d' | '7d_plus', number>;
  after_reference_count: number;
  unresolved: {
    receipt: string;
    account_reference: string;
    finding: CaseState;
    status: Progress;
    assignee: string | null;
    occurred_at: string;
    age_seconds: number | null;
  }[];
  source_notice: string;
}

const findings: Record<CaseState, string> = {
  matched: 'Matched', pending: 'Evidence pending', exception: 'Needs review', ambiguous: 'Ambiguous',
};
const progress: Record<Progress, string> = {
  open: 'Open', in_progress: 'In progress', waiting: 'Waiting for evidence', resolved: 'Resolved',
};
const bands = {
  under_1h: 'Under 1 hour', '1h_to_24h': '1 to under 24 hours',
  '1d_to_7d': '1 to under 7 days', '7d_plus': '7 days or more',
};

function age(seconds: number | null) {
  if (seconds === null) return 'After reference time';
  if (seconds < 60) return 'Under 1 minute';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ${Math.floor(seconds % 3600 / 60)}m`;
  return `${Math.floor(seconds / 86400)}d ${Math.floor(seconds % 86400 / 3600)}h`;
}

export function Dashboard({ onCase }: { onCase: (receipt: string) => void }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request<DashboardData>('/api/dashboard', 'GET', controller.signal)
      .then(setData).catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          console.error('PesaLens dashboard load failed', cause);
          setError(errorMessage(cause));
        }
      });
    return () => controller.abort();
  }, [attempt]);

  function refresh() {
    setData(null); setError(''); setAttempt(value => value + 1);
  }

  return <section className="dashboard" aria-labelledby="dashboard-title">
    <div className="chat-heading">
      <div><p className="eyebrow">OPERATIONS DASHBOARD</p>
        <h2 id="dashboard-title">See the queue. Prioritize the investigation.</h2></div>
      <button className="button secondary" onClick={refresh} disabled={!data && !error}>Refresh dashboard</button>
    </div>
    {error && <div className="error" role="alert">{error} Dashboard unavailable; totals are not shown.</div>}
    {!data && !error && <p role="status">Loading operations snapshot...</p>}
    {data && <>
      <div className="notice">
        <strong>Demo reference time: {new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Africa/Nairobi', dateStyle: 'medium', timeStyle: 'short',
        }).format(new Date(data.reference_at))} EAT</strong>
        <p>{data.source_notice}</p>
      </div>
      <section className="stats dashboard-summary" aria-label="Operations totals">
        <article className="stat"><span>Stored payments</span><strong>{data.total}</strong><small>Current dataset, not a live feed</small></article>
        <article className="stat stat-exception"><span>Unreconciled payments</span>
          <strong>{data.total - data.findings.matched}</strong><small>Any finding other than matched</small></article>
        <article className="stat stat-pending"><span>Unresolved investigations</span>
          <strong>{data.unresolved_count}</strong><small>Any case not operationally resolved</small></article>
        <article className="stat stat-matched"><span>Resolved investigations</span>
          <strong>{data.progress.resolved}</strong><small>Not accounting or settlement approval</small></article>
      </section>
      <div className="integration-grid">
        <section className="card dashboard-card" aria-label="Reconciliation findings">
          <h3>Reconciliation findings</h3>
          <dl className="dashboard-counts">{(Object.keys(findings) as CaseState[]).map(state =>
            <div key={state}><dt>{findings[state]}</dt><dd>{data.findings[state]}</dd></div>)}</dl>
        </section>
        <section className="card dashboard-card" aria-label="Investigation progress">
          <h3>Investigation progress</h3>
          <dl className="dashboard-counts">{(Object.keys(progress) as Progress[]).map(status =>
            <div key={status}><dt>{progress[status]}</dt><dd>{data.progress[status]}</dd></div>)}</dl>
        </section>
        <section className="card dashboard-card" aria-label="Unresolved investigation ageing">
          <h3>Unresolved investigation ageing</h3>
          <dl className="dashboard-counts">{(Object.keys(bands) as (keyof typeof bands)[]).map(band =>
            <div key={band}><dt>{bands[band]}</dt><dd>{data.ageing[band]}</dd></div>)}</dl>
          <p className="small">After reference time: <strong>{data.after_reference_count}</strong>.
            These records are listed separately, not assigned a zero age.</p>
        </section>
      </div>
      <section className="card dashboard-card" aria-label="Unresolved investigations">
        <h3>Unresolved investigations ({data.unresolved_count})</h3>
        <p className="small muted">Oldest provider confirmations first; records after the reference time come last.
          Matched payments can still have open investigations. Resolved cases are excluded here,
          but their accounting findings remain in the totals above.</p>
        {data.unresolved.length ? <div className="table-scroll" role="region" aria-label="Unresolved investigation queue" tabIndex={0}>
          <table><thead><tr><th>Receipt / account</th><th>Finding</th><th>Progress / assignment</th><th>Age at demo reference</th></tr></thead>
            <tbody>{data.unresolved.map(item => <tr key={item.receipt}>
              <td><button className="receipt-button" onClick={() => onCase(item.receipt)}>{item.receipt}</button>
                <small>{item.account_reference}</small></td>
              <td><span className={`badge ${item.finding}`}>{findings[item.finding]}</span></td>
              <td>{progress[item.status]}<small>{item.assignee ?? 'Unassigned'}</small></td>
              <td>{age(item.age_seconds)}</td>
            </tr>)}</tbody></table>
        </div> : <p className="empty-state">No unresolved investigations in the current dataset.</p>}
      </section>
    </>}
  </section>;
}
