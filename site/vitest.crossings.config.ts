import { defineConfig } from 'vitest/config';

/** `npm run test:crossings`: the release gate for the wall bug. Several minutes. */
export default defineConfig({
  test: {
    include: ['tests/crossings/*.test.ts'],
    globalSetup: ['tests/crossings/report.ts'],
    maxWorkers: 6,
    testTimeout: 3_600_000,
    hookTimeout: 60_000,
  },
});
