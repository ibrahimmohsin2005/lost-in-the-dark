import { expect, test } from '@playwright/test';

// SHOTS=<folder> also saves mid-rise, lights-on and lights-out pictures of three mazes.
const shots = process.env.SHOTS;

type Look = { risen: boolean; drawCalls(): number };
declare const window: { look: Look };

for (const maze of shots ? [1, 41, 81] : [81]) {
  test(`maze ${maze} rises without errors`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(e.message));
    const shot = (name: string) =>
      page.screenshot({ path: shots ? `${shots}/task2-${maze}-${name}.png` : info.outputPath(`${name}.png`) });

    // tier=0 stops the software renderer's frame rate from changing the picture.
    if (shots) {
      for (const [name, at] of [['chalk', 650], ['mid-rise', 1200], ['lit', 3300]] as const) {
        await page.goto(`/?look=1&maze=${maze}&tier=0&at=${at}`);
        await page.waitForFunction(() => window.look);
        await page.waitForTimeout(600);
        await shot(name);
      }
    }
    await page.goto(`/?look=1&maze=${maze}&tier=0`);
    await page.waitForFunction(() => window.look?.risen, undefined, { timeout: 60_000 });
    await page.waitForTimeout(300);
    await shot('dark');
    expect(await page.evaluate(() => window.look.drawCalls())).toBeLessThan(60);
    expect(errors).toEqual([]);
  });
}
