/** The views of a live race, its reveal and its replay. */
import { expect, test, type Page } from '@playwright/test';

declare const window: any;

const watch = (page: Page) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const race = async (page: Page, id: number, until = 1500) => {
  await page.goto('/');
  await page
    .getByTestId('maze-card')
    .filter({ has: page.getByRole('button', { name: `Look at No. ${id}`, exact: true }) })
    .getByRole('button', { name: 'Race', exact: true })
    .click();
  await page.waitForFunction((t) => window.raceDebug?.frame?.t > t, until, { timeout: 60_000 });
};
const view = (page: Page): Promise<{ mode: string; slot: number; position: number[] }> => page.evaluate(() => window.raceDebug.view());
const visible = (page: Page): Promise<string[]> => page.evaluate(() => window.raceDebug.visible());
const known = (page: Page): Promise<number[]> => page.evaluate(() => Array.from(window.raceDebug.known as Uint8Array));
const clock = (page: Page): Promise<number> => page.evaluate(() => window.raceDebug.frame.t);
const moved = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
const canvasMiddle = async (page: Page) => {
  const box = (await page.locator('#app > canvas').boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

test('the keys and their buttons choose the view, and a drag or the wheel takes the camera', async ({ page }) => {
  const errors = watch(page);
  await race(page, 81);
  expect((await view(page)).mode).toBe('director');
  await page.keyboard.press('f');
  expect((await view(page)).mode).toBe('free');
  await page.keyboard.press('d');
  expect((await view(page)).mode).toBe('director');
  await page.keyboard.press('2');
  expect(await view(page)).toMatchObject({ mode: 'robot', slot: 1 });
  await page.keyboard.press('5'); // nobody there
  expect(await view(page)).toMatchObject({ mode: 'robot', slot: 1 });
  await button(page, 'Free camera').click();
  expect((await view(page)).mode).toBe('free');
  await button(page, 'Director').click();

  const at = await canvasMiddle(page);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 160, at.y + 60, { steps: 6 });
  await page.mouse.up();
  expect((await view(page)).mode).toBe('free');
  await page.waitForTimeout(100);
  const held = (await view(page)).position;
  await page.waitForTimeout(500);
  expect(moved(held, (await view(page)).position)).toBeLessThan(1e-6);

  await page.keyboard.press('d');
  await page.mouse.wheel(0, 300);
  await expect.poll(async () => (await view(page)).mode).toBe('free');
  // However far it is dragged down, it stays above the floor.
  for (let i = 0; i < 3; i++) {
    await page.mouse.move(at.x, at.y + 300);
    await page.mouse.down();
    await page.mouse.move(at.x, at.y - 300, { steps: 6 });
    await page.mouse.up();
  }
  expect((await view(page)).position[1]).toBeGreaterThan(1);
  expect(errors).toEqual([]);
});

test('the explorer view shows one explorer, its own map and the chances its network gave', async ({ page }) => {
  const errors = watch(page);
  await race(page, 120, 2500);
  await button(page, 'Pause').click();
  await page.waitForTimeout(600);
  const all = await known(page);
  await page.keyboard.press('1');
  expect(await visible(page)).toEqual(['ariadne']);
  const own = await known(page);
  own.forEach((v, i) => v && expect(all[i]).toBeGreaterThan(0));
  expect(own.filter(Boolean).length).toBeLessThan(all.filter(Boolean).length);
  await expect(page.getByTestId('caption')).toContainText('Only what ARiADNE has mapped');

  await button(page, 'Resume').click();
  await page.waitForFunction(() => window.raceDebug.moves().length > 1, undefined, { timeout: 20_000 });
  await button(page, 'Pause').click();
  await page.waitForTimeout(2000); // the camera comes to rest
  const moves: { p: number; x: number; y: number }[] = await page.evaluate(() => window.raceDebug.moves());
  expect(moves.reduce((n, m) => n + m.p, 0)).toBeCloseTo(1, 4);
  const best = moves.reduce((a, b) => (b.p > a.p ? b : a));
  await page.mouse.move(best.x, best.y);
  await expect(page.getByTestId('tip')).toHaveText(/^(over 99|100|\d{1,2})%, chosen$/);
  await page.mouse.move(5, 500);
  await expect(page.getByTestId('tip')).toBeHidden();

  await page.keyboard.press('d');
  expect(await visible(page)).toEqual(['ariadne', 'large', 'hdplanner', 'ours']);
  expect(await page.evaluate(() => window.raceDebug.moves())).not.toBeNull();
  await expect(page.getByTestId('caption')).toBeHidden();
  expect(errors).toEqual([]);
});

test('after a wall is dropped the camera holds still, and a right drag places nothing', async ({ page }) => {
  await race(page, 81);
  await button(page, 'Drop a wall').click();
  const at = await canvasMiddle(page);
  await page.mouse.move(at.x, at.y);
  await page.waitForTimeout(2000); // it draws back to show the whole maze first
  const before = (await view(page)).position;
  await page.mouse.click(at.x, at.y);
  await page.mouse.move(5, 5); // off the maze
  await page.waitForTimeout(2500);
  expect(moved(before, (await view(page)).position)).toBeLessThan(1e-6);

  // A drag of the right button turns the view and changes nothing.
  await page.waitForTimeout(3500);
  const sent = () => page.evaluate(() => window.raceDebug.edits());
  expect(await sent()).toBe(1);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(at.x + 120, at.y, { steps: 5 });
  await page.mouse.up({ button: 'right' });
  await page.waitForTimeout(400);
  expect(await sent()).toBe(1);
  expect((await view(page)).mode).toBe('free');
});

test('the race ends in the reveal, then the result; a replay is labelled and ends at the result again', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = watch(page);
  await race(page, 81, 4000);
  const rank = () => page.getByTestId('ranking');
  await button(page, 'End race').click();
  await expect(page.getByTestId('reveal')).toContainText('The whole dungeon');
  expect((await view(page)).mode).toBe('reveal');
  await expect(rank()).toBeHidden();
  await expect(button(page, 'Drop a wall')).toBeDisabled();
  await expect(button(page, 'Director')).toBeDisabled();
  // Left alone it runs to the end: high up, the whole maze known.
  await expect(rank()).toBeVisible({ timeout: 20_000 });
  expect((await view(page)).position[1]).toBeGreaterThan(40);
  expect((await known(page)).filter((v) => v === 0)).toEqual([]);
  await expect(page.getByTestId('reveal')).toBeHidden();
  const words = await rank().textContent();

  await button(page, 'Replay').click();
  await expect(page.getByTestId('replay')).toHaveText('Replay');
  await expect(button(page, 'Drop a wall')).toHaveCount(0);
  await expect(button(page, 'Smash a wall')).toHaveCount(0);
  await page.keyboard.press('w'); // no tools by key either
  await page.keyboard.press('2');
  await expect(page.getByTestId('replay')).toBeVisible();
  // The recording plays from the start, and on its own comes back to the result.
  expect(await clock(page)).toBeLessThan(3000);
  await button(page, '4x').click();
  await expect(rank()).toBeVisible({ timeout: 40_000 });
  await expect(page.getByTestId('replay')).toHaveCount(0);
  expect(await rank().textContent()).toBe(words);

  await button(page, 'Replay').click();
  await expect(page.getByTestId('replay')).toBeVisible();
  await button(page, 'Back to results').click();
  await expect(rank()).toBeVisible();
  expect(await rank().textContent()).toBe(words);
  expect(errors).toEqual([]);
});

test('the reveal is skipped by a key, by Escape or by a click', async ({ page }) => {
  test.setTimeout(150_000);
  await race(page, 81);
  const skips = [() => page.keyboard.press('x'), () => page.keyboard.press('Escape'), () => page.mouse.click(400, 500)];
  for (const skip of skips) {
    await page.waitForFunction(() => window.raceDebug?.frame?.t > 1500, undefined, { timeout: 60_000 });
    await button(page, 'End race').click();
    await expect(page.getByTestId('reveal')).toBeVisible();
    await page.waitForTimeout(900);
    await skip();
    await expect(page.getByTestId('ranking')).toBeVisible({ timeout: 1500 });
    await button(page, 'Race again').click();
  }
});

test('R starts the race over', async ({ page }) => {
  await race(page, 81, 4000);
  await page.keyboard.press('r');
  await expect.poll(() => clock(page)).toBeLessThan(2000);
});

test('with reduced motion the reveal does not fly', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await race(page, 81);
  await button(page, 'End race').click();
  await page.waitForTimeout(150);
  const at = (await view(page)).position;
  expect(at[1]).toBeGreaterThan(40);
  await page.waitForTimeout(400);
  expect(moved(at, (await view(page)).position)).toBeLessThan(1e-6);
  await expect(page.getByTestId('ranking')).toBeVisible({ timeout: 4000 });
});

test('at 1366 x 768 the views, the caption and the result all fit', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await race(page, 81);
  const inside = async (selector: string) => {
    const box = (await page.locator(selector).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1366);
    expect(box.y + box.height).toBeLessThanOrEqual(768);
    return box;
  };
  const bar = await inside('.race-views');
  for (const name of ['Director', 'Free camera', 'ARiADNE', 'Large-Scale', 'HDPlanner', 'Restart']) {
    const box = (await button(page, name).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(bar.x);
    expect(box.x + box.width).toBeLessThanOrEqual(bar.x + bar.width);
    expect(box.height).toBeLessThanOrEqual(bar.height);
  }
  await page.keyboard.press('3');
  await inside('.race-caption');
  // With a tool in hand the panel holds its extra line.
  await button(page, 'Drop a wall').click();
  await inside('.race-turn');
  await inside('.race-side .controls');
  await button(page, 'End race').click();
  await page.waitForTimeout(900);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('ranking')).toBeVisible();
  await page.waitForTimeout(800); // it slides in
  await inside('.race-card');
  const spill = await page.locator('.race-card').evaluate((card) => card.scrollWidth - card.clientWidth);
  expect(spill).toBeLessThanOrEqual(0);
});

test('in the explorer view a change that explorer cannot see is not shown to it', async ({ page }) => {
  await race(page, 120, 500);
  await button(page, '4x').click();
  // Long enough for them to have parted.
  await page.waitForFunction(() => window.raceDebug.frame.t > 9000, undefined, { timeout: 60_000 });
  await button(page, 'Pause').click();
  await page.waitForTimeout(600);
  const team = await known(page);
  await page.keyboard.press('1');
  await page.waitForTimeout(2000);
  const own = await known(page);
  await button(page, 'Drop a wall').click();
  // Floor the others have seen and ARiADNE has not, clear of everyone.
  const [c, r] = await page.evaluate(([team, own]) => {
    const { screenOf, frame } = window.raceDebug;
    const box = document.querySelector('#app > canvas')!.getBoundingClientRect();
    for (let r = 1; r < 28; r++)
      for (let c = 1; c < 38; c++) {
        const cells = [0, 1, 40, 41].map((d) => r * 40 + c + d);
        const at = screenOf(c, r);
        if (at.x < box.left + 30 || at.x > box.right - 30 || at.y < box.top + 30 || at.y > box.bottom - 30) continue;
        if (cells.every((i) => team![i] === 1 && own![i] === 0) && frame.robots.every((q: any) => Math.hypot(q.x / 16 - c - 1, q.y / 16 - r - 1) > 3)) return [c, r];
      }
    throw new Error('no such block');
  }, [team, own]);
  const at = await page.evaluate(([c, r]) => window.raceDebug.screenOf(c, r), [c, r]);
  await page.mouse.click(at.x, at.y);
  await expect(page.getByTestId('note')).toHaveText('Wall dropped.');
  await page.waitForTimeout(800);
  // While a tool is in hand the whole maze is shown; put away, nothing gives the change away.
  await page.keyboard.press('Escape');
  expect(await known(page)).toEqual(own);
  // With everyone's view back, it is there.
  await page.keyboard.press('d');
  expect((await known(page))[r! * 40 + c!]).toBe(2);
});

test('the cameras, the reveal and the replay are freed with the race', async ({ page }) => {
  test.setTimeout(150_000);
  const held: { geometries: number; textures: number; objects: number }[] = [];
  await race(page, 81);
  for (let i = 0; i < 3; i++) {
    await page.waitForFunction(() => window.raceDebug?.frame?.t > 1500, undefined, { timeout: 60_000 });
    await page.keyboard.press('1');
    await button(page, 'End race').click();
    await page.waitForTimeout(900);
    await page.keyboard.press('Escape');
    await button(page, 'Replay').click();
    await button(page, 'Back to results').click();
    await expect(page.getByTestId('ranking')).toBeVisible();
    await page.waitForTimeout(500);
    await button(page, 'Pick another').click();
    await expect(page.locator('.race-views, .race-caption, .race-tip, .reveal-legend, .replay-badge, .reveal-skip')).toHaveCount(0);
    held.push(await page.evaluate(() => window.info()));
    // Or the wait below would be answered by the race just left.
    await page.evaluate(() => void delete window.raceDebug);
    await page.getByTestId('maze-card').filter({ has: button(page, 'Look at No. 81') }).getByRole('button', { name: 'Race', exact: true }).click();
  }
  // 39 or 52 textures: a figure's own, which are shared and kept, load when it is first drawn.
  for (const h of held) {
    expect(h).toMatchObject({ geometries: 5, objects: 3 });
    expect(h.textures).toBeLessThanOrEqual(52);
  }
});
