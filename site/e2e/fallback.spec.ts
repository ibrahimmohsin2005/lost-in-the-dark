import { expect, test } from '@playwright/test';

type Look = { risen: boolean; drawCalls(): number };
declare const window: { look: Look; lose: WEBGL_lose_context };

test('a lost graphics context shows a message, then the picture comes back', async ({ page }, info) => {
  const crashes: string[] = [];
  page.on('pageerror', (e) => crashes.push(e.message));
  await page.goto('/?maze=81&tier=0&t=10');
  await page.waitForFunction(() => window.look?.risen);
  await page.waitForTimeout(800);
  const before = await page.screenshot();
  await page.evaluate(() => {
    const gl = document.querySelector('canvas')!.getContext('webgl2')!;
    window.lose = gl.getExtension('WEBGL_lose_context')!;
    window.lose.loseContext();
  });
  await expect(page.locator('#findings')).toBeVisible();
  await page.evaluate(() => window.lose.restoreContext());
  await expect(page.locator('.notice')).toHaveCount(0);
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => window.look.drawCalls())).toBeGreaterThan(20);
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

test('the look test is labelled, runs within its draw budget and takes a placed robot', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?maze=41&tier=0&t=5');
  await page.waitForFunction(() => window.look?.risen);
  await expect(page.getByText('LOOK TEST, NOT A LIVE RACE', { exact: true })).toBeVisible();
  await expect(page.locator('.hud .fps')).toHaveText(/^\d+ fps$/);
  await expect(page.locator('.hud .gpu')).not.toBeEmpty();
  for (const key of ['3', 'x', 's']) await page.keyboard.press(key);
  await page.mouse.click(1000, 350);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.look.drawCalls())).toBeLessThan(60);
  expect(errors).toEqual([]);
});
