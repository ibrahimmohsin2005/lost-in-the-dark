import { defineConfig } from '@playwright/test';

// Shards run side by side: E2E_PORT=5200 npx playwright test --shard=2/3 --output=test-results/2
const PORT = Number(process.env.E2E_PORT ?? 5199);

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  timeout: 90_000,
  workers: 1,
  // The full headless Chromium on the real graphics card: never a visible window.
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1920, height: 1080 },
    channel: 'chromium',
    headless: true,
    launchOptions: { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] },
  },
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    env: { E2E: '1' },
  },
});
