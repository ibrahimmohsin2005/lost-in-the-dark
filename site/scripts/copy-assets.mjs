// Puts what the engine loads at run time under public/, so the site asks no one
// else for it: onnxruntime-web's WASM files and licence go to public/ort (which
// is generated and git-ignored). The models are committed in public/models with
// their authors' licences; this only checks that they are there.
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';

const site = new URL('../', import.meta.url);
const from = new URL('node_modules/onnxruntime-web/dist/', site);
const to = new URL('public/ort/', site);

mkdirSync(to, { recursive: true });
for (const file of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  copyFileSync(new URL(file, from), new URL(file, to));
}
writeFileSync(new URL('LICENSE-onnxruntime.txt', to), `onnxruntime-web, from https://github.com/microsoft/onnxruntime

MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`);

for (const id of ['ariadne', 'large', 'hdplanner', 'ours']) {
  for (const file of [`${id}.onnx`, `LICENSE-${id}.txt`]) {
    if (!existsSync(new URL(`public/models/${file}`, site))) {
      console.error(`public/models/${file} is missing: run  python -m darklab.export`);
      process.exit(1);
    }
  }
}
