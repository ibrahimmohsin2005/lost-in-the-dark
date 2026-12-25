/** The review of the cameras and the reveal: no press lost, nothing skipped by accident. */
import { expect, test, type Page } from '@playwright/test';

declare const window: any;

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
const mode = (page: Page): Promise<string> => page.evaluate(() => window.raceDebug.view().mode);
const edits = (page: Page): Promise<number> => page.evaluate(() => window.raceDebug.edits());
const middle = async (page: Page) => {
  const box = (await page.locator('#app > canvas').boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
/** A press that travels `dx`, `dy` before it lets go. */
const slip = async (page: Page, x: number, y: number, dx: number, dy: number, button: 'left' | 'right' = 'left') => {
  await page.mouse.move(x, y);
  await page.mouse.down({ button });
  await page.mouse.move(x + dx, y + dy, { steps: 3 });
  await page.mouse.up({ button });
};

/** The worker's messages can be altered or added to on their way to the screen. */
const tamper = (page: Page) =>
  page.addInitScript(() => {
    const Real = Worker;
    window.Worker = class extends Real {
      set onmessage(to: any) {
        let number = 0;
        window.failRace = () => to({ data: { type: 'error', race: number, message: 'broken for a test' } });
        super.onmessage = (event: MessageEvent) => {
          if (event.data.type === 'frame') {
            number = event.data.race;
            if (window.slow) event.data.rate = 0.5;
          }
          to(event);
        };
      }
    };
  });

test('with a tool in hand a click that slips still places, and keeps the view', async ({ page }) => {
  await race(page, 81);
  const at = await middle(page);
  await page.keyboard.press('1');
  await button(page, 'Drop a wall').click();
  await slip(page, at.x, at.y, 20, 4);
  expect(await edits(page)).toBe(1);
  await expect(page.getByTestId('note')).toHaveText(/wall|cannot|can't|outer|near|too/i);
  await expect(page.getByTestId('note')).not.toContainText('click a spot');
  expect(await mode(page)).toBe('robot');
  await expect(button(page, 'Drop a wall')).toHaveAttribute('aria-pressed', 'true');
});

test('ten quick clicks while the pointer moves are ten changes', async ({ page }) => {
  await race(page, 81);
  const at = await middle(page);
  await button(page, 'Smash a wall').click();
  for (let i = 0; i < 10; i++) await slip(page, at.x - 250 + i * 50, at.y, 22, 8);
  expect(await edits(page)).toBe(10);
  expect(await mode(page)).toBe('director');
});

test('the right button turns the view with a tool in hand, which stays in hand, and the screen says so', async ({ page }) => {
  await race(page, 81);
  const at = await middle(page);
  const turn = page.getByTestId('turn');
  await expect(turn).toBeHidden();
  await button(page, 'Drop a wall').click();
  await expect(turn).toHaveText('Right-drag turns, scroll zooms');
  const before = await page.evaluate(() => window.raceDebug.view().position);
  await slip(page, at.x, at.y, 180, 50, 'right');
  expect(await mode(page)).toBe('free');
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.raceDebug.view().position)).not.toEqual(before);
  expect(await edits(page)).toBe(0);
  await expect(button(page, 'Drop a wall')).toHaveAttribute('aria-pressed', 'true');
  // The view asked for is taken at once, with the pointer on the maze.
  const free: number[] = await page.evaluate(() => window.raceDebug.view().position);
  await page.mouse.move(at.x, at.y);
  await page.keyboard.press('d');
  await page.waitForTimeout(1500);
  const after: number[] = await page.evaluate(() => window.raceDebug.view().position);
  expect(Math.hypot(after[0]! - free[0]!, after[1]! - free[1]!, after[2]! - free[2]!)).toBeGreaterThan(1);
  await page.keyboard.press('Escape');
  await expect(turn).toBeHidden();
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true });

  test('a tap places, slipping or not, and two fingers turn the view', async ({ page }) => {
    await race(page, 81);
    const at = await middle(page);
    await button(page, 'Drop a wall').tap();
    await page.touchscreen.tap(at.x, at.y);
    expect(await edits(page)).toBe(1);
    await expect(page.getByTestId('note')).not.toContainText('click a spot');
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: string, ...points: [number, number][]) =>
      cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    await touch('touchStart', [at.x + 100, at.y]);
    for (let i = 1; i <= 4; i++) await touch('touchMove', [at.x + 100 + i * 5, at.y]);
    await touch('touchEnd');
    expect(await edits(page)).toBe(2);
    expect(await mode(page)).toBe('director');
    await touch('touchStart', [at.x - 100, at.y], [at.x + 100, at.y]);
    for (let i = 1; i <= 8; i++) await touch('touchMove', [at.x - 100, at.y + i * 15], [at.x + 100, at.y + i * 15]);
    await touch('touchEnd');
    await expect.poll(() => mode(page)).toBe('free');
  });
});

test('a press or a key meant for the race does not skip the reveal', async ({ page }) => {
  await race(page, 81);
  // All in one go, so that none of it can arrive late on a busy machine.
  await page.evaluate(() => {
    const by = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name)!;
    by('End race').click();
    for (const key of ['w', 's', 'x', 'Escape']) dispatchEvent(new KeyboardEvent('keydown', { key }));
    document.querySelector('#app > canvas')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true }));
    by('Skip').click();
  });
  expect(await page.evaluate(() => window.raceDebug.revealed())).toBe(false);
  await page.waitForTimeout(900);
  await page.keyboard.press('x');
  await expect(page.getByTestId('ranking')).toBeVisible({ timeout: 1500 });
});

test('a replay says nothing about how the computer is coping, and the words are large', async ({ page }) => {
  await tamper(page);
  await race(page, 81, 500);
  await page.evaluate(() => (window.slow = true));
  await expect(page.locator('.race-slow')).toBeVisible();
  await page.waitForTimeout(1500);
  await page.evaluate(() => (window.slow = false));
  await button(page, 'End race').click();
  await page.waitForTimeout(900);
  const size = (selector: string) => page.locator(selector).first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  expect(await size('.reveal-legend li')).toBeGreaterThanOrEqual(28);
  await page.keyboard.press('Escape');
  expect(await size('.one-race')).toBeGreaterThanOrEqual(28);
  await button(page, 'Replay').click();
  await button(page, '4x').click();
  for (let i = 0; i < 6; i++) {
    await expect(page.locator('.race-slow')).toBeHidden();
    await page.waitForTimeout(100);
  }
});

test('a race that fails during the reveal keeps its failure card', async ({ page }) => {
  await tamper(page);
  await race(page, 81);
  await button(page, 'End race').click();
  await page.waitForTimeout(500);
  await page.evaluate(() => window.failRace());
  const card = page.getByRole('dialog');
  await expect(card).toContainText('The race stopped unexpectedly');
  await page.waitForTimeout(9000);
  await expect(card).toContainText('The race stopped unexpectedly');
  await expect(page.getByTestId('ranking')).toBeHidden();
  await expect(page.getByTestId('reveal')).toHaveCount(0);
});
