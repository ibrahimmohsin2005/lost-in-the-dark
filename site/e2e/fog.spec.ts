import { expect, test, type Page } from '@playwright/test';

declare const window: { look: unknown };

const open = async (page: Page) => {
  // The rise held at its end: the page's own picture is left alone.
  await page.goto('/?maze=81&tier=0&at=9000');
  await page.waitForFunction(() => window.look);
};

test('unseen ground near the border gives nothing away', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const [{ createStage }, { createWalls, RISE_MS }, { createFog }, { uniforms }, { decode }] = await Promise.all(
      ['/src/scene/stage.ts', '/src/scene/walls.ts', '/src/scene/fog.ts', '/src/scene/materials.ts', '/src/engine/grid.ts'].map(
        (path) => import(path),
      ),
    );
    const gallery = await (await fetch('./data/gallery.json')).json();
    const original = decode(gallery[39].code);
    // The same maze with every free cell within 4 of the border walled up.
    const shut = { ...original, cells: original.cells.slice() };
    let changed = 0;
    for (let r = 0; r < 30; r++)
      for (let c = 0; c < 40; c++)
        if ((c < 5 || c > 34 || r < 5 || r > 24) && shut.cells[r * 40 + c]) {
          shut.cells[r * 40 + c] = 0;
          changed++;
        }
    const picture = (maze: unknown) => {
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'position:fixed;inset:0;width:960px;height:540px';
      document.body.append(canvas);
      const stage = createStage(canvas);
      const walls = createWalls(maze);
      const fog = createFog();
      walls.seek(RISE_MS);
      stage.scene.add(walls.object, fog.object);
      uniforms.uFog.value = 1;
      uniforms.uTime.value = 0;
      stage.renderer.render(stage.scene, stage.camera);
      const gl = stage.renderer.getContext();
      const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      fog.dispose();
      walls.dispose();
      stage.dispose();
      canvas.remove();
      uniforms.uFog.value = 0;
      return pixels;
    };
    const [a, b] = [picture(original), picture(shut)];
    let differ = 0;
    let bright = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (Math.abs(a[i]! - b[i]!) > 1 || Math.abs(a[i + 1]! - b[i + 1]!) > 1 || Math.abs(a[i + 2]! - b[i + 2]!) > 1) differ++;
      if (a[i + 2]! > 12) bright++;
    }
    return { changed, differ, bright };
  });
  expect(result.changed).toBeGreaterThan(50);
  expect(result.bright).toBeGreaterThan(10_000); // there is a picture, and fog in it
  expect(result.differ).toBe(0);
});

test('the dust tier takes the mist sheet with it', async ({ page }) => {
  await open(page);
  const calls = await page.evaluate(async () => {
    const [{ createStage }, { createFog }] = await Promise.all(['/src/scene/stage.ts', '/src/scene/fog.ts'].map((path) => import(path)));
    const stage = createStage(Object.assign(document.createElement('canvas'), { width: 320, height: 180 }));
    const fog = createFog();
    stage.scene.add(fog.object);
    const out = [0, 1, 2, 4, 0].map((tier) => {
      stage.setTier(tier);
      stage.renderer.render(stage.scene, stage.camera);
      return stage.renderer.info.render.calls;
    });
    fog.dispose();
    stage.dispose();
    return out;
  });
  expect(calls).toEqual([2, 2, 1, 1, 2]); // table and mist sheet, then the table alone
});
