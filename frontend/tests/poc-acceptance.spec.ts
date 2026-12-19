import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('synthetic POC: import through reconciliation, investigation, resolution and reporting', async ({ page, baseURL }, testInfo) => {
  test.skip(!process.env.PESALENS_TEST_URL, 'Select an isolated, disposable POC server explicitly.');
  expect(new URL(baseURL!).port).not.toBe('4187');
  const health = await (await page.request.get('/api/health')).json();
  expect(health).toMatchObject({ status: 'ok', mode: 'synthetic-demo', ai_enabled: false });
  const errors: string[] = [];
  const external: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (new URL(request.url()).origin !== new URL(baseURL!).origin) external.push(request.url());
  });
  const evidence: { check: string; observed: string }[] = [];
  const reset = await page.request.post('/api/demo/reset', {
    headers: { 'X-PesaLens-Demo': 'synthetic-only' },
  });
  expect(reset.ok()).toBe(true);
  const baseline = await (await page.request.get('/api/workspace')).json();
  expect(baseline.cases).toHaveLength(5);
  const c2b = await (await page.request.get('/api/imports/templates/c2b.csv')).text();
  const bank = await (await page.request.get('/api/imports/templates/bank.csv')).text();
  const c2bRow = c2b.trimEnd().split(/\r?\n/)[1];
  const seventh = c2bRow.replaceAll('DEMO0000006', 'DEMO0000007')
    .replaceAll('DEMO-006', 'DEMO-007').replaceAll('254000000006', '254000000007')
    .replaceAll('1200.00', '7000.00');
  const c2bFile = `${c2b}${c2bRow}\r\n${seventh}\r\n`;
  const bankRow = bank.trimEnd().split(/\r?\n/)[1];
  const bankFile = `${bank}${bankRow.replaceAll('DEMO-POST-006', 'DEMO-POST-007')
    .replaceAll('DEMO0000006', 'DEMO0000007').replaceAll('DEMO-006', 'DEMO-007')
    .replaceAll('1200.00', '6900.00')}\r\n`;

  await page.goto('/#imports');
  await test.step('Invalid mixed CSV is rejected atomically', async () => {
    await page.getByLabel('Choose synthetic CSV').setInputFiles({
      name: 'poc-invalid.csv', mimeType: 'text/csv',
      buffer: Buffer.from(`${c2b}${seventh.replace('7000.00', '-1')}\r\n`),
    });
    const previewResponse = page.waitForResponse(response => response.url().endsWith('/api/imports/preview'));
    await page.getByRole('button', { name: 'Preview CSV', exact: true }).click();
    const batch = await (await previewResponse).json();
    await expect(page.getByRole('heading', { name: 'Batch has invalid rows' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Commit entire batch' })).toBeDisabled();
    const rejected = await page.request.post(`/api/imports/${batch.id}/commit`, {
      headers: { 'X-PesaLens-Demo': 'synthetic-only', 'Idempotency-Key': 'poc-invalid-commit' },
      data: { run_id: batch.run_id },
    });
    expect(rejected.status()).toBe(409);
    expect(await (await page.request.get('/api/workspace')).json()).toEqual(baseline);
    evidence.push({ check: 'Atomic invalid-file rejection', observed: 'HTTP409 on commit; all5 original payments unchanged.' });
  });

  await test.step('Preview is non-ingesting; commit and replay are duplicate-safe', async () => {
    await page.getByLabel('Choose synthetic CSV').setInputFiles({
      name: 'poc-c2b.csv', mimeType: 'text/csv', buffer: Buffer.from(c2bFile),
    });
    await page.getByRole('button', { name: 'Preview CSV', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Batch ready for import' })).toBeVisible();
    const csvHash = createHash('sha256').update(c2bFile).digest('hex');
    await expect(page.getByRole('region', { name: 'Import batch preview' })).toContainText(csvHash);
    expect(await (await page.request.get('/api/workspace')).json()).toEqual(baseline);
    await page.getByRole('button', { name: 'Commit entire batch' }).click();
    await expect(page.getByRole('heading', { name: 'Batch committed' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Import batch preview' })).toContainText('2 new source records imported');
    const committed = await (await page.request.get('/api/workspace')).json();
    expect(committed.cases).toHaveLength(7);
    for (const receipt of ['DEMO0000006', 'DEMO0000007']) {
      const detail = await (await page.request.get(`/api/cases/${receipt}`)).json();
      expect(detail.finding.state).toBe('pending');
    }
    await page.getByLabel('Choose synthetic CSV').setInputFiles({
      name: 'poc-c2b-replay.csv', mimeType: 'text/csv', buffer: Buffer.from(c2bFile),
    });
    await page.getByRole('button', { name: 'Preview CSV', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Batch ready for import' })).toBeVisible();
    await page.getByRole('button', { name: 'Commit entire batch' }).click();
    await expect(page.getByRole('heading', { name: 'Batch committed' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Import batch preview' })).toContainText('0 new source records imported');
    expect(await (await page.request.get('/api/workspace')).json()).toEqual(committed);
    evidence.push({ check: 'Preview, CSV hash and duplicate handling', observed: '3 rows create2 pending cases; replay creates0 and leaves all7 payment records unchanged.' });
  });

  await test.step('Bank evidence produces a match and an exact amount conflict', async () => {
    await page.getByLabel('Import source').selectOption('bank');
    await page.getByLabel('Choose synthetic CSV').setInputFiles({
      name: 'poc-bank.csv', mimeType: 'text/csv', buffer: Buffer.from(bankFile),
    });
    await page.getByRole('button', { name: 'Preview CSV', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Batch ready for import' })).toBeVisible();
    await page.getByRole('button', { name: 'Commit entire batch' }).click();
    await expect(page.getByRole('heading', { name: 'Batch committed' })).toBeVisible();
    const matched = await (await page.request.get('/api/cases/DEMO0000006')).json();
    expect(matched.finding.state).toBe('matched');
    expect(matched.amount).toBe('1200.00');
    const conflict = await (await page.request.get('/api/cases/DEMO0000007')).json();
    expect(conflict.finding.state).toBe('exception');
    expect(conflict.amount).toBe('7000.00');
    expect(conflict.postings[0].amount).toBe('6900.00');
    expect(conflict.evidence).toHaveLength(2);
    for (const item of conflict.evidence) {
      const canonical = JSON.stringify(Object.fromEntries(Object.entries(item.payload).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
      expect(createHash('sha256').update(canonical).digest('hex')).toBe(item.sha256);
    }
    evidence.push({ check: 'Deterministic reconciliation and evidence', observed: 'DEMO0000006 matches KES1200; DEMO0000007 retains KES7000 versus6900 conflict; both evidence hashes verified.' });
  });

  await test.step('Assign, note and resolve without clearing the accounting discrepancy', async () => {
    const before = await (await page.request.get('/api/cases/DEMO0000007')).json();
    await page.getByRole('button', { name: 'Open investigations', exact: true }).click();
    await page.getByLabel('Search receipt or demo account').fill('DEMO0000007');
    await page.getByRole('button', { name: 'DEMO0000007', exact: true }).click();
    const workflow = page.getByRole('region', { name: 'Case management' });
    await workflow.getByLabel('Demo staff assignment').selectOption('DEMO-OPS-002');
    await workflow.getByLabel('Investigation progress', { exact: true }).selectOption('in_progress');
    await workflow.getByRole('button', { name: 'Save case progress' }).click();
    await expect(workflow.getByText('Investigation status: In progress', { exact: true })).toBeVisible();
    await workflow.getByLabel('Add investigation note').fill('POC synthetic evidence reviewed; KES100 difference referred to operations.');
    await workflow.getByRole('button', { name: 'Add note', exact: true }).click();
    await expect(workflow.getByRole('heading', { name: 'Investigation notes (1)' })).toBeVisible();
    await workflow.getByLabel('Investigation progress', { exact: true }).selectOption('resolved');
    await expect(workflow.getByRole('button', { name: 'Save case progress' })).toBeDisabled();
    await workflow.getByLabel('Resolution / change reason').fill('POC investigation handed off; accounting difference remains unresolved.');
    await workflow.getByRole('button', { name: 'Save case progress' }).click();
    await expect(workflow.getByText('Investigation status: Resolved', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Evidence needs review', exact: true })).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: 'Investigations', exact: true }).click();
    await page.getByLabel('Search receipt or demo account').fill('DEMO0000007');
    await page.getByRole('button', { name: 'DEMO0000007', exact: true }).click();
    await expect(workflow.getByText('Investigation status: Resolved', { exact: true })).toBeVisible();
    await expect(workflow).toContainText('DEMO-OPS-002');
    await expect(workflow.getByRole('heading', { name: 'Investigation notes (1)' })).toBeVisible();
    const after = await (await page.request.get('/api/cases/DEMO0000007')).json();
    expect(after.finding).toEqual(before.finding);
    expect(after.evidence).toEqual(before.evidence);
    expect(after.postings).toEqual(before.postings);
    evidence.push({ check: 'Casework and reload persistence', observed: 'Assignment, note and required resolution reason persist; original finding, postings and evidence unchanged.' });
  });

  await test.step('Escalation and downloaded report retain the discrepancy', async () => {
    await page.getByRole('button', { name: 'Prepare escalation draft' }).click();
    await expect(page.locator('.draft pre')).toContainText('DEMO0000007');
    await expect(page.locator('.draft pre')).toContainText('REVIEW REQUIRED - NOT SENT');
    const downloadResponse = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export exceptions' }).click();
    const download = await downloadResponse;
    const path = testInfo.outputPath('poc-exceptions.csv');
    await download.saveAs(path);
    const report = await readFile(path, 'utf8');
    expect(report).toContain('SYNTHETIC DEMO,DEMO0000007,DEMO-007,KES,7000.00,exception,');
    expect(report).not.toContain(',DEMO0000006,');
    await testInfo.attach('POC exceptions report', { path, contentType: 'text/csv' });
    evidence.push({ check: 'Escalation and CSV reporting', observed: 'Review-only draft generated; resolved conflict remains in downloaded exceptions, matched payment excluded.' });
  });

  await test.step('Dashboard distinguishes accounting findings from resolved work', async () => {
    await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
    const totals = page.getByRole('region', { name: 'Operations totals', exact: true });
    await expect(totals.locator('article').filter({ hasText: 'Stored payments' }).locator('strong')).toHaveText('7');
    await expect(totals.locator('article').filter({ hasText: 'Unreconciled payments' }).locator('strong')).toHaveText('5');
    await expect(totals.locator('article').filter({ hasText: 'Unresolved investigations' }).locator('strong')).toHaveText('6');
    await expect(page.getByText('Demo reference time:', { exact: false })).toContainText('23 Nov 2026');
    const queue = page.getByRole('region', { name: 'Unresolved investigation queue', exact: true });
    await expect(queue.getByRole('button', { name: 'DEMO0000007', exact: true })).toHaveCount(0);
    await expect(queue.locator('tr').filter({ hasText: 'DEMO0000006' })).toContainText('After reference time');
    await testInfo.attach('POC dashboard', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    evidence.push({ check: 'Dashboard semantics', observed: '7 payments,5 unreconciled,6 operationally unresolved; fixed reference time and future-record treatment visible.' });
  });

  await test.step('No configured model is shown honestly without sending a question', async () => {
    await page.getByRole('button', { name: 'Investigation chat', exact: true }).click();
    await expect(page.getByText('AI model not connected', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Your investigation question')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Send question' })).toBeDisabled();
    evidence.push({ check: 'AI-off boundary', observed: 'Chat send disabled; all deterministic steps completed without inference.' });
  });
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
  await testInfo.attach('POC acceptance evidence', {
    body: Buffer.from(JSON.stringify({ mode: 'synthetic-demo', external_requests: external.length, checks: evidence }, null, 2)),
    contentType: 'application/json',
  });
});
