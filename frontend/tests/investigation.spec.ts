import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/chat/history', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ run_id: 'isolated-browser-fixture', conversations: [] }),
  }));
});

test('investigate synthetic JSON, simulate a delayed bank posting, escalate and reset', async ({ page, baseURL }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const external: string[] = [];
  page.on('request', request => {
    if (!request.url().startsWith(baseURL!)) external.push(request.url());
  });
  await page.goto('/');
  await page.getByText('Presenter controls', { exact: true }).click();
  page.on('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Reset demo', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'reset to the initial scenario' })).toBeVisible();
  const panel = page.getByRole('complementary').filter({ has: page.getByRole('heading', { name: 'DEMO0000001' }) });
  await expect(panel.getByRole('heading', { name: 'Bank evidence pending' })).toBeVisible();
  await panel.getByText('Inspect preserved JSON', { exact: true }).click();
  await expect(panel.locator('pre')).toContainText('"TransAmount": "5000.00"');
  await expect(panel.locator('pre')).toContainText('"TransID": "DEMO0000001"');
  await page.getByRole('button', { name: 'Simulate bank update', exact: true }).click();
  await expect(panel.getByRole('heading', { name: 'Matched bank posting' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Simulated bank update received' })).toBeDisabled();
  await page.getByRole('button', { name: 'DEMO0000003', exact: true }).click();
  const conflict = page.getByRole('complementary').filter({ has: page.getByRole('heading', { name: 'DEMO0000003' }) });
  await expect(conflict.getByRole('heading', { name: 'Evidence needs review' })).toBeVisible();
  await conflict.getByRole('button', { name: 'Prepare escalation draft' }).click();
  await expect(page.getByRole('heading', { name: 'Escalation draft', exact: true })).toBeVisible();
  await expect(page.locator('.draft pre')).toContainText('REVIEW REQUIRED - NOT SENT');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export exceptions' }).click();
  expect((await downloadPromise).suggestedFilename()).toBe('pesalens-demo-exceptions.csv');
  await page.getByRole('button', { name: 'Reset demo', exact: true }).click();
  await expect(panel.getByRole('heading', { name: 'Bank evidence pending' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Escalation draft', exact: true })).toHaveCount(0);
  await page.getByLabel('Search receipt or demo account').fill('NO-SUCH-PAYMENT');
  await expect(page.getByText('No payments match this search and status filter.')).toBeVisible();
  await page.getByRole('button', { name: 'JSON library' }).click();
  await expect(page.getByRole('heading', { name: 'Follow the evidence, down to the JSON.' })).toBeVisible();
  await page.getByText('Transaction status query - reference only', { exact: true }).click();
  await expect(page.locator('.contract-library')).toContainText('TransactionStatusQuery');
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
});

for (const width of [320, 390, 768, 1440]) {
  test(`workspace and JSON library fit ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'DEMO0000001' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'JSON library' }).click();
    await expect(page.getByText('C2B confirmation - ingested by this demo', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'APIs & MCP' }).click();
    await expect(page.getByRole('heading', { name: 'One engine. Two integration interfaces.' })).toBeVisible();
    await expect(page.locator('.tool-list li')).toHaveCount(12);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Investigation chat', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Ask a question. Check the evidence.' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Imports', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Validate the file. Import the whole batch.' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
    await expect(page.getByText('Demo reference time:', { exact: false })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Unresolved investigation queue', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test('dashboard uses demo time and refreshes current investigation progress without changing accounting', async ({ page }) => {
  await page.request.post('/api/demo/reset', { headers: { 'X-PesaLens-Demo': 'synthetic-only' } });
  await page.goto('/#dashboard');
  await expect(page.getByRole('heading', { name: 'See the queue. Prioritize the investigation.' })).toBeVisible();
  await expect(page.getByText('Demo reference time:', { exact: false })).toContainText('23 Nov 2026');
  const totals = page.getByRole('region', { name: 'Operations totals', exact: true });
  await expect(totals.locator('article').filter({ hasText: 'Stored payments' }).locator('strong')).toHaveText('5');
  await expect(totals.locator('article').filter({ hasText: 'Unreconciled payments' }).locator('strong')).toHaveText('4');
  const queue = page.getByRole('region', { name: 'Unresolved investigation queue', exact: true });
  await expect(queue.locator('tbody tr')).toHaveCount(5);
  await expect(queue.locator('tbody tr').first()).toContainText('10 min');
  await queue.getByRole('button', { name: 'DEMO0000003', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'DEMO0000003', exact: true })).toBeVisible();
  await page.getByLabel('Investigation progress', { exact: true }).selectOption('resolved');
  await page.getByLabel('Resolution / change reason', { exact: false }).fill('Synthetic review completed; accounting discrepancy retained.');
  await page.getByRole('button', { name: 'Save case progress' }).click();
  await expect(page.getByText('Investigation status: Resolved', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
  await expect(totals.locator('article').filter({ hasText: 'Unresolved investigations' }).locator('strong')).toHaveText('4');
  await expect(totals.locator('article').filter({ hasText: 'Unreconciled payments' }).locator('strong')).toHaveText('4');
  await expect(queue.locator('tbody tr')).toHaveCount(4);
  await expect(queue.getByRole('button', { name: 'DEMO0000003', exact: true })).toHaveCount(0);
  await page.request.post('/api/demo/reset', { headers: { 'X-PesaLens-Demo': 'synthetic-only' } });
  await page.getByRole('button', { name: 'Refresh dashboard', exact: true }).click();
  await expect(queue.locator('tbody tr')).toHaveCount(5);
});

test('dashboard failure hides totals and supports explicit retry', async ({ page }) => {
  await page.route('**/api/dashboard', route => route.fulfill({
    status: 503, contentType: 'application/json', body: '{"detail":"Dashboard source unavailable"}',
  }));
  await page.goto('/#dashboard');
  await expect(page.getByRole('alert')).toContainText('Dashboard source unavailable');
  await expect(page.getByRole('region', { name: 'Operations totals', exact: true })).toHaveCount(0);
  await page.unroute('**/api/dashboard');
  await page.getByRole('button', { name: 'Refresh dashboard', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Operations totals', exact: true })).toBeVisible();
  await page.route('**/api/dashboard', route => route.fulfill({
    status: 503, contentType: 'application/json', body: '{"detail":"Dashboard source unavailable"}',
  }));
  await page.getByRole('button', { name: 'Refresh dashboard', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Dashboard unavailable; totals are not shown.');
  await expect(page.getByRole('region', { name: 'Operations totals', exact: true })).toHaveCount(0);
});

test('integration readiness exposes contracts but no credentials or fake AI connection', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'APIs & MCP' }).click();
  await expect(page.getByText('Configured for the local demo', { exact: false })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open API reference' })).toHaveAttribute('href', '/docs');
  await expect(page.getByRole('link', { name: 'OpenAPI JSON' })).toHaveAttribute('href', '/openapi.json');
  await expect(page.getByText('No tool creates payments, changes ledger entries or grants itself access.', { exact: false })).toBeVisible();
  const response = await page.request.get('/v1/capabilities');
  expect(response.status()).toBe(401);
  const schema = await (await page.request.get('/openapi.json')).json();
  expect(schema.paths['/v1/ingestion/c2b-confirmations']).toBeDefined();
  expect(schema.paths['/v1/reports']).toBeDefined();
  expect(schema.paths['/v1/status-checks']).toBeUndefined();
  const readiness = await (await page.request.get('/api/integrations')).json();
  await expect(page.getByText(readiness.model_configured
    ? readiness.model_connected ? 'Verified by a successful synthetic chat request.' : 'Configured, not connectivity-tested.'
    : 'not configured. Tools are available', { exact: false })).toBeVisible();
});

test('a failed source action is visible and does not report success', async ({ page }) => {
  await page.goto('/');
  await page.getByText('Presenter controls', { exact: true }).click();
  page.on('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Reset demo', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'reset to the initial scenario' })).toBeVisible();
  await page.route('**/api/demo/bank-update', route => route.fulfill({
    status: 503, contentType: 'application/json', body: '{"detail":"Simulated source unavailable"}',
  }));
  await page.getByRole('button', { name: 'Simulate bank update', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Simulated source unavailable');
  await expect(page.getByRole('heading', { name: 'Bank evidence pending' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Simulate bank update', exact: true })).toBeEnabled();
});

test('disconnected chat is honest and cannot send a model request', async ({ page }) => {
  await page.route('**/api/chat/status', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ state: 'disabled', detail: 'Isolated disconnected-state fixture. No model enabled.' }),
  }));
  let messages = 0;
  page.on('request', request => { if (request.url().endsWith('/api/chat/messages')) messages++; });
  await page.goto('/');
  await page.getByRole('button', { name: 'Investigation chat', exact: true }).click();
  await expect(page.getByText('AI model not connected', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Your investigation question')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Send question' })).toBeDisabled();
  await expect(page.getByRole('log')).not.toContainText('PesaLens / AI explanation');
  await page.getByText('Provider-independent model setup', { exact: true }).click();
  await expect(page.getByRole('link', { name: 'Gemini API free tier' })).toBeVisible();
  expect(messages).toBe(0);
});

test('chat UI displays fixture citations, preserves navigation and shows failures without a fake reply', async ({ page }) => {
  await page.route('**/api/chat/status', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ state: 'ready', provider: 'UI-test-only', model: 'fixture', detail: 'Isolated browser fixture, not a live model.' }),
  }));
  let requests = 0;
  await page.route('**/api/chat/messages', route => {
    requests++;
    const body = route.request().postDataJSON() as { conversation_id: string; request_id: string };
    if (requests > 1) return route.fulfill({
      status: 503, contentType: 'application/json',
      body: JSON.stringify({ detail: { code: 'provider_rate_limit', message: 'Test model quota reached. No automatic retry.' } }),
    });
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        ...body, reply: [
          '## Payment status',
          'UI fixture: bank evidence is pending, **not proof of missing credit**.',
          '',
          '- Receipt: `DEMO0000001`',
          '- Check the *bank evidence*.',
          '',
          '1. Wait for fresh evidence.',
          '2. Review the finding.',
          '',
          '```text',
          'DEMO-' + '0'.repeat(160),
          '```',
          '',
          '<script>window.chatInjected = true</script>',
          '<img src="https://example.invalid/raw-image.png" onerror="window.chatInjected = true">',
          '![Remote image](https://example.invalid/markdown-image.png)',
          '[Untrusted link](javascript:alert(1))',
        ].join('\n'),
        provider: 'UI-test-only', model: 'fixture', model_calls: 2, usage: null,
        tools: [{ name: 'get_reconciliation_case', ok: true }],
        findings: [{ receipt: 'DEMO0000001', title: 'Bank evidence pending', explanation: 'Deterministic fixture finding.', rule_version: 'test-fixture' }],
        citations: [{ receipt: 'DEMO0000001', id: 1, source: 'Synthetic fixture',
          sha256: 'a'.repeat(64), received_at: '2026-11-23T06:10:00Z' }],
      }),
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Investigation chat', exact: true }).click();
  await page.getByLabel('Your investigation question').fill('Why has DEMO0000001 not matched?');
  await page.getByRole('button', { name: 'Send question' }).click();
  await expect(page.getByRole('log')).toContainText('UI fixture: bank evidence is pending');
  const answer = page.locator('.chat-answer');
  await expect(answer.getByRole('heading', { name: 'Payment status' })).toBeVisible();
  await expect(answer.locator('strong')).toHaveText('not proof of missing credit');
  await expect(answer.locator('em')).toHaveText('bank evidence');
  await expect(answer.locator('ul > li')).toHaveCount(2);
  await expect(answer.locator('ol > li')).toHaveCount(2);
  await expect(answer.locator('li code')).toHaveText('DEMO0000001');
  await expect(answer).not.toContainText('**');
  await expect(answer.locator('script, img, a')).toHaveCount(0);
  expect(await page.evaluate(() => 'chatInjected' in window)).toBe(false);
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByText('The configured model answered this synthetic question successfully.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'DEMO0000001 / evidence #1' }).click();
  await expect(page.getByRole('heading', { name: 'DEMO0000001', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Investigation chat', exact: true }).click();
  await expect(page.getByRole('log')).toContainText('UI fixture: bank evidence is pending');
  await page.getByLabel('Your investigation question').fill('Check again.');
  await page.getByRole('button', { name: 'Send question' }).click();
  await expect(page.getByRole('alert')).toContainText('Test model quota reached');
  await expect(page.getByRole('heading', { name: 'PesaLens / AI explanation', exact: true })).toHaveCount(1);
  expect(requests).toBe(2);
  await page.getByRole('button', { name: 'New conversation', exact: true }).click();
  await expect(page.getByRole('log')).not.toContainText('UI fixture: bank evidence is pending');
});

test('saved conversations survive reload, allow continuation and clear on demo reset', async ({ page }) => {
  await page.route('**/api/chat/status', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ state: 'ready', provider: 'UI-test-only', model: 'fixture', detail: 'No live model calls.' }),
  }));
  const first = '11111111-1111-4111-8111-111111111111';
  const second = '22222222-2222-4222-8222-222222222222';
  const answer = (id: string, reply: string) => ({
    conversation_id: id, request_id: 'fixture', reply, provider: 'fixture', model: 'fixture',
    model_calls: 1, tools: [], findings: [], citations: [], usage: null,
  });
  let saved = [
    { conversation_id: first, turns: [{ question: 'First saved question', answer: answer(first, '**Saved first answer**') }] },
    { conversation_id: second, turns: [{ question: 'Other saved question', answer: answer(second, 'Saved second answer') }] },
  ];
  await page.route('**/api/chat/history', route => route.fulfill({
    contentType: 'application/json', body: JSON.stringify({ run_id: 'fixture', conversations: saved }),
  }));
  let modelRequests = 0;
  await page.route('**/api/chat/messages', route => {
    modelRequests++;
    const body = route.request().postDataJSON() as { conversation_id: string; message: string };
    expect(body.conversation_id).toBe(first);
    const reply = answer(first, 'Saved follow-up answer');
    saved[0].turns.push({ question: body.message, answer: reply });
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(reply) });
  });
  await page.goto('/#chat');
  await expect(page.getByRole('log').locator('strong')).toHaveText('Saved first answer');
  await page.reload();
  await expect(page.getByRole('log').locator('strong')).toHaveText('Saved first answer');
  await page.getByLabel('Saved conversations').selectOption(second);
  await expect(page.getByRole('log')).toContainText('Saved second answer');
  await page.getByLabel('Saved conversations').selectOption(first);
  await page.getByLabel('Your investigation question').fill('Follow up on the saved question.');
  await page.getByRole('button', { name: 'Send question' }).click();
  await expect(page.getByRole('log')).toContainText('Saved follow-up answer');
  await page.reload();
  await expect(page.getByRole('log')).toContainText('Saved follow-up answer');
  expect(modelRequests).toBe(1);
  await page.getByRole('button', { name: 'New conversation', exact: true }).click();
  await expect(page.getByRole('log')).not.toContainText('Saved first answer');
  await page.getByLabel('Saved conversations').selectOption(first);
  await expect(page.getByRole('log')).toContainText('Saved first answer');
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.route('**/api/demo/reset', route => {
    saved = [];
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ detail: 'Fixture reset only.' }) });
  });
  await page.getByRole('button', { name: 'Investigations', exact: true }).click();
  await page.getByText('Presenter controls', { exact: true }).click();
  page.on('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Reset demo', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Fixture reset only.' })).toBeVisible();
  await page.getByRole('button', { name: 'Investigation chat', exact: true }).click();
  await expect(page.getByRole('log')).not.toContainText('Saved first answer');
  await expect(page.getByLabel('Saved conversations')).toHaveCount(0);
  expect(modelRequests).toBe(1);
});

test('a saved history load failure is explicit and can be retried without sending chat', async ({ page }) => {
  let historyRequests = 0;
  await page.route('**/api/chat/history', route => {
    historyRequests++;
    return route.fulfill({
      status: historyRequests === 1 ? 503 : 200, contentType: 'application/json',
      body: JSON.stringify({ conversations: [] }),
    });
  });
  await page.goto('/#chat');
  await expect(page.getByRole('alert')).toContainText('Saved conversations could not be loaded');
  await expect(page.getByRole('button', { name: 'Send question' })).toBeDisabled();
  await page.getByRole('button', { name: 'Retry loading conversations' }).click();
  await expect(page.getByRole('heading', { name: 'Start with a synthetic payment' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(historyRequests).toBe(2);
});

test('case workflow assigns, notes, resolves and reopens without changing accounting evidence', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'DEMO0000003', exact: true }).click();
  const workflow = page.getByRole('region', { name: 'Case management' });
  await expect(workflow.getByText('Investigation status: Open', { exact: true })).toBeVisible();
  await workflow.getByLabel('Demo staff assignment').selectOption('DEMO-OPS-001');
  await workflow.getByLabel('Investigation progress').selectOption('in_progress');
  await workflow.getByRole('button', { name: 'Save case progress' }).click();
  await expect(workflow.getByText('Investigation status: In progress', { exact: true })).toBeVisible();
  await workflow.getByLabel('Add investigation note').fill('Synthetic note: <img src=x onerror=alert(1)>');
  await workflow.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(workflow.getByText('Synthetic note: <img src=x onerror=alert(1)>', { exact: true })).toBeVisible();
  await expect(workflow.locator('img')).toHaveCount(0);
  await workflow.getByLabel('Investigation progress').selectOption('resolved');
  await expect(workflow.getByRole('button', { name: 'Save case progress' })).toBeDisabled();
  await workflow.getByLabel('Resolution / change reason').fill('Synthetic review complete; amount conflict remains recorded.');
  await workflow.getByRole('button', { name: 'Save case progress' }).click();
  await expect(workflow.getByText('Investigation status: Resolved', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Evidence needs review', exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'DEMO0000003', exact: true }).click();
  await expect(workflow.getByText('Investigation status: Resolved', { exact: true })).toBeVisible();
  await expect(workflow.getByText('Synthetic note: <img src=x onerror=alert(1)>', { exact: true })).toBeVisible();
  await workflow.getByLabel('Investigation progress').selectOption('open');
  await workflow.getByRole('button', { name: 'Save case progress' }).click();
  await expect(workflow.getByText('Investigation status: Open', { exact: true })).toBeVisible();
  await workflow.getByText('Workflow activity', { exact: false }).click();
  await expect(workflow).toContainText('Client case-manager');
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('stale workflow writes and failed note saves are explicit and preserve the saved case', async ({ page }) => {
  await page.goto('/');
  const workflow = page.getByRole('region', { name: 'Case management' });
  await expect(workflow.getByText('Investigation status: Open', { exact: true })).toBeVisible();
  const path = '/api/case-management/DEMO0000001';
  const current = await (await page.request.get(path)).json();
  const changed = await page.request.post(path, {
    headers: { 'X-PesaLens-Demo': 'synthetic-only', 'Idempotency-Key': 'browser-concurrent-write' },
    data: { run_id: current.run_id, expected_version: current.version, status: 'waiting', assignee: null },
  });
  expect(changed.status()).toBe(200);
  await workflow.getByLabel('Investigation progress').selectOption('in_progress');
  await workflow.getByRole('button', { name: 'Save case progress' }).click();
  await expect(workflow.getByRole('alert')).toContainText('Another update changed this case');
  await workflow.getByRole('button', { name: 'Reload case management' }).click();
  await expect(workflow.getByText('Investigation status: Waiting for evidence', { exact: true })).toBeVisible();
  await page.route('**/api/case-management/DEMO0000001/notes', route => route.fulfill({
    status: 503, contentType: 'application/json', body: JSON.stringify({ detail: 'Synthetic note service unavailable.' }),
  }));
  await workflow.getByLabel('Add investigation note').fill('Unsaved synthetic note.');
  await workflow.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(workflow.getByRole('alert')).toContainText('Synthetic note service unavailable');
  await expect(workflow.getByRole('heading', { name: 'Investigation notes (0)' })).toBeVisible();
  await expect(workflow.getByLabel('Add investigation note')).toHaveValue('Unsaved synthetic note.');
});

test('CSV preview blocks invalid batches, then commits duplicate-safe C2B and matching bank evidence', async ({ page }) => {
  const c2b = await (await page.request.get('/api/imports/templates/c2b.csv')).text();
  const bank = await (await page.request.get('/api/imports/templates/bank.csv')).text();
  const before: number = (await (await page.request.get('/api/workspace')).json()).cases.length;
  await page.goto('/#imports');
  await expect(page.getByRole('heading', { name: 'Validate the file. Import the whole batch.' })).toBeVisible();
  const invalid = c2b + c2b.split(/\r?\n/)[1].replace('DEMO0000006', 'DEMO0000007').replace('1200.00', '-1') + '\n';
  await page.getByLabel('Choose synthetic CSV').setInputFiles({
    name: 'invalid-demo.csv', mimeType: 'text/csv', buffer: Buffer.from(invalid),
  });
  await page.getByRole('button', { name: 'Preview CSV', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Batch has invalid rows' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Commit entire batch' })).toBeDisabled();
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  expect((await (await page.request.get('/api/workspace')).json()).cases.length).toBe(before);
  const repeated = c2b + c2b.split(/\r?\n/)[1] + '\n';
  await page.getByLabel('Choose synthetic CSV').setInputFiles({
    name: 'valid-demo.csv', mimeType: 'text/csv', buffer: Buffer.from(repeated),
  });
  await page.getByRole('button', { name: 'Preview CSV', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Batch ready for import' })).toBeVisible();
  expect((await (await page.request.get('/api/workspace')).json()).cases.length).toBe(before);
  await page.getByRole('button', { name: 'Commit entire batch' }).click();
  await expect(page.getByRole('heading', { name: 'Batch committed' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Import batch preview' })).toContainText('1 new source records imported');
  expect((await (await page.request.get('/api/workspace')).json()).cases.length).toBe(before + 1);
  await page.reload();
  await page.getByRole('button', { name: 'valid-demo.csv', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Batch committed' })).toBeVisible();
  await page.getByLabel('Import source').selectOption('bank');
  await page.getByLabel('Choose synthetic CSV').setInputFiles({
    name: 'bank-demo.csv', mimeType: 'text/csv', buffer: Buffer.from(bank),
  });
  await page.getByRole('button', { name: 'Preview CSV', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Batch ready for import' })).toBeVisible();
  await page.getByRole('button', { name: 'Commit entire batch' }).click();
  await expect(page.getByRole('heading', { name: 'Batch committed' })).toBeVisible();
  await page.getByRole('button', { name: 'Open investigations', exact: true }).click();
  await page.getByLabel('Search receipt or demo account').fill('DEMO0000006');
  await page.getByRole('button', { name: 'DEMO0000006', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Matched bank posting', exact: true })).toBeVisible();
});

test('CSV failures remain explicit and oversized files cannot be previewed', async ({ page }) => {
  await page.goto('/#imports');
  await page.getByLabel('Choose synthetic CSV').setInputFiles({
    name: 'oversized.csv', mimeType: 'text/csv', buffer: Buffer.alloc(32769, 'x'),
  });
  await page.getByRole('button', { name: 'Preview CSV', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('CSV exceeds the 32 KiB limit');
  await page.getByLabel('Choose synthetic CSV').setInputFiles({
    name: 'invalid-encoding.csv', mimeType: 'text/csv', buffer: Buffer.from([0xff, 0xfe, 0x00]),
  });
  await page.getByRole('button', { name: 'Preview CSV', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Commit entire batch' })).toHaveCount(0);
  await page.route('**/api/imports/preview', route => route.fulfill({
    status: 503, contentType: 'application/json', body: JSON.stringify({ detail: 'Synthetic import service unavailable.' }),
  }));
  await page.getByLabel('Choose synthetic CSV').setInputFiles({
    name: 'fixture.csv', mimeType: 'text/csv', buffer: Buffer.from('placeholder'),
  });
  await page.getByRole('button', { name: 'Preview CSV', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Synthetic import service unavailable');
  await expect(page.getByRole('button', { name: 'Commit entire batch' })).toHaveCount(0);
});
