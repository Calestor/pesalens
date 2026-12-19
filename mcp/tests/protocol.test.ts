import assert from 'node:assert/strict';
import { ChildProcess, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import * as z from 'zod/v4';
import { ChatError, connection, OpenAIChatAdapter } from '../src/model.js';
import type { ModelConfig } from '../src/model.js';
import { investigate } from '../src/chat.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
let temp = '';
let origin = '';
let clientsFile = '';
let backend: ChildProcess | undefined;
let token = '';

function environment(extra: Record<string, string>) {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined) env[name] = value;
  }
  return { ...env, ...extra };
}

async function unusedPort(): Promise<number> {
  const listener = createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const address = listener.address();
  if (!address || typeof address === 'string') throw new Error('Unable to allocate test port.');
  const closed = once(listener, 'close');
  listener.close();
  await closed;
  return address.port;
}

before(async () => {
  temp = await mkdtemp(join(tmpdir(), 'pesalens-mcp-'));
  clientsFile = join(temp, 'clients.json');
  const port = await unusedPort();
  origin = `http://127.0.0.1:${port}`;
  const env = environment({
    PESALENS_CLIENTS_FILE: clientsFile, PESALENS_DB: join(temp, 'demo.sqlite3'),
    PESALENS_MODEL_CONFIG: join(temp, 'disabled-model.json'),
  });
  execFileSync(join(root, '.venv/bin/python'), ['-m', 'pesalens.access'], {
    cwd: join(root, 'backend'), env, stdio: 'ignore',
  });
  const config = z.object({
    clients: z.array(z.object({ client_id: z.string(), token: z.string() })),
  }).parse(JSON.parse(await readFile(clientsFile, 'utf8')));
  const assistant = config.clients.find(item => item.client_id === 'assistant');
  if (!assistant) throw new Error('Missing generated test client.');
  token = assistant.token;
  backend = spawn(join(root, '.venv/bin/python'), [
    '-m', 'uvicorn', 'pesalens.main:app', '--host', '127.0.0.1', '--port', String(port),
  ], { cwd: join(root, 'backend'), env, stdio: 'ignore' });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (backend.exitCode !== null) throw new Error('Isolated test backend exited before readiness.');
    try {
      const response = await fetch(origin + '/api/health');
      if (response.ok) return;
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Isolated test backend did not become ready.');
}, { timeout: 15000 });

after(async () => {
  if (backend && backend.exitCode === null) {
    const closed = once(backend, 'exit');
    backend.kill('SIGTERM');
    await closed;
  }
  if (temp) await rm(temp, { recursive: true, force: true });
}, { timeout: 10000 });

async function connect(profile = 'assistant', backendOrigin = origin) {
  const client = new Client({ name: 'pesalens-protocol-test', version: '0.2.0' });
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [join(root, 'mcp/dist/src/index.js')],
      env: environment({
        PESALENS_API_URL: backendOrigin, PESALENS_CLIENTS_FILE: clientsFile,
        PESALENS_MCP_CLIENT: profile,
      }),
      stderr: 'pipe',
    }));
    return client;
  } catch (error) {
    await client.close();
    throw error;
  }
}

test('real MCP handshake advertises the same twelve tools as the versioned API', async () => {
  const client = await connect();
  try {
    const list = await client.listTools();
    const response = await fetch(origin + '/v1/capabilities', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const capabilities = z.object({ mcp_tools: z.array(z.string()) }).parse(await response.json());
    assert.deepEqual(list.tools.map(tool => tool.name).sort(), capabilities.mcp_tools.sort());
    assert.equal(list.tools.length, 12);
    const search = list.tools.find(tool => tool.name === 'search_payments');
    assert.equal(search?.annotations?.readOnlyHint, true);
    const draft = list.tools.find(tool => tool.name === 'create_escalation_draft');
    assert.equal(draft?.annotations?.readOnlyHint, false);
    const resources = await client.listResources();
    assert.equal(resources.resources[0].uri, 'pesalens://capabilities');
    const result = await client.readResource({ uri: 'pesalens://capabilities' });
    assert.match(JSON.stringify(result), /synthetic-demo/);
    assert.match(JSON.stringify(result), /model_connected/);
  } finally { await client.close(); }
});

test('case-management MCP writes are scoped, versioned and idempotent without changing accounting', async () => {
  const manager = await connect('case-manager');
  const reader = await connect();
  const shape = z.object({
    run_id: z.string(), version: z.number(), status: z.string(),
    notes: z.array(z.object({ note: z.string(), actor: z.string() })),
  });
  try {
    const receipt = 'DEMO0000003';
    const before = await manager.callTool({ name: 'get_reconciliation_case', arguments: { receipt } });
    const current = shape.parse((await manager.callTool({
      name: 'get_case_workflow', arguments: { receipt },
    })).structuredContent);
    const args = {
      receipt, run_id: current.run_id, expected_version: current.version,
      status: 'resolved', assignee: 'DEMO-OPS-001', reason: 'Synthetic review complete; discrepancy remains recorded.',
      idempotency_key: 'mcp-case-update-001',
    };
    const denied = await reader.callTool({ name: 'update_case_workflow', arguments: args });
    assert.equal(denied.isError, true);
    const changed = await manager.callTool({ name: 'update_case_workflow', arguments: args });
    assert.equal(changed.isError, undefined);
    assert.equal(shape.parse(changed.structuredContent).status, 'resolved');
    assert.deepEqual((await manager.callTool({
      name: 'update_case_workflow', arguments: args,
    })).structuredContent, changed.structuredContent);
    const stale = await manager.callTool({
      name: 'update_case_workflow', arguments: { ...args, status: 'open', idempotency_key: 'mcp-case-stale-001' },
    });
    assert.equal(stale.isError, true);
    const noteArgs = { receipt, run_id: current.run_id, note: 'Synthetic human review note.', idempotency_key: 'mcp-note-001' };
    const note = await manager.callTool({ name: 'add_case_note', arguments: noteArgs });
    const replay = await manager.callTool({ name: 'add_case_note', arguments: noteArgs });
    assert.deepEqual(replay.structuredContent, note.structuredContent);
    assert.deepEqual(shape.parse(note.structuredContent).notes, [{ note: noteArgs.note, actor: 'case-manager' }]);
    const after = await manager.callTool({ name: 'get_reconciliation_case', arguments: { receipt } });
    const evidence = z.object({ finding: z.unknown(), evidence: z.unknown() });
    assert.deepEqual(evidence.parse(after.structuredContent), evidence.parse(before.structuredContent));
  } finally { await manager.close(); await reader.close(); }
});

test('MCP previews and atomically commits owned CSV batches while read profiles cannot ingest', async () => {
  const connector = await connect('connector');
  const reader = await connect();
  const response = await fetch(origin + '/api/imports/templates/c2b.csv');
  assert.equal(response.status, 200);
  const csv = await response.text();
  const args = { source: 'c2b', file_name: 'mcp-demo.csv', csv_text: csv, idempotency_key: 'mcp-import-preview' };
  try {
    assert.equal((await reader.callTool({ name: 'preview_import', arguments: args })).isError, true);
    const preview = await connector.callTool({ name: 'preview_import', arguments: args });
    const batch = z.object({ id: z.string(), run_id: z.string(), state: z.string() }).parse(preview.structuredContent);
    assert.equal(batch.state, 'ready');
    const read = await connector.callTool({ name: 'get_import_batch', arguments: { batch_id: batch.id } });
    assert.deepEqual(read.structuredContent, preview.structuredContent);
    const commitArgs = { batch_id: batch.id, run_id: batch.run_id, idempotency_key: 'mcp-import-commit' };
    const saved = await connector.callTool({ name: 'commit_import', arguments: commitArgs });
    assert.equal(z.object({ state: z.string(), created: z.number() }).parse(saved.structuredContent).created, 1);
    assert.deepEqual((await connector.callTool({ name: 'commit_import', arguments: commitArgs })).structuredContent, saved.structuredContent);
    assert.equal((await reader.callTool({ name: 'get_import_batch', arguments: { batch_id: batch.id } })).isError, true);
  } finally {
    await connector.close(); await reader.close();
    assert.equal((await fetch(origin + '/api/demo/reset', {
      method: 'POST', headers: { 'X-PesaLens-Demo': 'synthetic-only' },
    })).status, 200);
  }
});

async function withModel(
  respond: (body: Record<string, unknown>, index: number) =>
    { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>,
  use: (base: string, requests: Record<string, unknown>[]) => Promise<void>,
) {
  const requests: Record<string, unknown>[] = [];
  const server = createHttpServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk.toString();
    const body = JSON.parse(text) as Record<string, unknown>;
    requests.push(body);
    const result = await respond(body, requests.length);
    response.writeHead(result.status ?? 200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(result.body));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test model port.');
  try { await use(`http://127.0.0.1:${address.port}/v1`, requests); }
  finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

function completion(name?: string, args: Record<string, unknown> = {}) {
  return {
    choices: [{
      finish_reason: name ? 'tool_calls' : 'stop',
      message: name ? {
        content: null, reasoning_content: 'test-only provider continuation',
        tool_calls: [{
          id: 'tool-1', type: 'function', function: { name, arguments: JSON.stringify(args) },
          extra_content: { google: { thought_signature: 'test-only-signature' } },
        }],
      } : { content: 'DEMO0000001 has pending bank evidence, not proof of missing credit. See evidence #1.' },
    }],
    usage: { prompt_tokens: 100, completion_tokens: 30 },
  };
}

async function runChat(base: string, profile = 'assistant') {
  const path = join(temp, 'test-model.json');
  await writeFile(path, JSON.stringify({
    enabled: true, provider: 'local', base_url: base, model: 'isolated-test-model',
    usage_approved: true, external_data_approved: false, api_key_env: 'PESALENS_TEST_UNUSED_KEY',
  }), { mode: 0o600 });
  const child = spawn(process.execPath, [join(root, 'mcp/dist/src/chat.js')], {
    env: environment({
      PESALENS_API_URL: origin, PESALENS_CLIENTS_FILE: clientsFile,
      PESALENS_MCP_CLIENT: profile, PESALENS_MODEL_CONFIG: path,
    }), stdio: ['pipe', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk.toString(); });
  child.stderr.resume();
  child.stdin.end(JSON.stringify({ message: 'Investigate the demo payment.', history: [] }));
  await once(child, 'close');
  return z.object({
    ok: z.boolean(), result: z.record(z.string(), z.unknown()).optional(),
    error: z.object({ code: z.string(), message: z.string() }).optional(),
  }).parse(JSON.parse(output));
}

test('real chat adapter performs an MCP evidence loop and preserves provider tool metadata', async () => {
  await withModel((_body, index) => ({
    body: index === 1 ? completion('search_payments', { query: 'DEMO0000001' })
      : index === 2 ? completion('get_reconciliation_case', { receipt: 'DEMO0000001' })
      : completion(),
  }), async (base, requests) => {
    const answer = await runChat(base);
    assert.equal(answer.ok, true);
    const data = z.object({
      citations: z.array(z.object({ id: z.number(), receipt: z.string(), sha256: z.string() })),
      findings: z.array(z.object({ receipt: z.string(), title: z.string() })),
      model_calls: z.number(), usage: z.object({ prompt_tokens: z.number() }),
    }).parse(answer.result);
    assert.equal(data.model_calls, 3);
    assert.equal(data.usage.prompt_tokens, 300);
    assert.equal(data.citations[0].receipt, 'DEMO0000001');
    assert.equal(data.citations[0].sha256.length, 64);
    assert.match(data.findings[0].title, /pending/i);
    assert.equal(JSON.stringify(requests).includes(token), false);
    const tools = z.array(z.object({ function: z.object({ name: z.string() }) })).parse(requests[0].tools);
    assert.deepEqual(tools.map(tool => tool.function.name).sort(), [
      'get_bank_posting_evidence', 'get_reconciliation_case', 'search_payments',
    ]);
    assert.match(JSON.stringify(requests[1].messages), /test-only-signature/);
    assert.match(JSON.stringify(requests[1].messages), /test-only provider continuation/);
    assert.match(JSON.stringify(requests[2].messages), /sha256/);
  });
});

test('chat rejects model-requested writes and cannot bypass the fixed MCP account scope', async () => {
  await withModel(() => ({ body: completion('create_escalation_draft', {
    receipt: 'DEMO0000003', idempotency_key: 'must-not-write',
  }) }), async base => {
    const answer = await runChat(base);
    assert.equal(answer.ok, false);
    assert.equal(answer.error?.code, 'tool_denied');
  });
  await withModel(() => ({ body: completion('get_reconciliation_case', { receipt: 'DEMO0000003' }) }), async base => {
    const answer = await runChat(base, 'limited-reader');
    assert.equal(answer.ok, false);
    assert.equal(answer.error?.code, 'tool_failed');
  });
  await withModel(() => ({ body: completion('add_case_note', {
    receipt: 'DEMO0000003', run_id: randomUUID(), note: 'Must not write.', idempotency_key: 'chat-must-not-write',
  }) }), async base => {
    assert.equal((await runChat(base)).error?.code, 'tool_denied');
  });
  await withModel(() => ({ body: completion('commit_import', {
    batch_id: randomUUID(), run_id: randomUUID(), idempotency_key: 'chat-must-not-import',
  }) }), async base => {
    assert.equal((await runChat(base)).error?.code, 'tool_denied');
  });
});

test('chat re-fetches changed bank evidence instead of treating previous explanations as current', async () => {
  const changed = await fetch(origin + '/api/demo/bank-update', {
    method: 'POST', headers: { 'X-PesaLens-Demo': 'synthetic-only' },
  });
  assert.equal(changed.status, 200);
  try {
    await withModel((_body, index) => {
      const final = completion();
      final.choices[0].message.content = 'DEMO0000001 now has a matched bank posting, not proof of settlement. Evidence #1.';
      return { body: index === 1 ? completion('get_reconciliation_case', { receipt: 'DEMO0000001' }) : final };
    }, async (base, requests) => {
      const result = await runChat(base);
      assert.equal(result.ok, true);
      const data = z.object({ findings: z.array(z.object({ title: z.string() })) }).parse(result.result);
      assert.match(data.findings[0].title, /matched/i);
      assert.match(JSON.stringify(requests[1].messages), /Matched bank posting/);
    });
  } finally {
    const reset = await fetch(origin + '/api/demo/reset', {
      method: 'POST', headers: { 'X-PesaLens-Demo': 'synthetic-only' },
    });
    assert.equal(reset.status, 200);
  }
});

test('chat enforces model-call limits and surfaces provider quota and malformed responses without retry', async () => {
  await withModel(() => ({ body: completion('search_payments', { query: 'DEMO' }) }), async (base, requests) => {
    const answer = await runChat(base);
    assert.equal(answer.error?.code, 'model_call_limit');
    assert.equal(requests.length, 4);
  });
  for (const [status, body, expected] of [
    [429, { error: { message: 'private upstream detail' } }, 'provider_rate_limit'],
    [200, { choices: [] }, 'provider_protocol'],
    [200, { choices: [{ finish_reason: 'length', message: { content: 'partial' } }] }, 'incomplete_answer'],
  ] as const) {
    await withModel(() => ({ status, body }), async (base, requests) => {
      const answer = await runChat(base);
      assert.equal(answer.error?.code, expected);
      assert.equal(requests.length, 1);
      assert.equal(JSON.stringify(answer).includes('private upstream detail'), false);
    });
  }
});

test('model adapters require explicit usage and outbound-data approval with no endpoint substitution', () => {
  const config: ModelConfig = {
    enabled: true, provider: 'deepseek', model: 'test-model', api_key_env: 'PESALENS_TEST_UNUSED_KEY',
    usage_approved: false, external_data_approved: false,
  };
  assert.throws(() => connection(config), /usage needs explicit approval/);
  assert.throws(() => connection({ ...config, usage_approved: true }), /outside this machine/);
  assert.throws(() => connection({
    ...config, usage_approved: true, external_data_approved: true, base_url: 'https://other.invalid',
  }), /documented provider endpoint/);
  assert.throws(() => connection({
    ...config, provider: 'local', usage_approved: true, base_url: 'http://example.invalid/v1',
  }), /documented provider endpoint/);
});

test('authenticated chat HTTP API runs the real adapter and MCP chain with server-owned follow-up history', async () => {
  await withModel((_body, index) => ({
    body: index % 2 ? completion('get_reconciliation_case', { receipt: 'DEMO0000001' }) : completion(),
  }), async (base, requests) => {
    const configFile = join(temp, 'fullstack-model.json');
    await writeFile(configFile, JSON.stringify({
      enabled: true, provider: 'local', base_url: base, model: 'local-provider-fixture',
      usage_approved: true, api_key_env: 'PESALENS_TEST_UNUSED_KEY',
    }), { mode: 0o600 });
    const port = await unusedPort();
    const api = `http://127.0.0.1:${port}`;
    const process = spawn(join(root, '.venv/bin/python'), [
      '-m', 'uvicorn', 'pesalens.main:app', '--host', '127.0.0.1', '--port', String(port),
    ], {
      cwd: join(root, 'backend'), stdio: 'ignore',
      env: environment({
        PESALENS_CLIENTS_FILE: clientsFile, PESALENS_DB: join(temp, 'fullstack.sqlite3'),
        PESALENS_MODEL_CONFIG: configFile, PESALENS_API_URL: api,
      }),
    });
    try {
      let ready = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        if (process.exitCode !== null) throw new Error('Chat API test backend exited.');
        try { ready = (await fetch(api + '/api/health')).ok; }
        catch (error) { if (!(error instanceof TypeError)) throw error; }
        if (ready) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.equal(ready, true);
      const body = { conversation_id: randomUUID(), request_id: randomUUID(), message: 'Investigate DEMO0000001.' };
      const send = async (value: typeof body) => {
        const response = await fetch(api + '/v1/chat/messages', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(value),
        });
        assert.equal(response.status, 200);
        return response.json();
      };
      const first: unknown = await send(body);
      assert.equal(z.object({ citations: z.array(z.unknown()) }).parse(first).citations.length, 1);
      assert.deepEqual(await send(body), first);
      assert.equal(requests.length, 2);
      await send({ ...body, request_id: randomUUID(), message: 'Check the evidence again.' });
      assert.equal(requests.length, 4);
      const history = z.array(z.object({ role: z.string(), content: z.string().nullable() })).parse(requests[2].messages);
      assert.deepEqual(history.map(message => message.role), ['system', 'user', 'assistant', 'user']);
      assert.equal(history[1].content, body.message);
    } finally {
      if (process.exitCode === null) {
        const exit = once(process, 'exit');
        process.kill('SIGTERM');
        await exit;
      }
    }
  });
});
test('generated host configuration starts a working bridge without embedding a token', async () => {
  const output = execFileSync(process.execPath, [join(root, 'mcp/dist/src/config.js')], {
    env: environment({ PESALENS_API_URL: origin, PESALENS_CLIENTS_FILE: clientsFile }),
    encoding: 'utf8',
  });
  assert.equal(output.includes(token), false);
  const config = z.object({
    mcpServers: z.object({
      pesalens: z.object({
        command: z.string(), args: z.array(z.string()), env: z.record(z.string(), z.string()),
      }),
    }),
  }).parse(JSON.parse(output)).mcpServers.pesalens;
  const client = new Client({ name: 'pesalens-host-config-test', version: '0.2.0' });
  try {
    await client.connect(new StdioClientTransport({
      ...config, env: environment(config.env), stderr: 'pipe',
    }));
    const result = await client.callTool({ name: 'search_payments', arguments: { query: 'DEMO' } });
    assert.equal(z.object({ total: z.number() }).parse(result.structuredContent).total, 5);
  } finally { await client.close(); }
});

test('MCP search, case and bank evidence tools return actual stored evidence', async () => {
  const client = await connect();
  try {
    const search = await client.callTool({ name: 'search_payments', arguments: { query: 'DEMO' } });
    assert.notEqual(search.isError, true);
    const data = z.object({ total: z.number(), items: z.array(z.object({ receipt: z.string() })) })
      .parse(search.structuredContent);
    assert.equal(data.total, 5);
    const result = await client.callTool({
      name: 'get_reconciliation_case', arguments: { receipt: 'DEMO0000001' },
    });
    const detail = z.object({
      finding: z.object({ state: z.string() }),
      evidence: z.array(z.object({ payload: z.object({ TransID: z.string() }) })),
    }).parse(result.structuredContent);
    assert.equal(detail.finding.state, 'pending');
    assert.equal(detail.evidence[0].payload.TransID, 'DEMO0000001');
    const bank = await client.callTool({
      name: 'get_bank_posting_evidence', arguments: { receipt: 'DEMO0000001' },
    });
    assert.deepEqual(z.object({ postings: z.array(z.unknown()) }).parse(bank.structuredContent).postings, []);
  } finally { await client.close(); }
});

test('MCP operational writes use backend idempotency and stored report retrieval', async () => {
  const client = await connect();
  try {
    const args = { receipt: 'DEMO0000003', idempotency_key: 'protocol-draft-001' };
    const first = await client.callTool({ name: 'create_escalation_draft', arguments: args });
    assert.notEqual(first.isError, true);
    assert.deepEqual((await client.callTool({
      name: 'create_escalation_draft', arguments: args,
    })).structuredContent, first.structuredContent);
    const report = await client.callTool({
      name: 'request_report', arguments: { idempotency_key: 'protocol-report-001' },
    });
    const data = z.object({ id: z.string().uuid(), rows: z.array(z.unknown()) })
      .parse(report.structuredContent);
    assert.equal(data.rows.length, 4);
    const retrieved = await client.callTool({
      name: 'get_report', arguments: { report_id: data.id },
    });
    assert.deepEqual(retrieved.structuredContent, report.structuredContent);
  } finally { await client.close(); }
});

test('MCP cannot widen its fixed client scope or perform unauthorized writes', async () => {
  const client = await connect('limited-reader');
  try {
    const search = await client.callTool({ name: 'search_payments', arguments: { query: 'DEMO' } });
    assert.equal(z.object({ total: z.number() }).parse(search.structuredContent).total, 1);
    const denied = await client.callTool({
      name: 'get_reconciliation_case', arguments: { receipt: 'DEMO0000003' },
    });
    assert.equal(denied.isError, true);
    assert.match(JSON.stringify(denied.content), /outside the client's scope/);
    const scope = await client.callTool({
      name: 'search_payments', arguments: { query: 'DEMO', accounts: ['*'] },
    });
    assert.equal(scope.isError, true);
    const write = await client.callTool({
      name: 'create_escalation_draft',
      arguments: { receipt: 'DEMO0000001', idempotency_key: 'denied-write-001' },
    });
    assert.equal(write.isError, true);
  } finally { await client.close(); }
});

test('backend failure is an MCP tool error, never an empty success', async () => {
  const client = await connect('assistant', `http://127.0.0.1:${await unusedPort()}`);
  try {
    const result = await client.callTool({ name: 'search_payments', arguments: { query: 'DEMO' } });
    assert.equal(result.isError, true);
  } finally { await client.close(); }
});

test('bridge refuses remote origins before an integration credential can be sent', async () => {
  await assert.rejects(() => connect('assistant', 'https://example.com'));
});

test('model key files work only with owner-only permissions and do not enter public status', async () => {
  const keyFile = join(temp, 'private-test-model-key');
  const dummy = 'test-only-not-a-real-provider-key';
  await writeFile(keyFile, dummy + '\n', { mode: 0o600 });
  const config: ModelConfig = {
    enabled: true, provider: 'local', model: 'test-model',
    base_url: 'http://127.0.0.1:11434/v1', api_key_env: 'PESALENS_TEST_UNUSED_KEY',
    api_key_file: keyFile, usage_approved: true, external_data_approved: false,
  };
  assert.equal(connection(config).key, dummy);
  await chmod(keyFile, 0o644);
  assert.throws(() => connection(config), /owner-only/);
  await chmod(keyFile, 0o600);
  const configFile = join(temp, 'key-file-test-config.json');
  await writeFile(configFile, JSON.stringify(config), { mode: 0o600 });
  const status = execFileSync(process.execPath, [join(root, 'mcp/dist/src/chat.js'), '--status'], {
    env: environment({ PESALENS_MODEL_CONFIG: configFile }), encoding: 'utf8',
  });
  assert.equal(status.includes(dummy), false);
  assert.equal(JSON.parse(status).result.state, 'ready');
});

function localAdapter(base: string) {
  return new OpenAIChatAdapter({
    enabled: true, provider: 'local', base_url: base, model: 'slow-local-fixture',
    api_key_env: 'PESALENS_TEST_UNUSED_KEY', usage_approved: true, external_data_approved: false,
  });
}

test('model responses slower than the original 15-second deadline can complete without retry', async () => {
  await withModel(async () => {
    await new Promise(resolve => setTimeout(resolve, 16000));
    return { body: completion() };
  }, async (base, requests) => {
    const result = await localAdapter(base).complete([{ role: 'user', content: 'Test only.' }], []);
    assert.equal(result.choices[0].finish_reason, 'stop');
    assert.equal(requests.length, 1);
  });
});

test('provider deadlines and connection failures produce distinct errors without retries', async () => {
  await withModel(async () => {
    await new Promise(resolve => setTimeout(resolve, 100));
    return { body: completion() };
  }, async (base, requests) => {
    await assert.rejects(
      localAdapter(base).complete([{ role: 'user', content: 'Test only.' }], [], AbortSignal.timeout(30)),
      error => error instanceof ChatError && error.code === 'provider_timeout',
    );
    assert.equal(requests.length, 1);
  });
  await assert.rejects(
    localAdapter(`http://127.0.0.1:${await unusedPort()}/v1`).complete([{ role: 'user', content: 'Test only.' }], []),
    error => error instanceof ChatError && error.code === 'provider_unavailable',
  );
});

test('an aborted response body is an explicit timeout and the turn deadline bounds the MCP loop', async () => {
  const server = createHttpServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.write('{"choices":');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No body timeout test port.');
  try {
    await assert.rejects(
      localAdapter(`http://127.0.0.1:${address.port}/v1`).complete(
        [{ role: 'user', content: 'Test only.' }], [], AbortSignal.timeout(30),
      ),
      error => error instanceof ChatError && error.code === 'provider_timeout',
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
  const client = await connect();
  try {
    await assert.rejects(
      investigate({ message: 'Test only.', history: [] }, client, localAdapter('http://127.0.0.1:11434/v1'), AbortSignal.abort()),
      error => error instanceof ChatError && error.code === 'chat_timeout',
    );
  } finally { await client.close(); }
});
