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

test('a wall tool lifts the darkness for the audience alone, and it returns with the tool put away', async ({ page }) => {
  const errors = watch(page);
  await race(page, 81);
  await button(page, 'Pause').click();
  await page.waitForTimeout(800);
  const look = () =>
    page.evaluate(() => {
      const { known, truth, frame } = window.raceDebug;
      return {
        dark: known.filter((v: number) => v === 0).length,
        right: known.every((v: number, i: number) => v === (truth[i] ? 1 : 2)),
        told: JSON.stringify(frame.robots.map((r: any) => r.area)),
      };
    });
  const before = await look();
  expect(before.dark).toBeGreaterThan(200);
  const dark: [number, number] = await page.evaluate(() => {
    const { known, truth } = window.raceDebug;
    for (let r = 26; r > 1; r--) for (let c = 36; c > 1; c--) if ([0, 1, 40, 41].every((d) => known[r * 40 + c + d] === 0 && truth[r * 40 + c + d] === 1)) return [c, r];
    throw new Error('everything has been seen');
  });
  await button(page, 'Drop a wall').click();
  await expect.poll(look).toMatchObject({ dark: 0, right: true, told: before.told });
  await page.waitForTimeout(2000); // the camera draws back
  await page.screenshot({ path: 'test-results/tool-on.png' });
  // The wall that falls on ground no explorer has seen is seen to fall, and stands.
  await edit(page, ...dark);
  await expect(page.getByTestId('note')).toHaveText("Done. The explorers won't know until they see it.");
  await expect.poll(async () => (await effects(page)).falling).toBe(0);
  expect(await look()).toMatchObject({ dark: 0, right: true, told: before.told });
  // In an explorer's own view too, and from one tool straight to the other.
  await page.keyboard.press('1');
  await button(page, 'Smash a wall').click();
  await expect.poll(look).toMatchObject({ dark: 0, right: true });
  await page.keyboard.press('d');
  await button(page, 'Smash a wall').click();
  await expect.poll(look).toMatchObject({ dark: before.dark });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/tool-off.png' });
  // A race ended with a tool in hand still burns back from the dark to its result.
  await button(page, 'Drop a wall').click();
  await button(page, 'End race').click();
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 30_000 });
  await button(page, 'Race again').click();
  await page.waitForFunction(() => window.raceDebug?.frame?.t < 6000 && window.raceDebug.frame.t > 500);
  expect((await look()).dark).toBeGreaterThan(200);
  expect(errors).toEqual([]);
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
