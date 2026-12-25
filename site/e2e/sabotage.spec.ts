/** Dropping and smashing walls in a live race: what the audience sees. */
import { expect, test, type Page } from '@playwright/test';

declare const window: any;

const watch = (page: Page) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const race = async (page: Page, id: number) => {
  await page.goto('/');
  await page
    .getByTestId('maze-card')
    .filter({ has: page.getByRole('button', { name: `Look at No. ${id}`, exact: true }) })
    .getByRole('button', { name: 'Race', exact: true })
    .click();
  await page.waitForFunction(() => window.raceDebug?.frame?.t > 1500, undefined, { timeout: 60_000 });
};
const effects = (page: Page): Promise<any> => page.evaluate(() => window.raceDebug.effects());
const screenOf = (page: Page, c: number, r: number): Promise<{ x: number; y: number }> => page.evaluate(([c, r]) => window.raceDebug.screenOf(c, r), [c, r]);

/**
 * A block of floor (1) or wall (2) that has been seen, on screen, where a drop is
 * allowed and as near an explorer as that lets it be.
 */
const seenBlock = (page: Page, value: 1 | 2): Promise<[number, number]> =>
  page.evaluate((value) => {
    const { known, screenOf, frame } = window.raceDebug;
    const box = document.querySelector('#app > canvas')!.getBoundingClientRect();
    let best: [number, number] | undefined;
    let nearest = Infinity;
    for (let r = 1; r < 28; r++)
      for (let c = 1; c < 38; c++) {
        if (![0, 1, 40, 41].every((d) => known[r * 40 + c + d] === value)) continue;
        const gap = Math.min(...frame.robots.map((q: any) => Math.hypot(q.x / 16 - c - 1, q.y / 16 - r - 1)));
        const at = screenOf(c, r);
        if (gap < 2.6 || gap >= nearest || at.x < box.left + 30 || at.x > box.right - 30 || at.y < box.top + 30 || at.y > box.bottom - 30) continue;
        [best, nearest] = [[c, r], gap];
      }
    if (!best) throw new Error('no such block has been seen');
    return best;
  }, value);
/** Clicks a block and returns once the screen has had the edit. */
const edit = async (page: Page, c: number, r: number) => {
  const at = await screenOf(page, c, r);
  await page.mouse.click(at.x, at.y);
};

test('a dropped wall falls, strikes and stands, and an explorer that sees it reacts', async ({ page }) => {
  const errors = watch(page);
  await race(page, 81);
  await button(page, 'Drop a wall').click();
  const [c, r] = await seenBlock(page, 1);
  // Everything is noted as it happens, frame by frame.
  await page.evaluate(() => {
    const most = (window.most = { falling: 0, dust: 0, flash: 0, shake: 0, alert: 0 });
    window.raceDebug.sample = () => {
      const now = window.raceDebug.effects();
      for (const key of ['falling', 'dust', 'flash', 'shake'] as const) most[key] = Math.max(most[key], now[key]);
      most.alert = Math.max(most.alert, ...window.raceDebug.alerts().map((a: any) => a.alert));
    };
  });
  await edit(page, c, r);
  await expect(page.getByTestId('note')).toHaveText('Wall dropped.');
  await expect.poll(() => page.evaluate(([c, r]) => window.raceDebug.truth[r! * 40 + c!], [c, r])).toBe(0);
  await expect.poll(() => page.evaluate(() => window.most.dust)).toBeGreaterThan(20);
  await expect.poll(() => page.evaluate(() => window.most.alert), { timeout: 20_000 }).toBeGreaterThan(0.5);
  const most = await page.evaluate(() => window.most);
  expect(most.falling).toBeGreaterThan(0);
  expect(most.flash).toBeGreaterThan(0.3);
  expect(most.shake).toBeGreaterThan(0);
  await expect.poll(async () => (await effects(page)).falling).toBe(0);
  // The grit of the strike is gone first, so what flies next is the smash's.
  await expect.poll(async () => (await effects(page)).chunks, { timeout: 10_000 }).toBe(0);

  // And smashed again, it breaks up.
  await button(page, 'Smash a wall').click();
  await edit(page, c, r);
  await expect.poll(async () => (await effects(page)).chunks).toBeGreaterThan(0);
  await expect.poll(async () => (await effects(page)).chunks, { timeout: 10_000 }).toBe(0);
  expect(errors).toEqual([]);
});

test('beside an explorer the marker is grey and the drop is refused', async ({ page }) => {
  await race(page, 81);
  await button(page, 'Pause').click();
  await page.waitForTimeout(800);
  await button(page, 'Drop a wall').click();
  const marker = () => page.evaluate(() => window.raceDebug.marker());
  const [first] = await page.evaluate(() => window.raceDebug.frame.robots);
  const beside = await screenOf(page, Math.floor(first.x / 16) - 1, Math.floor(first.y / 16) - 1);
  await page.mouse.move(beside.x, beside.y);
  expect(await marker()).toMatchObject({ shown: true, grey: true });
  const away = await screenOf(page, ...(await seenBlock(page, 1)));
  await page.mouse.move(away.x, away.y);
  expect(await marker()).toMatchObject({ shown: true, grey: false });
  await page.mouse.click(beside.x, beside.y);
  await expect(page.getByTestId('note')).toHaveText('Too close to an explorer.');
  expect(await effects(page)).toMatchObject({ falling: 0, dust: 0, chunks: 0 });
  // Smashing beside one is allowed, so its marker is not grey.
  await button(page, 'Smash a wall').click();
  await page.mouse.move(beside.x, beside.y);
  expect(await marker()).toMatchObject({ shown: true, grey: false });
});

test('on ground nobody has seen, nothing moves whatever is done there', async ({ page }) => {
  await race(page, 81);
  await button(page, 'Pause').click();
  await page.waitForTimeout(1500);
  const dark: [number, number] = await page.evaluate(() => {
    const { known, screenOf } = window.raceDebug;
    const box = document.querySelector('#app > canvas')!.getBoundingClientRect();
    for (let r = 26; r > 1; r--)
      for (let c = 36; c > 1; c--) {
        const { x, y } = screenOf(c, r);
        if (x > box.left + 40 && x < box.right - 40 && y > box.top + 40 && y < box.bottom - 40 && [0, 1, 40, 41].every((d) => known[r * 40 + c + d] === 0)) return [c, r];
      }
    throw new Error('everything has been seen');
  });
  await page.evaluate(() => {
    window.stirred = 0;
    window.raceDebug.sample = () => {
      const now = window.raceDebug.effects();
      window.stirred = Math.max(window.stirred, now.falling + now.dust + now.chunks + now.flash + now.shake);
    };
  });
  for (const name of ['Drop a wall', 'Smash a wall']) {
    await button(page, name).click();
    await edit(page, ...dark);
    await expect(page.getByTestId('note')).toHaveText("Done. You'll see it when an explorer gets there.");
    await page.waitForTimeout(700);
  }
  expect(await page.evaluate(() => window.stirred)).toBe(0);
});

test('with reduced motion a wall appears without falling or shaking', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await race(page, 81);
  await button(page, 'Drop a wall').click();
  await page.evaluate(() => {
    window.moved = 0;
    window.raceDebug.sample = () => {
      const now = window.raceDebug.effects();
      window.moved = Math.max(window.moved, now.falling + now.shake + now.chunks);
    };
  });
  const [c, r] = await seenBlock(page, 1);
  await edit(page, c, r);
  await expect(page.getByTestId('note')).toHaveText('Wall dropped.');
  await button(page, 'Smash a wall').click();
  await edit(page, c, r);
  await expect(page.getByTestId('note')).toHaveText('Wall smashed. The explorers know.');
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.moved)).toBe(0);
});

test('a stuck explorer leaves a trail that grows brighter', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = watch(page);
  await race(page, 100);
  await button(page, '4x').click();
  const hottest = () => page.evaluate(() => Math.max(...window.raceDebug.effects().trails));
  await expect.poll(hottest, { timeout: 120_000, intervals: [100] }).toBeGreaterThan(0);
  const first = await hottest();
  await expect.poll(hottest, { timeout: 30_000 }).toBeGreaterThan(first);
  const { robots } = await page.evaluate(() => window.raceDebug.frame);
  expect(robots.some((r: any) => r.status === 'stuck')).toBe(true);
  expect(errors).toEqual([]);
});
