import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  workers: 1,
  use: {
    baseURL: process.env.PESALENS_TEST_URL ?? 'http://127.0.0.1:4187',
    httpCredentials: process.env.PESALENS_TEST_VIEWER_USERNAME
      ? {
          username: process.env.PESALENS_TEST_VIEWER_USERNAME,
          password: process.env.PESALENS_TEST_VIEWER_PASSWORD ?? '',
        }
      : undefined,
    channel: 'chrome',
    headless: true,
  },
});
