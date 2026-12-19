import { useEffect, useRef, useState } from 'react';
import { errorMessage } from './api';

type Status = 'open' | 'in_progress' | 'waiting' | 'resolved';
interface Workflow {
  receipt: string;
  run_id: string;
  status: Status;
  assignee: string | null;
  resolution_reason: string | null;
  version: number;
  updated_at: string;
  can_manage: boolean;
  demo_assignees: string[];
  notes: { id: number; actor: string; note: string; at: string }[];
  history: { id: number; description: string; at: string }[];
}
const labels: Record<Status, string> = {
  open: 'Open', in_progress: 'In progress', waiting: 'Waiting for evidence', resolved: 'Resolved',
};

async function readResponse(response: Response): Promise<Workflow> {
  if (!response.ok) {
    const failure: { detail?: string | { message?: string } } = await response.json();
    const detail = typeof failure.detail === 'string' ? failure.detail : failure.detail?.message;
    throw new Error(detail ?? `Case management failed (${response.status}). Reload to check the saved state.`);
  }
  return response.json();
}

export function CaseWorkflow({ receipt, onChanged }: { receipt: string; onChanged: () => void }) {
  const [data, setData] = useState<Workflow | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<Status>('open');
  const [assignee, setAssignee] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const pending = useRef<{ signature: string; key: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setData(null); setError('');
    fetch(`/api/case-management/${encodeURIComponent(receipt)}`, { signal: controller.signal })
      .then(readResponse).then(value => {
        setData(value); setStatus(value.status); setAssignee(value.assignee ?? '');
        setReason(value.resolution_reason ?? '');
      }).catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          console.error('PesaLens case workflow load failed', cause);
          setError(errorMessage(cause));
        }
      });
    return () => controller.abort();
  }, [receipt, attempt]);

  async function save(kind: 'workflow' | 'note') {
    if (!data || saving || !data.can_manage) return;
    const path = `/api/case-management/${encodeURIComponent(receipt)}${kind === 'note' ? '/notes' : ''}`;
    const body = kind === 'note' ? { run_id: data.run_id, note: note.trim() } : {
      run_id: data.run_id, expected_version: data.version, status, assignee: assignee || null, reason: reason.trim(),
    };
    const signature = JSON.stringify([path, body]);
    if (pending.current?.signature !== signature) pending.current = { signature, key: crypto.randomUUID() };
    setSaving(true); setError('');
    try {
      const response = await fetch(path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json', 'X-PesaLens-Demo': 'synthetic-only',
          'Idempotency-Key': pending.current.key,
        },
        body: JSON.stringify(body),
      });
      await readResponse(response);
      pending.current = null;
      onChanged();
    } catch (cause) {
      console.error('PesaLens case workflow update failed', cause);
      setError(errorMessage(cause));
    } finally { setSaving(false); }
  }

  return <section className="case-workflow" aria-label="Case management">
    <h3>Case management</h3>
    <p className="muted small">Demo staff labels are assignments, not authenticated staff identities.
      Changes are attributed to the case-manager service profile. Resolving an investigation
      does not change its accounting finding, move money or establish settlement.</p>
    {error && <div className="error" role="alert">{error}{' '}
      <button className="text-button" disabled={saving} onClick={() => {
        pending.current = null; setAttempt(value => value + 1);
      }}>Reload case management</button></div>}
    {!data && !error && <p role="status">Loading case management...</p>}
    {data && <>
      <p><strong>Investigation status: {labels[data.status]}</strong><br />
        <span className="small">Assigned: {data.assignee ?? 'Unassigned'} / revision {data.version}</span></p>
      {data.resolution_reason && <p className="workflow-note"><strong>Resolution reason:</strong> {data.resolution_reason}</p>}
      {!data.can_manage && <p className="notice">This profile can read, but cannot change case management.</p>}
      <form onSubmit={event => { event.preventDefault(); void save('workflow'); }}>
        <fieldset disabled={saving || !data.can_manage}>
          <label htmlFor="workflow-assignee">Demo staff assignment</label>
          <select id="workflow-assignee" value={assignee} onChange={event => setAssignee(event.target.value)}>
            <option value="">Unassigned</option>
            {data.demo_assignees.map(item => <option key={item} value={item}>{item}</option>)}
          </select>
          <label htmlFor="workflow-status">Investigation progress</label>
          <select id="workflow-status" value={status} onChange={event => setStatus(event.target.value as Status)}>
            {(Object.keys(labels) as Status[]).filter(value =>
              data.status !== 'resolved' || value === 'open' || value === 'resolved',
            ).map(value => <option key={value} value={value}>{labels[value]}{data.status === 'resolved' && value === 'open' ? ' / reopen' : ''}</option>)}
          </select>
          <label htmlFor="workflow-reason">Resolution / change reason{status === 'resolved' ? ' (required)' : ''}</label>
          <textarea id="workflow-reason" maxLength={2000} rows={3} value={reason}
            required={status === 'resolved'} onChange={event => setReason(event.target.value)} />
          <button className="button secondary" type="submit"
            disabled={(status === data.status && (assignee || null) === data.assignee) || (status === 'resolved' && !reason.trim())}>
            Save case progress
          </button>
        </fieldset>
      </form>
      <form onSubmit={event => { event.preventDefault(); void save('note'); }}>
        <fieldset disabled={saving || !data.can_manage}>
          <label htmlFor="workflow-note">Add investigation note</label>
          <textarea id="workflow-note" value={note} maxLength={2000} rows={3} required
            onChange={event => setNote(event.target.value)} />
          <button className="button secondary" type="submit" disabled={!note.trim()}>Add note</button>
        </fieldset>
      </form>
      {saving && <p role="status">Saving operational case record...</p>}
      <h4>Investigation notes ({data.notes.length})</h4>
      {!data.notes.length && <p className="muted small">No operational notes yet.</p>}
      <ol className="workflow-notes">{data.notes.map(item => <li key={item.id}>
        <strong>{item.actor}</strong><p className="workflow-note">{item.note}</p>
        <small>{new Date(item.at).toLocaleString('en-GB')}</small>
      </li>)}</ol>
      <details><summary>Workflow activity ({data.history.length})</summary>
        <ol className="workflow-notes">{data.history.map(item => <li key={item.id}>
          <p>{item.description}</p><small>{new Date(item.at).toLocaleString('en-GB')}</small>
        </li>)}</ol>
      </details>
    </>}
  </section>;
}
