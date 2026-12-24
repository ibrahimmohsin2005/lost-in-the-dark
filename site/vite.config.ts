import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative URLs, so the site also works when hosted under a sub-path.
  base: './',
  test: { include: ['tests/**/*.test.ts'] },
});
