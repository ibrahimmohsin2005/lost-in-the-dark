// node art/characters/render/shots.mjs <outdir> <prefix> [shot ...]
// Needs the site's node_modules (three) and Playwright (set PLAYWRIGHT to its package dir if not installed here).
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? join(root, 'site/node_modules/playwright'));
const [out = 'shots', prefix = 'knight', ...only] = process.argv.slice(2);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.glb': 'model/gltf-binary' };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const file = path.startsWith('/three/') ? join(root, 'site/node_modules', path)
    : path.startsWith('/glb/') ? join(root, 'site/public/assets/characters', path.slice(5))
    : join(here, path);
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const SIZES = { close: [1100, 1350], turn: [1800, 1000], game: [1280, 720], walk: [2100, 700], stuck: [1600, 800], bust: [1100, 1100], sheet: [2000, 850], all: [1800, 900], row: [1800, 520] };
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chromium', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  for (const spec of only.length ? only : ['close', 'turn', 'game', 'walk']) {
    const [shot, extra = ''] = spec.split('?');
    const [w, h] = SIZES[shot];
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    page.on('pageerror', (e) => console.error('page:', e.message));
    page.on('console', (m) => m.type() === 'error' && console.error('console:', m.text()));
    await page.goto(`http://127.0.0.1:${server.address().port}/viewer.html?shot=${shot}&w=${w}&h=${h}&${extra}`);
    await page.waitForFunction(() => window.ready, null, { timeout: 60000 });
    const tag = extra ? `-${extra.replace(/[^a-z0-9]+/gi, '')}` : '';
    let image = await page.screenshot();
    if (shot === 'all') {
      // the line-up with the game-size row under it, in one picture
      await page.setViewportSize({ width: w, height: SIZES.row[1] });
      await page.goto(`http://127.0.0.1:${server.address().port}/viewer.html?shot=row&w=${w}&h=${SIZES.row[1]}&${extra}`);
      await page.waitForFunction(() => window.ready, null, { timeout: 60000 });
      const under = await page.screenshot();
      const src = (b) => `<img style="display:block" src="data:image/png;base64,${b.toString('base64')}">`;
      await page.setViewportSize({ width: w, height: h + SIZES.row[1] });
      await page.setContent(`<body style="margin:0">${src(image)}${src(under)}`, { waitUntil: 'load' });
      image = await page.screenshot();
    }
    await writeFile(join(out, `${prefix}-${shot}${tag}.png`), image);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
