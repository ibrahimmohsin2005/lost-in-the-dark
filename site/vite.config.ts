import { defaultClientConditions } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative URLs, so the site also works when hosted under a sub-path.
  base: './',
  // onnxruntime-web's WASM is served from public/ort; without this the build
  // ships a second copy of it in assets/.
  resolve: { conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions] },
  // The laptop is shared: no more than 6 test files at once.
  test: { include: ['tests/**/*.test.ts'], maxWorkers: 6 },
});
