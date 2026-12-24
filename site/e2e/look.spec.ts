import { expect, test } from '@playwright/test';

// SHOTS=<folder> also saves mid-rise, lights-on and lights-out pictures of three mazes.
const shots = process.env.SHOTS;

type Look = { risen: boolean; drawCalls(): number; tier(): number };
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

// These need a real WebGL context, so they run against the dev server's modules.
const open = async (page: import('@playwright/test').Page, query: string) => {
  await page.goto(`/?maze=81&${query}`);
  await page.waitForFunction(() => window.look);
};

test('walls added after a downgrade get no mirror', async ({ page }) => {
  await open(page, 'tier=0&at=9000');
  const calls = await page.evaluate(async () => {
    const [{ createStage }, { createWalls, RISE_MS }, { decode }] = await Promise.all(
      ['/src/scene/stage.ts', '/src/scene/walls.ts', '/src/engine/grid.ts'].map((path) => import(path)),
    );
    const gallery = await (await fetch('./data/gallery.json')).json();
    const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
    const stage = createStage(canvas);
    const count = () => (stage.renderer.render(stage.scene, stage.camera), stage.renderer.info.render.calls);
    const out: number[] = [];
    for (const tier of [1, 0]) {
      stage.setTier(tier);
      const walls = createWalls(decode(gallery[80].code));
      walls.seek(RISE_MS);
      stage.scene.add(walls.object);
      out.push(count());
      stage.scene.remove(walls.object);
    }
    stage.dispose();
    return out;
  });
  expect(calls).toEqual([2, 3]); // table and walls, then the mirror as well
});

test('disposed walls leave nothing behind', async ({ page }) => {
  await open(page, 'tier=0&at=9000');
  const memory = await page.evaluate(async () => {
    const [{ createStage }, { createWalls, RISE_MS }, { decode }] = await Promise.all(
      ['/src/scene/stage.ts', '/src/scene/walls.ts', '/src/engine/grid.ts'].map((path) => import(path)),
    );
    const gallery = await (await fetch('./data/gallery.json')).json();
    const stage = createStage(Object.assign(document.createElement('canvas'), { width: 320, height: 180 }));
    stage.renderer.render(stage.scene, stage.camera);
    const before = { ...stage.renderer.info.memory };
    for (let i = 0; i < 20; i++) {
      const walls = createWalls(decode(gallery[i * 6].code));
      walls.seek(RISE_MS);
      stage.scene.add(walls.object);
      stage.renderer.render(stage.scene, stage.camera);
      walls.dispose();
    }
    stage.renderer.render(stage.scene, stage.camera);
    const after = { ...stage.renderer.info.memory };
    stage.dispose();
    return { before, after };
  });
  expect(memory.after).toEqual(memory.before);
});

test('nonsense in the URL is ignored', async ({ page }) => {
  await open(page, 'at=soon&tier=9');
  await page.waitForFunction(() => window.look.risen, undefined, { timeout: 30_000 });
  expect([0, 1, 2, 3, 4]).toContain(await page.evaluate(() => window.look.tier()));
});
