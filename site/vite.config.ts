import { defaultClientConditions } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative URLs, so the site also works when hosted under a sub-path.
  base: './',
  // onnxruntime-web's WASM is served from public/ort; without this the build
  // ships a second copy of it in assets/.
  resolve: { conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions] },
  test: {
    // The laptop is shared: no more than 6 test files at once.
    maxWorkers: 6,
    // Timings are taken after everything else, not while it competes for the CPU.
    projects: [
      {
        extends: true,
        test: {
          name: 'engine',
          include: ['tests/**/*.test.ts'],
          // The crossing races have their own config: npm run test:crossings.
          exclude: ['tests/timing.test.ts', 'tests/crossings/**'],
          // Some load the real networks and race them: slow on a busy machine.
          testTimeout: 60_000,
          hookTimeout: 60_000,
          sequence: { groupOrder: 0 },
        },
      },
      { extends: true, test: { name: 'timing', include: ['tests/timing.test.ts'], sequence: { groupOrder: 1 } } },
    ],
  },
});
