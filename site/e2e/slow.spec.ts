/** A slow line: about 2 Mbit/s for the engine's WASM, the largest file. */
import { expect, test } from '@playwright/test';
import { createServer, request, type Server } from 'node:http';

declare const window: any;

const BYTES_A_SECOND = 250_000;
let server: Server;
let url: string;
let fetched = 0;

test.beforeAll(async () => {
  server = createServer((from, to) => {
    const forward = request({ host: 'localhost', port: 5199, path: from.url, method: from.method, headers: from.headers }, (answer) => {
      to.writeHead(answer.statusCode!, answer.headers);
      if (!from.url!.split('?')[0]!.endsWith('.wasm')) return void answer.pipe(to);
      fetched++;
      // Handed on a tenth of a second at a time.
      const parts: Buffer[] = [];
      answer.on('data', (part: Buffer) => parts.push(part));
      answer.on('end', () => {
        const whole = Buffer.concat(parts);
        let at = 0;
        const timer = setInterval(() => {
          to.write(whole.subarray(at, (at += BYTES_A_SECOND / 10)));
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
