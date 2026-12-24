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
        if (inside && [0, 1, 40, 41].every((d) => window.raceDebug.known[r * 40 + c + d] === 0)) return [c, r] as [number, number];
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
  await expect(ranking(page).locator('li')).toHaveCount(3);
  await expect(ranking(page)).toContainText('explored');
  // The numbers on the result are the race's own.
  const last = await state(page);
  for (const r of last.robots) {
    const row = ranking(page).locator(`li[data-robot="${r.id}"]`);
    await expect(row).toContainText(`${Math.floor(r.share * 100 + 1e-6)}% explored`);
    await expect(row).toContainText(`${Math.round(r.distance / 16)} squares walked`);
  }
  expect(await ranking(page).locator('li').evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.robot))).toEqual(last.ranking);

  await button(page, 'Race again').click();
  await running(page);
  await expect(ranking(page)).toBeHidden();
  await button(page, 'End race').click();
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
  await expect(page.locator('.tag')).toHaveCount(3);
  release();
  await running(page);
  await expect(page.locator('.loading-hall')).toHaveCount(0);
});

test('one network that cannot be fetched: the other two race, and the screen says which is missing', async ({ page, context }) => {
  await context.route('**/hdplanner.onnx', (route) => route.abort());
  await choose(page, 1);
  await running(page);
  await expect(runner(page, 'hdplanner')).toContainText("HDPlanner couldn't load");
  await expect(page.locator('.tag')).toHaveCount(2);
  expect((await state(page)).robots.map((r: any) => r.id)).toEqual(['ariadne', 'large']);
});

test('no network at all: an error with a Retry button, which works', async ({ page, context }) => {
  await context.route('**/*.onnx', (route) => route.abort());
  await choose(page, 1);
  await expect(page.getByText("The explorers couldn't load")).toBeVisible();
  await context.unroute('**/*.onnx');
  await button(page, 'Retry').click();
  await running(page);
  await expect(page.locator('.tag')).toHaveCount(3);
});

test('a model that stops working mid-race is named, and the other two finish', async ({ page }) => {
  await choose(page, 1);
  await button(page, '4x').click();
  await running(page);
  await page.evaluate(() => window.raceDebug.breakModel('large'));
  await expect(runner(page, 'large')).toContainText('Large-Scale stopped working');
  await expect(ranking(page)).toBeVisible({ timeout: 80_000 });
  await expect(ranking(page).locator('li').last()).toContainText('Large-Scale stopped working');
  const last = await state(page);
  expect(last.robots.filter((r: any) => r.end !== 'error').every((r: any) => r.share > 0.9)).toBe(true);
  // The next race has all three again.
  await button(page, 'Race again').click();
  await running(page);
  await expect(runner(page, 'large')).toContainText('Exploring');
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
  await clickBlock(page, ...dark);
  await expect(note(page)).toHaveText('Wall smashed.');
  await clickBlock(page, ...dark);
  await expect(note(page)).toHaveText('Wait 2 seconds.');
  await page.waitForTimeout(2200);
  await clickBlock(page, ...dark);
  await expect(note(page)).toHaveText('Wall smashed.');
  expect(errors).toEqual([]);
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
  await expect(note(page)).toHaveText('Wall dropped.');
  await expect(page.getByTestId('banner')).toContainText('trapped', { timeout: 30_000 });
  await expect(runner(page, 'ariadne')).toContainText('TRAPPED');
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

for (const id of [81, 120]) {
  test(`maze ${id}: with walls changing round them, nobody is ever drawn inside a wall`, async ({ page }) => {
    const errors = watch(page);
    await choose(page, id);
    await running(page);
    await button(page, '4x').click();
    await page.evaluate(([cols, rows]) => {
      const seen = { samples: 0, inside: [] as unknown[] };
      window.seen = seen;
      window.raceDebug.sample = () => {
        for (const p of window.raceDebug.drawn()) {
          seen.samples++;
          const c = Math.floor(p.x + cols! / 2);
          const r = Math.floor(p.z + rows! / 2);
          if (window.raceDebug.truth[r * cols! + c] !== 1) seen.inside.push({ ...p, c, r });
        }
      };
    }, [COLS, ROWS]);

    let changes = 0;
    for (let i = 0; i < 24 && !(await ranking(page).isVisible()); i++) {
      const robots = (await state(page)).robots;
      const r = robots[i % robots.length];
      const kind = i % 4 === 3 ? 'Smash a wall' : 'Drop a wall';
      await pick(page, kind);
      // Beside an explorer, on the side that changes with each try.
      const [dc, dr] = [[2, -1], [-4, -1], [-1, 2], [-1, -4]][i % 4]!;
      await clickBlock(page, Math.floor(r.x / 16) + dc!, Math.floor(r.y / 16) + dr!);
      await page.waitForTimeout(1200);
      if (/dropped|smashed/.test(await note(page).innerText())) changes++;
    }
    const seen = await page.evaluate(() => window.seen);
    expect(changes).toBeGreaterThan(3);
    expect(seen.samples).toBeGreaterThan(1000);
    expect(seen.inside).toEqual([]);
    expect(errors).toEqual([]);
  });
}
