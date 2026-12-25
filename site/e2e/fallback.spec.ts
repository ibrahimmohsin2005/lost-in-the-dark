import { expect, test } from '@playwright/test';

declare const window: { done: boolean; info(): { calls: number }; lose: WEBGL_lose_context };

test('a lost graphics context shows a message, then the picture comes back', async ({ page }, info) => {
  const crashes: string[] = [];
  page.on('pageerror', (e) => crashes.push(e.message));
  await page.goto('/?maze=81&tier=0&style=1');
  await page.waitForFunction(() => window.done);
  await page.waitForTimeout(800);
  const before = await page.screenshot();
  await page.evaluate(() => {
    const gl = document.querySelector('canvas')!.getContext('webgl2')!;
    window.lose = gl.getExtension('WEBGL_lose_context')!;
    window.lose.loseContext();
  });
  await expect(page.locator('#findings')).toBeVisible();
  // Timing from the overlay starts a worker of its own, which must go when the picture returns.
  await page.getByRole('button', { name: 'Measure on this PC' }).click();
  await expect.poll(() => page.workers().length).toBe(1);
  await page.evaluate(() => window.lose.restoreContext());
  await expect(page.locator('.notice')).toHaveCount(0);
  await expect.poll(() => page.workers().length).toBe(0);
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => window.info().calls)).toBeGreaterThan(20);
  const after = await page.screenshot({ path: info.outputPath('restored.png') });
  // The same picture as before the loss; the mist will have drifted a little.
  const change = await page.evaluate(
    async (shots) => {
      const [a, b] = await Promise.all(
        shots.map(async (data) => {
          const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
          const draw = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
          draw.drawImage(image, 0, 0);
          return draw.getImageData(0, 0, image.width, image.height).data;
        }),
      );
      let total = 0;
      let far = 0;
      for (let i = 0; i < a!.length; i += 4) {
        const d = Math.max(Math.abs(a![i]! - b![i]!), Math.abs(a![i + 1]! - b![i + 1]!), Math.abs(a![i + 2]! - b![i + 2]!));
        total += d;
        if (d > 24) far++;
      }
      return { mean: total / (a!.length / 4), far: far / (a!.length / 4) };
    },
    [before.toString('base64'), after.toString('base64')],
  );
  expect(change.mean).toBeLessThan(2);
  expect(change.far).toBeLessThan(0.005);
  expect(crashes).toEqual([]);
});
