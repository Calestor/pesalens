import { expect, test } from '@playwright/test';

test('hosted viewer login protects the workspace and presenter actions use a separate secret',
  async ({ page, baseURL }) => {
    test.skip(
      !process.env.PESALENS_TEST_VIEWER_USERNAME || !process.env.PESALENS_TEST_PRESENTER_SECRET,
      'Select an isolated hosted-mode server and provide its test credentials explicitly.',
    );

    expect((await fetch(`${baseURL}/api/health`)).status).toBe(200);
    const denied = await fetch(`${baseURL}/api/workspace`);
    expect(denied.status).toBe(401);
    expect(denied.headers.get('www-authenticate')).toContain('Basic realm="PesaLens POC"');

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Find the payment. Follow the evidence.' }))
      .toBeVisible();
    await page.getByText('Presenter controls', { exact: true }).click();
    page.on('dialog', dialog => dialog.accept(process.env.PESALENS_TEST_PRESENTER_SECRET));
    await page.getByRole('button', { name: 'Reset demo', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'reset to the initial scenario' }))
      .toBeVisible();
  });
