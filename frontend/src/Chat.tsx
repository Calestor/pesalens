import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import { errorMessage } from './api';

interface ChatStatus {
  state: 'disabled' | 'ready' | 'error';
  detail: string;
  provider?: string;
  model?: string | null;
}

interface Answer {
  conversation_id: string;
  request_id: string;
  reply: string;
  provider: string;
  model: string;
  model_calls: number;
  tools: { name: string; ok: boolean }[];
  findings: { receipt: string; title: string; explanation: string; rule_version: string }[];
  citations: { receipt: string; id: number; source: string; sha256: string; received_at: string }[];
  usage: { prompt_tokens: number; completion_tokens: number } | null;
}
interface Turn { question: string; answer?: Answer | null; error?: string | null }
interface Conversation { conversation_id: string; turns: Turn[] }

export function Chat({ onCase, onStatus }: {
  onCase: (receipt: string) => void;
  onStatus: (ready: boolean) => void;
}) {
  const [status, setStatus] = useState<ChatStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [conversation, setConversation] = useState<string>(() => crypto.randomUUID());
  const [question, setQuestion] = useState('');
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const turns = conversations.find(item => item.conversation_id === conversation)?.turns ?? [];
  function setTurns(update: (prior: Turn[]) => Turn[]) {
    setConversations(prior => {
      const current = prior.find(item => item.conversation_id === conversation);
      return [{ conversation_id: conversation, turns: update(current?.turns ?? []) },
        ...prior.filter(item => item.conversation_id !== conversation)];
    });
  }
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    const abort = new AbortController();
    setHistoryLoading(true); setHistoryError('');
    fetch('/api/chat/history', { signal: abort.signal }).then(async response => {
      if (!response.ok) throw new Error(`Saved conversations could not be loaded (${response.status}).`);
      return response.json() as Promise<{ conversations: Conversation[] }>;
    }).then(data => {
      setConversations(data.conversations);
      setConversation(data.conversations[0]?.conversation_id ?? crypto.randomUUID());
      setHistoryLoading(false);
    }).catch((error: unknown) => {
      if (!abort.signal.aborted) {
        console.error('PesaLens chat history failed', error);
        setHistoryError(errorMessage(error)); setHistoryLoading(false);
      }
    });
    return () => abort.abort();
  }, [historyAttempt]);
  useEffect(() => {
    const abort = new AbortController();
    setStatusError('');
    fetch('/api/chat/status', { signal: abort.signal }).then(async response => {
      if (!response.ok) throw new Error(`Chat readiness failed (${response.status}).`);
      return response.json() as Promise<ChatStatus>;
    }).then(data => { setStatus(data); onStatus(data.state === 'ready'); }).catch((error: unknown) => {
      if (!abort.signal.aborted) setStatusError(errorMessage(error));
    });
    return () => abort.abort();
  }, [attempt, onStatus]);

  async function send() {
    const message = question.trim();
    if (!message || busy || historyLoading || historyError || status?.state !== 'ready') return;
    setBusy(true); setQuestion('');
    setTurns(prior => [...prior, { question: message }]);
    const abort = new AbortController();
    controller.current = abort;
    try {
      const response = await fetch('/api/chat/messages', {
        method: 'POST', signal: abort.signal,
        headers: { 'Content-Type': 'application/json', 'X-PesaLens-Demo': 'synthetic-only' },
        body: JSON.stringify({ message, conversation_id: conversation, request_id: crypto.randomUUID() }),
      });
      if (!response.ok) {
        const failure: { detail?: string | { message?: string } } = await response.json();
        const detail = typeof failure.detail === 'string' ? failure.detail : failure.detail?.message;
        throw new Error(detail ?? `Chat request failed (${response.status}). No answer was generated.`);
      }
      const answer: Answer = await response.json();
      setTurns(prior => [...prior.slice(0, -1), { question: message, answer }]);
      setStatus(current => current ? {
        ...current,
        detail: 'The configured model answered this synthetic question successfully. Availability and free-tier quota can change.',
      } : current);
    } catch (error) {
      if (!abort.signal.aborted) {
        console.error('PesaLens chat request failed', error);
        setTurns(prior => [...prior.slice(0, -1), { question: message, error: errorMessage(error) }]);
      }
    } finally { setBusy(false); }
  }

  return <section className="card chat-panel" aria-labelledby="chat-title">
    <p className="eyebrow">INVESTIGATION CHAT / READ-ONLY TOOLS</p>
    <div className="chat-heading"><h2 id="chat-title">Ask a question. Check the evidence.</h2>
      <button className="button secondary" disabled={busy || historyLoading || !!historyError || !turns.length} onClick={() => {
        setConversation(crypto.randomUUID()); setQuestion('');
      }}>New conversation</button></div>
    <p className="muted small">Synthetic payments only. The model explains; deterministic rules establish
      findings. Chat cannot create drafts, reports, payments or ledger entries.</p>
    <p className="muted small">Saved conversations survive refreshes in this local demo.
      Reset demo permanently clears them. Restored answers are historical, not a fresh evidence check.</p>
    {historyError && <div role="alert" className="error">{historyError}{' '}
      <button className="text-button" onClick={() => setHistoryAttempt(value => value + 1)}>Retry loading conversations</button>
    </div>}
    {!!conversations.length && <div className="chat-history">
      <label className="search-label" htmlFor="chat-history">Saved conversations</label>
      <select id="chat-history" value={conversation} disabled={busy || historyLoading || !!historyError}
        onChange={event => { setConversation(event.target.value); setQuestion(''); }}>
        {!conversations.some(item => item.conversation_id === conversation)
          && <option value={conversation}>New conversation</option>}
        {conversations.map(item => <option key={item.conversation_id} value={item.conversation_id}>
          {item.turns[0]?.question.slice(0, 80)}
        </option>)}
      </select>
    </div>}
    {statusError && <p className="error" role="alert">{statusError}</p>}
    {!status && !statusError && <p role="status">Checking model configuration...</p>}
    {status && <div className={status.state === 'ready' ? 'ai-notice' : 'notice'}>
      <strong>{status.state === 'ready' ? `Model configured: ${status.provider} / ${status.model}` : 'AI model not connected'}</strong>
      <p>{status.detail}</p>
      <p className="small">No automatic retries, provider switching or paid fallback. Maximum four model calls
        and six read-only tool calls per question; ten attempts per demo run, including failed attempts.
        New conversation does not reset this limit. These are usage limits, not a currency spending cap.</p>
    </div>}
    <button className="text-button" disabled={busy} onClick={() => setAttempt(value => value + 1)}>Refresh model status</button>
    <div className="chat-transcript" role="log" aria-label="Investigation conversation" aria-live="polite" aria-busy={busy}>
      {historyLoading && <p role="status">Loading saved conversations...</p>}
      {!historyLoading && !historyError && !turns.length && <div className="chat-empty"><h3>Start with a synthetic payment</h3>
        <p>For example: Why has payment DEMO0000001 not matched?</p>
        <p>With a model connected, follow up with questions about the evidence. Without one,
          use Investigations to search and inspect the same records directly.</p></div>}
      {turns.map((turn, index) => <article className="chat-turn" key={index}>
        <h3>You</h3><p className="chat-text">{turn.question}</p>
        {turn.error && <p className="error" role="alert">{turn.error}</p>}
        {turn.answer && <>
          <h3>PesaLens / AI explanation</h3>
          <div className="chat-answer">
            <Markdown skipHtml unwrapDisallowed allowedElements={[
              'p', 'strong', 'em', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code',
              'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'br',
            ]}>{turn.answer.reply}</Markdown>
          </div>
          <p className="muted small">Review AI explanations against the source evidence. They are not accounting decisions.</p>
          {!turn.answer.citations.length && <p className="notice small">No case evidence was retrieved for this answer.
            Treat it as clarification or general guidance, not a verified payment finding.</p>}
          {turn.answer.findings.map(finding => <div className="finding" key={finding.receipt}>
            <h4>Deterministic finding / {finding.receipt}: {finding.title}</h4>
            <p>{finding.explanation}</p><small>Rules: {finding.rule_version}</small>
          </div>)}
          {!!turn.answer.citations.length && <details open><summary>Evidence retrieved by tools ({turn.answer.citations.length})</summary>
            <ul className="chat-citations">{turn.answer.citations.map(item => <li key={`${item.receipt}:${item.id}`}>
              <button className="text-button" onClick={() => onCase(item.receipt)}>{item.receipt} / evidence #{item.id}</button>
              <span>{item.source}</span><small>Retrieved source ingestion time: {item.received_at}</small>
              <code>SHA-256: {item.sha256}</code>
            </li>)}</ul>
          </details>}
          <details><summary>Tool and usage details</summary>
            <p className="small">{turn.answer.provider} / {turn.answer.model} / {turn.answer.model_calls} model calls.
              {' '}{turn.answer.usage ? `${turn.answer.usage.prompt_tokens} input and ${turn.answer.usage.completion_tokens} output tokens reported by provider.` : 'Provider token usage not fully reported.'}</p>
            <ul>{turn.answer.tools.map((tool, i) => <li key={i}><code>{tool.name}</code> / {tool.ok ? 'completed' : 'failed'}</li>)}</ul>
          </details>
        </>}
      </article>)}
    </div>
    {busy && <p role="status">Investigating with the configured model and read-only tools...</p>}
    <form onSubmit={event => { event.preventDefault(); void send(); }}>
      <label className="search-label" htmlFor="chat-question">Your investigation question</label>
      <textarea id="chat-question" value={question} maxLength={2000} rows={3}
        disabled={busy || historyLoading || !!historyError || status?.state !== 'ready'}
        placeholder="Why has payment DEMO0000001 not matched?"
        onChange={event => setQuestion(event.target.value)} />
      <div className="chat-compose-footer"><span className="muted small">{question.length}/2000 characters</span>
        <button className="button primary" disabled={busy || historyLoading || !!historyError || status?.state !== 'ready' || !question.trim()} type="submit">Send question</button></div>
    </form>
    <details className="chat-setup"><summary>Provider-independent model setup</summary>
      <p>Server configuration only, never paste keys into chat. Supports OpenAI-compatible chat-completion
        endpoints for OpenAI, DeepSeek, Gemini, Groq and tool-capable locally hosted models.
        Other protocols need their own adapter. Compatibility must be tested per model.</p>
      <p>Copy <code>backend/model-config.example.json</code> to <code>data/model-config.json</code>,
        restrict it to mode <code>0600</code>, choose the provider/model, and set its API key in
        the server environment or reference an owner-only file with <code>api_key_file</code>.
        For a billing-disabled Gemini demo, run <code>./setup-gemini.command</code> in Terminal
        for private key entry; it refuses to overwrite existing settings.
        Known providers use their documented endpoint when
        <code> base_url</code> is omitted. Restart the backend after changes.</p>
      <p>Leave <code>enabled</code> false until usage and data handling are approved.
        External endpoints additionally require <code>external_data_approved</code>.
        No account, key, free allowance or paid fallback is provisioned automatically.</p>
      <p>Potential free demo options: <a href="https://ai.google.dev/gemini-api/docs/pricing" target="_blank" rel="noreferrer">Gemini API free tier</a>
        {' '}and <a href="https://console.groq.com/docs/rate-limits" target="_blank" rel="noreferrer">Groq free-plan limits</a>.
        Availability and quotas depend on the account/model. Google lists free-tier content as used
        to improve products: synthetic data only. Verify billing remains disabled before connecting.</p>
    </details>
  </section>;
}
