import { expect, test, type Page } from '@playwright/test';

type Info = { calls: number; triangles: number; tier: number; longest: Record<string, number> };
declare const window: any;

const watch = (page: Page) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
};
const open = async (page: Page, query: string) => {
  await page.goto(`/?${query}`);
  await page.waitForFunction(() => window.done, undefined, { timeout: 60_000 });
};

for (const [name, query, label] of [
  ['wide', 'style=1&maze=81&view=wide', 'LOOK TEST, NOT A LIVE RACE'],
  ['close', 'style=1&maze=101&view=close', 'LOOK TEST, NOT A LIVE RACE'],
  ['lit', 'style=1&maze=120&view=lit', 'LOOK TEST, NOT A LIVE RACE'],
  ['preview', 'maze=81', 'PREVIEW, NOT A LIVE RACE'],
] as const)
  test(`the ${name} view is labelled, draws cleanly and within budget`, async ({ page }, info) => {
    const errors = watch(page);
    await open(page, `${query}&tier=0`);
    await page.waitForTimeout(500);
    await expect(page.getByText(label, { exact: true })).toBeVisible();
    await expect(page.locator('.tag')).toHaveCount(4);
    const i: Info = await page.evaluate(() => window.info());
    expect(i.calls).toBeGreaterThan(20);
    expect(i.calls).toBeLessThan(150);
    await page.screenshot({ path: info.outputPath(`${name}.png`) });
    expect(errors).toEqual([]);
  });

test('the lower tiers still draw the dungeon, and nonsense in the URL is ignored', async ({ page }) => {
  const errors = watch(page);
  await open(page, 'maze=81&tier=0');
  const top: Info = await page.evaluate(() => window.info());
  await open(page, 'maze=81&tier=4');
  await page.waitForTimeout(500);
  const low: Info = await page.evaluate(() => window.info());
  expect(low.tier).toBe(4);
  expect(low.calls).toBeLessThan(top.calls);
  expect(low.triangles).toBeGreaterThan(top.triangles * 0.8);
  await open(page, 'maze=nine&tier=9');
  expect([0, 1, 2, 3, 4]).toContain(await page.evaluate(() => window.info().tier));
  expect(errors).toEqual([]);
});

test('the scripted walk reveals ground, adds a wall and takes one away', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = watch(page);
  await open(page, 'demo=1&maze=81&tier=0&fps=1');
  await expect(page.getByText('SCRIPTED TEST, NOT A LIVE RACE', { exact: true })).toBeVisible();
  const known = () => page.evaluate(() => window.dungeon.walls.built.filter((v: number) => v).length);
  const before = await known();
  await page.waitForFunction(() => window.walk.events.removed, undefined, { timeout: 120_000 });
  await page.waitForTimeout(1500);
  expect(await known()).toBeGreaterThan(before + 80);
  const { added, removed } = await page.evaluate(() => window.walk.events);
  expect(added).toHaveLength(2);
  expect(removed).toHaveLength(2);
  // The added wall stands in what the scene built, unless it was taken away again.
  const built = await page.evaluate(([c, r]) => window.dungeon.walls.built[r * 40 + c], added);
  if (`${added}` !== `${removed}`) expect(built).toBe(2);
  // The removed wall is gone from what stands, whoever else remembers it.
  // An explorer may take a second or two to come in sight of it.
  const gone = () => page.evaluate(
    ([c, r]) => ({ built: window.dungeon.walls.built[r * 40 + c], faces: window.dungeon.walls.plan.faces.filter((f: any) => f.cell === r * 40 + c).length }),
    removed,
  );
  await expect.poll(gone, { timeout: 15_000 }).toEqual({ built: 1, faces: 0 });
  expect((await page.evaluate(() => window.info())).calls).toBeLessThan(150);
  expect(errors).toEqual([]);
});

test('at 30 frames a second no explorer outruns its own light', async ({ page }) => {
  // The real page, told that exactly a thirtieth of a second passes between frames:
  // what a 30 fps machine sees, however busy the one running the test is.
  await page.addInitScript(() => {
    const frame = window.requestAnimationFrame.bind(window);
    let count = 0;
    let real = -1;
    window.requestAnimationFrame = (cb) =>
      frame((t) => {
        // Callbacks of one real frame share one tick of the clock.
        if (t !== real) count++;
        real = t;
        cb((count * 1000) / 30);
      });
  });
  await open(page, 'demo=1&maze=81&tier=0');
  const out = await page.evaluate(async () => {
    const next = () => new Promise((done) => window.requestAnimationFrame(done));
    for (let i = 0; i < 30; i++) await next();
    const from = window.walk.clock;
    let worst = 0;
    for (let i = 0; i < 300; i++) {
      await next();
      worst = Math.max(worst, window.dungeon.lightLag());
    }
    return { worst, step: (window.walk.clock - from) / 300 };
  });
  console.log(`light lag at 30 fps: ${out.worst.toFixed(3)} cells`);
  // Ten seconds of the walk went by, at the pace asked for.
  expect(out.step).toBeCloseTo(1 / 30, 3);
  expect(out.worst).toBeLessThan(0.5);
});

test('a change of tier leaves the camera on its way', async ({ page }) => {
  await open(page, 'style=1&maze=81&tier=0');
  await page.evaluate(HARNESS);
  const moved = await page.evaluate(async () => {
    const h = window.harness;
    const { dungeon } = h.build(h.decode(h.gallery[80].code));
    await h.frames(2);
    const at = (x: number) => [-3, 3].flatMap((dx) => [-3, 3].map((z) => h.stage.camera.position.clone().set(x + dx, 0, z)));
    h.stage.frame({ points: at(-12), elevation: 58, azimuth: 0, fill: 0.9 });
    h.stage.frame({ points: at(12), elevation: 58, azimuth: 0, fill: 0.9 }, true);
    const before = h.stage.camera.position.x;
    h.stage.setTier(1);
    const after = h.stage.camera.position.x;
    dungeon.dispose();
    return after - before;
  });
  expect(moved).toBe(0);
});

test('every explorer burns at its flame node, turns red when stuck, and does not slide', async ({ page }) => {
  await open(page, 'style=1&maze=101&view=close&tier=0');
  const all = await page.evaluate(() =>
    window.dungeon.robots.map((robot: any) => {
      const at = (name: string) => {
        const o = robot.object.getObjectByName(name);
        o.updateWorldMatrix(true, false);
        return { x: o.matrixWorld.elements[12], y: o.matrixWorld.elements[13], z: o.matrixWorld.elements[14] };
      };
      // Walk in a straight line at race speed and follow one foot.
      let x = 300;
      const feet: { x: number; y: number }[] = [];
      for (let i = 0; i < 300; i++) {
        x += (2.6 * 16) / 60;
        robot.setPose(x, 200, 0);
        robot.update(1 / 60);
        if (i > 60) feet.push(at('footL'));
      }
      const node = at('flame');
      const gap = Math.hypot(robot.flame.x - node.x, robot.flame.z - node.z);
      const above = robot.flame.y - node.y;
      // Planted: within 4 mm of the lowest that figure's foot gets.
      const ground = Math.min(...feet.map((f) => f.y)) + 0.004;
      const spans: number[] = [];
      let planted: number[] = [];
      for (const foot of feet) {
        if (foot.y < ground) planted.push(foot.x);
        else {
          if (planted.length > 8) spans.push(Math.max(...planted) - Math.min(...planted));
          planted = [];
        }
      }
      const ok = robot.fire(1).colour.getHexString();
      robot.setState('stuck');
      return { gap, above, spans, ok, stuck: robot.fire(1).colour.getHexString() };
    }),
  );
  expect(all.map((r: any) => r.ok)).toEqual(['35d6ff', 'ffb02e', 'a974ff', 'a6f24b']);
  for (const r of all as any[]) {
    expect(r.gap).toBeLessThan(0.01);
    expect(r.above).toBeGreaterThan(0);
    expect(r.above).toBeLessThan(0.06);
    expect(r.spans.length).toBeGreaterThan(1);
    // A stance covers around 0.45 cells of ground; the planted foot stays within a tenth of that.
    for (const span of r.spans) expect(span).toBeLessThan(0.05);
    expect(r.stuck).toBe('ff3b3b');
  }
});

/** Builds a dungeon from what one explorer at the start of a maze senses, in a page of our own. */
const HARNESS = async () => {
  const paths = ['/src/scene/stage.ts', '/src/scene/dungeon.ts', '/src/scene/robots.ts', '/src/dungeon/assets.ts', '/src/demo/sense.ts', '/src/engine/grid.ts'];
  const [{ createStage }, { createDungeon }, { loadCast }, { loadAssets }, sense, { decode }] = await Promise.all(paths.map((p) => import(/* @vite-ignore */ p)));
  const gallery = await (await fetch('./data/gallery.json')).json();
  document.body.innerHTML = '';
  const host = document.body.appendChild(document.createElement('div'));
  const canvas = host.appendChild(document.createElement('canvas'));
  canvas.style.cssText = 'width:960px;height:540px';
  const stage = createStage(canvas);
  const [assets, cast] = await Promise.all([loadAssets(8), loadCast()]);
  const frames = (n: number) => new Promise<void>((done) => stage.onDraw(() => --n === 0 && done()));
  const build = (maze: any) => {
    const dungeon = createDungeon({ stage, assets, cast, host });
    const here = { x: (maze.start.c + 1) * 16, y: (maze.start.r + 1) * 16 };
    const s = sense.createSense(1);
    s.look(maze, [here]);
    dungeon.fog.setKnown(0, s.known[0]);
    dungeon.robots.forEach((r: any) => r.setPose(here.x, here.y, 0));
    dungeon.settle();
    return { dungeon, known: s.known[0] };
  };
  window.harness = { stage, build, frames, gallery, decode };
};

test('two mazes that differ only in unseen cells look exactly alike', async ({ page }) => {
  const errors = watch(page);
  // A held page, so nothing else is moving the shared clock.
  await open(page, 'style=1&maze=81&tier=0');
  await page.evaluate(HARNESS);
  const picture = async (other: boolean) => {
    const data = await page.evaluate(async (other) => {
      const h = window.harness;
      const maze = h.decode(h.gallery[80].code);
      if (other) {
        const first = h.build(maze);
        first.dungeon.dispose();
        let changed = 0;
        for (let r = 1; r < 29; r++)
          for (let c = 1; c < 39; c++)
            if (!first.known[r * 40 + c]) {
              maze.cells[r * 40 + c] ^= 1;
              changed++;
            }
        if (changed < 500) throw new Error('nothing differs');
      }
      h.shown?.dispose();
      h.shown = h.build(maze).dungeon;
      await h.frames(3);
      const geometry: number[] = [];
      h.stage.scene.traverse((o: any) => {
        const p = o.geometry?.getAttribute('position');
        if (!p) return;
        const used = o.isInstancedMesh ? o.instanceMatrix.array.slice(0, o.count * 16) : p.array.slice(0, Math.min(p.count, o.geometry.drawRange.count) * 3);
        geometry.push(used.reduce((s: number, v: number, i: number) => s + v * ((i % 97) + 1), o.count ?? 0));
      });
      return geometry;
    }, other);
    return { geometry: data, pixels: await page.locator('canvas').screenshot() };
  };
  const a = await picture(false);
  const b = await picture(true);
  expect(b.geometry).toEqual(a.geometry);
  expect(b.pixels.equals(a.pixels)).toBe(true);
  expect(errors).toEqual([]);
});

test('a disposed dungeon leaves nothing behind', async ({ page }) => {
  // A held page, so nothing else is moving the shared clock.
  await open(page, 'style=1&maze=81&tier=0');
  await page.evaluate(HARNESS);
  const memory = await page.evaluate(async () => {
    const h = window.harness;
    const count = async (id: number) => {
      const { dungeon } = h.build(h.decode(h.gallery[id].code));
      await h.frames(2);
      dungeon.dispose();
      await h.frames(2);
      return { ...h.stage.renderer.info.memory };
    };
    const first = await count(80);
    for (const id of [0, 40, 100, 119]) await count(id);
    return { first, last: await count(80) };
  });
  expect(memory.last.geometries).toBeLessThanOrEqual(memory.first.geometries);
  expect(memory.last.textures).toBeLessThanOrEqual(memory.first.textures);
});

test('an asset that will not load is said in words, not a blank page', async ({ page }) => {
  await page.route('**/characters/knight.glb', (route) => route.abort());
  await page.goto('/?maze=81');
  await expect(page.getByRole('heading', { name: "The dungeon didn't load. Check the connection and reload." })).toBeVisible();
});
