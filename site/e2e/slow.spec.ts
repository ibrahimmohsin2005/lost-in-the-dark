/** A slow line: about 2 Mbit/s for the engine's WASM, the largest file. */
import { expect, test } from '@playwright/test';
import { createServer, request, type Server } from 'node:http';
import { gzipSync } from 'node:zlib';

declare const window: any;

const BYTES_A_SECOND = 250_000;
let server: Server;
let url: string;
let fetched = 0;
/** As GitHub Pages does: the file sent smaller, its Content-Length that of what is sent. */
let zipped = false;

test.beforeAll(async () => {
  server = createServer((from, to) => {
    const forward = request({ host: 'localhost', port: 5199, path: from.url, method: from.method, headers: from.headers }, (answer) => {
      if (!from.url!.split('?')[0]!.endsWith('.wasm')) {
        to.writeHead(answer.statusCode!, answer.headers);
        return void answer.pipe(to);
      }
      fetched++;
      // Handed on a tenth of a second at a time.
      const parts: Buffer[] = [];
      answer.on('data', (part: Buffer) => parts.push(part));
      answer.on('end', () => {
        const pace = zipped ? 100_000 : BYTES_A_SECOND;
        const whole = zipped ? gzipSync(Buffer.concat(parts)) : Buffer.concat(parts);
        const headers = { ...answer.headers, 'content-length': String(whole.length), ...(zipped && { 'content-encoding': 'gzip' }) };
        to.writeHead(answer.statusCode!, headers);
        let at = 0;
        const timer = setInterval(() => {
          to.write(whole.subarray(at, (at += pace / 10)));
          if (at < whole.length) return;
          clearInterval(timer);
          to.end();
        }, 100);
        to.on('close', () => clearInterval(timer));
      });
    });
    from.pipe(forward);
  });
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  url = `http://localhost:${(server.address() as { port: number }).port}/`;
});

test.afterAll(() => {
  server.closeAllConnections();
  server.close();
});

test('a slow download is waited for, shown as it comes, and not called a failure', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(url);
  await page.getByTestId('maze-card').first().getByRole('button', { name: 'Race', exact: true }).click();
  const row = page.getByTestId('loading-ariadne');
  const percent = async () => Number(/(\d+)%/.exec(await row.innerText())?.[1] ?? -1);
  await page.waitForTimeout(8000);
  const early = await percent();
  await page.waitForTimeout(20_000);
  // The WASM is counted: the bar is still on its way, and moving.
  expect(early).toBeGreaterThanOrEqual(0);
  expect(await percent()).toBeGreaterThan(early + 10);
  expect(await percent()).toBeLessThan(90);
  await page.waitForFunction(
    () => document.body.innerText.includes("couldn't load") || window.raceDebug?.frame?.t > 0,
    undefined,
    { timeout: 120_000 },
  );
  expect(await page.locator('body').innerText()).not.toContain("couldn't load");
  await expect(page.locator('.tag')).toHaveCount(3);
  // Once: onnxruntime uses the bytes the worker fetched.
  expect(fetched).toBe(1);
});

test('a compressed download is measured by the size of the file, not of what is sent', async ({ page }) => {
  test.setTimeout(180_000);
  zipped = true;
  await page.goto(url);
  await page.getByTestId('maze-card').first().getByRole('button', { name: 'Race', exact: true }).click();
  const row = page.getByTestId('loading-ariadne');
  const percent = async () => Number(/(\d+)%/.exec(await row.innerText())?.[1] ?? -1);
  await page.waitForTimeout(10_000);
  const early = await percent();
  await page.waitForTimeout(10_000);
  const later = await percent();
  expect(early).toBeGreaterThan(5);
  expect(later).toBeGreaterThan(early + 10);
  expect(later).toBeLessThan(90);
});
