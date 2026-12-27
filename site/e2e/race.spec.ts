/** The live race in a real browser, with the real networks. */
import { expect, test, type Page } from '@playwright/test';
import { COLS, encode, ROWS } from '../src/engine/grid';

declare const window: any;

const watch = (page: Page) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const note = (page: Page) => page.getByTestId('note');
const runner = (page: Page, id: string) => page.getByTestId(`runner-${id}`);
const ranking = (page: Page) => page.getByTestId('ranking');

const choose = async (page: Page, id: number) => {
  await page.goto('/');
  await page
    .getByTestId('maze-card')
    .filter({ has: page.getByRole('button', { name: `Look at No. ${id}`, exact: true }) })
    .getByRole('button', { name: 'Race', exact: true })
    .click();
};
/** Waits until the race clock has begun to move. */
const running = (page: Page) => page.waitForFunction(() => window.raceDebug?.frame?.t > 0, undefined, { timeout: 60_000 });
const state = (page: Page): Promise<any> => page.evaluate(() => window.raceDebug.frame);
/** Presses a wall tool, unless it is already chosen. */
const pick = async (page: Page, name: string) => {
  if ((await button(page, name).getAttribute('aria-pressed')) !== 'true') await button(page, name).click();
};
/** A block on screen that nobody has seen any of. */
const unseen = (page: Page): Promise<[number, number]> =>
  page.evaluate(() => {
    const box = document.querySelector('#app > canvas')!.getBoundingClientRect();
    for (let r = 26; r > 1; r--)
      for (let c = 36; c > 1; c--) {
        const { x, y } = window.raceDebug.screenOf(c, r);
        const inside = x > box.left + 40 && x < box.right - 40 && y > box.top + 40 && y < box.bottom - 40;
        if (inside && [0, 1, 40, 41].every((d) => !window.raceDebug.found(r * 40 + c + d))) return [c, r] as [number, number];
      }
    throw new Error('everything on screen has been seen');
  });
/** Clicks the two-by-two block with top-left cell (c, r). */
const clickBlock = async (page: Page, c: number, r: number) => {
  const at = await page.evaluate(([c, r]) => window.raceDebug.screenOf(c, r), [c, r]);
  await page.mouse.click(at.x, at.y);
};

test('a race on the first map runs to its result, and can be run again', async ({ page }) => {
  const errors = watch(page);
  await choose(page, 1);
  await expect(page.getByTestId('maze-name')).toHaveText('Easy #1');
  await button(page, '4x').click();
  await running(page);
  await expect(ranking(page)).toBeVisible({ timeout: 80_000 });
  await expect(ranking(page).locator('li')).toHaveCount(4);
  await expect(ranking(page)).toContainText('Explored the maze');
  // The numbers on the result are the race's own.
  const last = await state(page);
  for (const r of last.robots) {
    const row = ranking(page).locator(`li[data-robot="${r.id}"]`);
    await expect(row).toContainText(r.end === 'explored' ? 'Complete' : `${Math.floor(r.share * 100 + 1e-6)}% explored`);
    if (r.end === 'explored') await expect(runner(page, r.id).locator('.share')).toHaveText('Done');
    // The word fits its card.
    expect(await runner(page, r.id).evaluate((card) => card.scrollWidth - card.clientWidth)).toBeLessThanOrEqual(0);
    await expect(row).toContainText(`${Math.round(r.distance / 16)} squares walked`);
  }
  // ... and pushes no name onto a second line: the cards stay one height.
  const heights = await Promise.all(last.robots.map((r: any) => runner(page, r.id).evaluate((card) => (card as HTMLElement).offsetHeight)));
  expect(new Set(heights).size).toBe(1);
  expect(await ranking(page).locator('li').evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.robot))).toEqual(last.ranking);

  await button(page, 'Race again').click();
  await running(page);
  await expect(ranking(page)).toBeHidden();
  await button(page, 'End race').click();
  await page.waitForTimeout(900); // until then a key is the race's, not the reveal's
  await page.keyboard.press('Escape'); // past the reveal
  await expect(ranking(page)).toContainText('Still exploring when the race ended');
  await page.getByRole('dialog').getByRole('button', { name: 'Edit maze' }).click();
  await page.waitForFunction(() => document.querySelector('.editor'));
  await expect(page.getByTestId('badge')).toHaveText('Easy #1');
  await expect(page.locator('.tag, .race-side, .race-view')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the loading hall shows each download and then races', async ({ page, context }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await context.route('**/large.onnx', async (route) => {
    await held;
    await route.continue();
  });
  await choose(page, 1);
  await expect(page.getByTestId('loading-ariadne')).toContainText('Ready');
  await expect(page.getByTestId('loading-large')).not.toContainText('Ready');
  await expect(page.locator('.tag')).toHaveCount(4);
  await expect(button(page, 'All maps')).toBeVisible();
  release();
  await running(page);
  await expect(page.locator('.loading-hall')).toHaveCount(0);
});

test('one network that cannot be fetched: the others race, and the screen says which is missing', async ({ page, context }) => {
  await context.route('**/hdplanner.onnx', (route) => route.abort());
  await choose(page, 1);
  await running(page);
  await expect(runner(page, 'hdplanner')).toContainText("HDPlanner couldn't load");
  await expect(page.locator('.tag')).toHaveCount(3);
  expect((await state(page)).robots.map((r: any) => r.id)).toEqual(['ariadne', 'large', 'ours']);
});

test('no network at all: an error with a Retry button, which works', async ({ page, context }) => {
  await context.route('**/*.onnx', (route) => route.abort());
  await choose(page, 1);
  await expect(page.getByText("The explorers couldn't load")).toBeVisible();
  await context.unroute('**/*.onnx');
  await button(page, 'Retry').click();
  await running(page);
  await expect(page.locator('.tag')).toHaveCount(4);
});

test('a model that stops working mid-race is named, and the others finish', async ({ page }) => {
  await choose(page, 1);
  await button(page, '4x').click();
  await running(page);
  await page.evaluate(() => window.raceDebug.breakModel('large'));
  await expect(runner(page, 'large')).toContainText('Large-Scale stopped working');
  await expect(ranking(page)).toBeVisible({ timeout: 80_000 });
  await expect(ranking(page).locator('li').last()).toContainText('Large-Scale stopped working');
  const last = await state(page);
  expect(last.robots.filter((r: any) => r.end !== 'error').every((r: any) => r.share > 0.9)).toBe(true);
  // The next race has all four again.
  await button(page, 'Race again').click();
  await running(page);
  await expect(runner(page, 'large')).toContainText('Exploring');
});

test('a failure card is not replaced by a result', async ({ page }) => {
  await choose(page, 1);
  await running(page);
  await page.evaluate(() => window.raceDebug.mute());
  const card = page.getByRole('dialog');
  await expect(card).toContainText('The race stopped responding', { timeout: 20_000 });
  await page.waitForTimeout(4000);
  await expect(card).toContainText('The race stopped responding');
  await expect(ranking(page)).toBeHidden();
});

test('a message the screen cannot take ends in the failure card', async ({ page }) => {
  await page.addInitScript(() => {
    const Real = Worker;
    window.Worker = class extends Real {
      set onmessage(to: any) {
        super.onmessage = (event: MessageEvent) => {
          // An explorer the screen has no figure for.
          if (window.spoilFrames && event.data.type === 'frame') event.data.robots.push({ ...event.data.robots[0], id: 'nobody' });
          to(event);
        };
      }
    };
  });
  await choose(page, 1);
  await running(page);
  await page.evaluate(() => (window.spoilFrames = true));
  await expect(page.getByRole('dialog')).toContainText('The race stopped unexpectedly', { timeout: 20_000 });
});

test('an explorer that only sees nowhere new to go is not marked as trapped', async ({ page }) => {
  await shutIn(page);
  const { robots } = await state(page);
  const waiting = robots.filter((r: any) => r.status === 'trapped');
  expect(waiting.some((r: any) => r.waiting === 'stopped')).toBe(true);
  const names: Record<string, string> = { ariadne: 'ARiADNE', large: 'Large-Scale', hdplanner: 'HDPlanner', ours: 'Ours' };
  for (const r of waiting) {
    const tag = page.locator('.tag').filter({ hasText: names[r.id] });
    if (r.waiting === 'stopped') await expect(tag).not.toContainText('TRAPPED');
    else await expect(tag).toContainText('TRAPPED');
  }
});

test('a hidden tab stops the race, and it takes up where it left off', async ({ page }) => {
  await choose(page, 81);
  await running(page);
  const hide = (hidden: boolean) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await hide(true);
  await page.waitForTimeout(200);
  const before = (await state(page)).t;
  await page.waitForTimeout(5000);
  expect((await state(page)).t - before).toBeLessThan(200);
  await hide(false);
  await page.waitForTimeout(500);
  const after = (await state(page)).t - before;
  expect(after).toBeGreaterThan(200);
  expect(after).toBeLessThan(900);
});

test('pause stops the clock; walls change by clicking, with plain refusals', async ({ page }) => {
  const errors = watch(page);
  await choose(page, 81);
  await running(page);
  await button(page, 'Pause').click();
  await page.waitForTimeout(300);
  const at = (await state(page)).t;
  await page.waitForTimeout(1000);
  expect((await state(page)).t).toBe(at);
  await button(page, 'Resume').click();

  // On an explorer.
  await button(page, 'Drop a wall').click();
  const [first] = (await state(page)).robots;
  await clickBlock(page, Math.floor(first.x / 16) - 1, Math.floor(first.y / 16) - 1);
  await expect(note(page)).toHaveText('Too close to an explorer.');
  // On ground nobody has seen: the same words whether or not anything changes there.
  await button(page, 'Smash a wall').click();
  const dark = await unseen(page);
  const done = "Done. The explorers won't know until they see it.";
  await clickBlock(page, ...dark);
  await expect(note(page)).toHaveText(done);
  await clickBlock(page, ...dark);
  await expect(note(page)).toHaveText(done);
  expect(errors).toEqual([]);
});

test('walls dropped one after another, as fast as they can be clicked, all count', async ({ page }) => {
  await choose(page, 81);
  await running(page);
  await pick(page, 'Drop a wall');
  // Five blocks of floor that nobody has seen, well apart.
  const blocks: [number, number][] = await page.evaluate(() => {
    const found: [number, number][] = [];
    const box = document.querySelector('#app > canvas')!.getBoundingClientRect();
    const { found: seen, truth, screenOf } = window.raceDebug;
    for (let r = 26; r > 1 && found.length < 5; r--)
      for (let c = 36; c > 1 && found.length < 5; c--) {
        const { x, y } = screenOf(c, r);
        const inside = x > box.left + 40 && x < box.right - 40 && y > box.top + 40 && y < box.bottom - 40;
        const cells = [0, 1, 40, 41].map((d) => r * 40 + c + d);
        if (inside && cells.every((i) => !seen(i) && truth[i] === 1) && found.every(([a, b]) => Math.abs(a - c) > 2 || Math.abs(b - r) > 2)) found.push([c, r]);
      }
    return found;
  });
  expect(blocks).toHaveLength(5);
  for (const block of blocks) await clickBlock(page, ...block);
  await expect
    .poll(() => page.evaluate((blocks) => blocks.filter(([c, r]) => window.raceDebug.truth[r! * 40 + c!] === 0).length, blocks))
    .toBe(5);
});

/** A passage out into a great hall, raced with that way shut at once. */
async function shutIn(page: Page) {
  const cells = new Uint8Array(COLS * ROWS);
  const open = (c0: number, c1: number, r0: number, r1: number) => {
    for (let r = r0; r <= r1; r++) cells.fill(1, r * COLS + c0, r * COLS + c1 + 1);
  };
  open(2, 13, 2, 3);
  open(14, 36, 2, 26);
  await page.goto('about:blank');
  await page.goto(`/#m=${encode({ cells, start: { c: 3, r: 2 } })}`);
  await page.getByRole('button', { name: 'Race!' }).click();
  await page.waitForFunction(() => window.raceDebug?.frame, undefined, { timeout: 60_000 });
  await pick(page, 'Drop a wall');
  await clickBlock(page, 8, 2);
  await expect(note(page)).toHaveText(/^(Wall dropped\.|Done\.)$/);
  await expect(page.getByTestId('banner')).toContainText('No explorer can go on', { timeout: 30_000 });
  await expect(runner(page, 'ariadne')).toContainText(/TRAPPED|Sees nowhere new to go/);
}

test('when everyone is trapped a countdown starts, and smashing a wall near them stops it', async ({ page }) => {
  await shutIn(page);
  await page.waitForTimeout(2100);
  await pick(page, 'Smash a wall');
  await clickBlock(page, 8, 2);
  await expect(page.getByTestId('banner')).toBeHidden();
  await expect(runner(page, 'ariadne')).toContainText('Exploring');
});

test('a countdown left alone ends the race', async ({ page }) => {
  await shutIn(page);
  await expect(ranking(page)).toBeVisible({ timeout: 40_000 });
  await expect(ranking(page)).toContainText(/Trapped behind walls|Gave up/);
});

/** Before the race screen is built: every frame from the first one on is looked at. */
const watchWalls = (page: Page) =>
  page.addInitScript(([cols, rows]) => {
    const seen = { samples: 0, inside: [] as unknown[] };
    window.seen = seen;
    let debug: any;
    Object.defineProperty(window, 'raceDebug', {
      configurable: true,
      get: () => debug,
      set(next) {
        debug = next;
        debug.sample = () => {
          if (!debug.frame) return;
          for (const p of debug.drawn()) {
            seen.samples++;
            const c = Math.floor(p.x + cols! / 2);
            const r = Math.floor(p.z + rows! / 2);
            if (debug.truth[r * cols! + c] !== 1 && seen.inside.length < 50) seen.inside.push({ ...p, c, r });
          }
        };
      },
    });
  }, [COLS, ROWS]);

test('the wall watch sees a figure that is drawn off its place', async ({ page }) => {
  await watchWalls(page);
  await choose(page, 81);
  await running(page);
  expect((await page.evaluate(() => window.seen.inside)).length).toBe(0);
  // Standing still, so the figure stays where the offset puts it.
  await button(page, 'Pause').click();
  await page.waitForTimeout(1000);
  // Off by just enough to put the first figure in the middle of a wall.
  await page.evaluate(([cols, rows]) => {
    // Where the race has it: the figure is drawn there, or a step aside of others.
    const [at] = window.raceDebug.frame.robots;
    const p = { x: at.x / 16 - cols! / 2, z: at.y / 16 - rows! / 2 };
    let best = { x: 0, y: 0, far: Infinity };
    window.raceDebug.truth.forEach((floor: number, i: number) => {
      const x = (i % cols!) + 0.5 - cols! / 2 - p.x;
      const y = Math.floor(i / cols!) + 0.5 - rows! / 2 - p.z;
      if (!floor && Math.hypot(x, y) < best.far) best = { x, y, far: Math.hypot(x, y) };
    });
    Object.assign(window.raceDebug.offset, { x: best.x * 16, y: best.y * 16 });
  }, [COLS, ROWS]);
  await page.waitForTimeout(1500);
  expect((await page.evaluate(() => window.seen.inside)).length).toBeGreaterThan(0);
});

for (const id of [81, 120]) {
  test(`maze ${id}: with walls changing round them, nobody is ever drawn inside a wall`, async ({ page }) => {
    const errors = watch(page);
    await watchWalls(page);
    await choose(page, id);
    await running(page);
    await button(page, '4x').click();

    let changes = 0;
    // Until the race is over: its reveal then locks the tools.
    for (let i = 0; i < 24 && !(await state(page)).done; i++) {
      const robots = (await state(page)).robots;
      const r = robots[i % robots.length];
      const kind = i % 4 === 3 ? 'Smash a wall' : 'Drop a wall';
      await pick(page, kind);
      // Beside an explorer, on the side that changes with each try.
      const [dc, dr] = [[2, -1], [-4, -1], [-1, 2], [-1, -4]][i % 4]!;
      await clickBlock(page, Math.floor(r.x / 16) + dc!, Math.floor(r.y / 16) + dr!);
      await page.waitForTimeout(1200);
      if (/dropped|smashed|^Done/.test(await note(page).innerText())) changes++;
    }
    const seen = await page.evaluate(() => window.seen);
    expect(changes).toBeGreaterThan(3);
    expect(seen.samples).toBeGreaterThan(1000);
    expect(seen.inside).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('each explorer shows where it is heading, and stops when the race does', async ({ page }) => {
  await choose(page, 81);
  await running(page);
  await button(page, 'Pause').click();
  await page.waitForTimeout(800);
  const { marks, robots } = await page.evaluate(() => ({ marks: window.raceDebug.headings(), robots: window.raceDebug.frame.robots }));
  expect(robots.filter((r: any) => r.target).length).toBeGreaterThan(0);
  for (const r of robots) {
    const mark = marks.find((m: any) => m.id === r.id);
    expect(mark.shown).toBe(!!r.target);
    if (!r.target) continue;
    expect(mark.x).toBeCloseTo(r.target.x / 16 - COLS / 2, 3);
    expect(mark.z).toBeCloseTo(r.target.y / 16 - ROWS / 2, 3);
  }
  await button(page, 'End race').click();
  await expect.poll(() => page.evaluate(() => window.raceDebug.headings().some((m: any) => m.shown))).toBe(false);
});

test('the goal is said at the start, and the result names who won', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Four explorers race to map all of it in the dark.')).toBeVisible();
  await choose(page, 1);
  await running(page);
  await page.waitForTimeout(2000);
  await expect(page.getByTestId('banner')).toHaveText('Whoever maps the whole maze with the least walking wins');
  await expect(page.getByTestId('banner')).toBeHidden({ timeout: 6000 });
  await button(page, '4x').click();
  await expect(ranking(page)).toBeVisible({ timeout: 80_000 });
  const names: Record<string, string> = { ariadne: 'ARiADNE', large: 'Large-Scale', hdplanner: 'HDPlanner', ours: 'Ours' };
  const last = await state(page);
  const winner = last.robots.find((r: any) => r.id === last.ranking[0]);
  expect(winner.end).toBe('explored');
  await expect(page.getByRole('dialog').getByRole('heading', { level: 2 })).toHaveText(`${names[winner.id]} mapped it with the least walking`);
});

test('the statistics shown are the record of the race just run', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await choose(page, 1);
  await button(page, '4x').click();
  await running(page);
  await pick(page, 'Drop a wall');
  await clickBlock(page, ...(await unseen(page)));
  await expect(ranking(page)).toBeVisible({ timeout: 80_000 });
  await expect(page.getByRole('dialog')).toContainText('One race on one maze, not the paper benchmark.');
  await button(page, 'Full stats').click();
  const table = page.getByTestId('stats');
  await expect(table).toBeVisible();
  const { robots, timings } = await page.evaluate(() => ({ robots: window.raceDebug.frame.robots, timings: window.raceDebug.timings }));
  const columns = await table.locator('thead th[data-robot]').evaluateAll((heads) => heads.map((h) => (h as HTMLElement).dataset.robot!));
  const cells = (label: string) => table.locator('tbody tr').filter({ hasText: label }).locator('td').allInnerTexts();
  const each = (value: (r: any) => string) => columns.map((id) => value(robots.find((r: any) => r.id === id)));
  const squares = (px: number) => String(Math.round(px / 16));
  const time = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
  expect(await cells('Maze mapped')).toEqual(each((r) => (r.share >= 1 ? '100%' : `${(Math.floor(r.share * 1000 + 1e-6) / 10).toFixed(1)}%`)));
  await expect(page.getByRole('dialog')).toContainText('Complete means less than about one square is still unseen.');
  expect(await cells('Squares walked to reach 90%')).toEqual(each((r) => (r.at90 === null ? 'not reached' : squares(r.at90))));
  expect((await cells('Squares walked')).slice(0, 4)).toEqual(each((r) => squares(r.distance)));
  expect(await cells('Time to finish')).toEqual(each((r) => (r.finishedAt === null ? 'not finished' : time(r.finishedAt))));
  expect(await cells('Floor mapped per square walked')).toEqual(each((r) => (r.area / 256 / (r.distance / 16)).toFixed(1)));
  expect(await cells('Decisions made')).toEqual(each((r) => String(timings[r.id].acted)));
  expect(await cells('Time per decision')).toEqual(each((r) => `${Math.round(timings[r.id].total / timings[r.id].count)} ms`));
  expect(await cells('Turned back by a dropped wall')).toEqual(each((r) => String(r.turnedBack)));
  // The curve ends where the explorer did.
  for (const r of robots) expect(r.curve.at(-1)).toEqual([r.distance, r.share]);
  await expect(page.locator('.chart polyline.line')).toHaveCount(4);
  await expect(page.getByRole('dialog')).toContainText('The audience used the wall tools once in this race.');
  await expect(page.getByRole('dialog')).toContainText('not the paper benchmark');
  await page.locator('.chart').hover({ position: { x: 200, y: 100 } });
  await expect(page.getByTestId('chart-read')).toContainText('squares walked: ');
  // It fits a small laptop without scrolling.
  expect(await page.getByRole('dialog').evaluate((card) => card.scrollHeight - card.clientHeight)).toBeLessThanOrEqual(1);
});
