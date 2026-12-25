import { statSync } from 'node:fs';
import { defaultClientConditions } from 'vite';
import { defineConfig } from 'vitest/config';
import { RACERS } from './src/ui/racers';

// The sizes of the large files the site fetches. A server that compresses them
// gives only the size of what it sends, which is no measure of what arrives.
const size = (path: string) => statSync(new URL(path, import.meta.url)).size;
const sizes = {
  runtime: size('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm'),
  ...Object.fromEntries(RACERS.map((id) => [id, size(`public/models/${id}.onnx`)])),
};

export default defineConfig({
  define: { __SIZES__: JSON.stringify(sizes) },
  // Relative URLs, so the site also works when hosted under a sub-path.
  base: './',
  // Under the browser tests nothing may reload the page: Vite reloads it for any
  // change to a module, and for a dependency it first meets in the worker.
  server: process.env.E2E ? { watch: null, hmr: false } : {},
  optimizeDeps: { include: ['onnxruntime-web/wasm'] },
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
