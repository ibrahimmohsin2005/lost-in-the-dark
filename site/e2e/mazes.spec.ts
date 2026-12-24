import { expect, test, type Page } from '@playwright/test';

declare const window: any;

const watch = (page: Page) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
};
const cards = (page: Page) => page.getByTestId('maze-card');
const badge = (page: Page) => page.getByTestId('badge');
const status = (page: Page) => page.getByTestId('status');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** A button of the gallery card for one maze. */
const onCard = (page: Page, id: number, name: string) =>
  cards(page)
    .filter({ has: page.getByRole('button', { name: `Look at No. ${id}`, exact: true }) })
    .getByRole('button', { name, exact: true });

const boardUp = (page: Page) => page.waitForFunction(() => window.done && window.editor && document.querySelector('.editor'), undefined, { timeout: 60_000 });
const draw = async (page: Page) => {
  await page.goto('/');
  await button(page, 'Draw your own').click();
  await boardUp(page);
};
const edit = async (page: Page, id: number) => {
  await page.goto('/');
  await onCard(page, id, 'Edit').click();
  await boardUp(page);
};
const at = (page: Page, c: number, r: number): Promise<{ x: number; y: number }> => page.evaluate(([c, r]) => window.editor.screenOf(c, r), [c, r]);
/** Drags the pointer across the board, from and to points given in cells. */
const drag = async (page: Page, from: [number, number], to: [number, number]) => {
  const a = await at(page, ...from);
  const b = await at(page, ...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 3 });
  await page.mouse.up();
};
const click = async (page: Page, c: number, r: number) => {
  const p = await at(page, c, r);
  await page.mouse.click(p.x, p.y);
};
const code = (page: Page): Promise<string> => page.evaluate(() => window.editor.draft.code());
const free = (page: Page, c: number, r: number) => page.evaluate(([c, r]) => window.editor.draft.cells[r * 40 + c], [c, r]);
/** A 20 x 8 room in the top left corner of an empty board. */
const room = async (page: Page) => {
  for (const r of [3, 5, 7, 9]) await drag(page, [3, r], [21, r]);
};

test('the gallery shows 120 mazes, 40 at each level, and fetches nothing from elsewhere', async ({ page }) => {
  const errors = watch(page);
  const elsewhere: string[] = [];
  page.on('request', (r) => /^(data|blob):|^http:\/\/localhost:5199\//.test(r.url()) || elsewhere.push(r.url()));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Lost in the Dark' })).toBeVisible();
  await expect(cards(page)).toHaveCount(120);
  for (const level of ['Easy', 'Medium', 'Hard']) {
    await button(page, level).click();
    await expect(cards(page)).toHaveCount(40);
    await expect(cards(page).locator('.seal', { hasText: level })).toHaveCount(40);
  }
  await button(page, 'All').click();
  await expect(cards(page)).toHaveCount(120);
  await expect(cards(page).getByRole('button', { name: 'Edit', exact: true })).toHaveCount(120);
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('900 20px Cinzel') && document.fonts.check('700 20px Alegreya'))).toBe(true);
  expect(elsewhere).toEqual([]);
  expect(errors).toEqual([]);
});

test('Surprise me holds up one map of the chosen level, to race or edit', async ({ page }) => {
  await page.goto('/');
  await button(page, 'Medium').click();
  await button(page, 'Surprise me').click();
  const viewer = page.getByRole('dialog');
  await expect(viewer.locator('.seal')).toContainText('Medium');
  await expect(viewer.getByRole('button', { name: 'Race on this map' })).toBeVisible();
  await viewer.getByRole('button', { name: 'Edit it first' }).click();
  await boardUp(page);
  await expect(badge(page)).toContainText('Medium #');
});

test('Hard #81: carve a copy, reset it, and hand it to the race, which says it is not connected', async ({ page }) => {
  const errors = watch(page);
  await edit(page, 81);
  await expect(badge(page)).toHaveText('Hard #81');
  const original = await code(page);
  await drag(page, [3, 3], [9, 3]);
  await expect(badge(page)).toHaveText('Custom, based on Hard #81');
  const carved = await code(page);
  expect(carved).not.toBe(original);
  await button(page, 'Reset').click();
  await expect(badge(page)).toHaveText('Hard #81');
  expect(await code(page)).toBe(original);
  await button(page, 'Undo').click();
  expect(await code(page)).toBe(carved);

  await button(page, 'Race!').click();
  await expect(page.getByText('Race not connected yet')).toBeVisible();
  await expect(page.locator('.tag')).toHaveCount(4);
  await expect(page.locator('.editor')).toHaveCount(0);
  await button(page, '◀ Back to the board').click();
  await boardUp(page);
  expect(await code(page)).toBe(carved);
  // The gallery's own maze is untouched.
  await button(page, '◀ All maps').click();
  await onCard(page, 81, 'Edit').click();
  await boardUp(page);
  expect(await code(page)).toBe(original);
  expect(errors).toEqual([]);
});

test('a blank board says what is missing until the maze can be raced', async ({ page }) => {
  const errors = watch(page);
  await draw(page);
  await expect(badge(page)).toHaveText('Your own maze');
  await expect(status(page)).toContainText('Drag across the board');
  await expect(button(page, 'Not ready yet')).toBeDisabled();
  await expect(button(page, 'Save')).toBeDisabled();
  await expect(button(page, 'Copy link')).toBeDisabled();

  await drag(page, [3, 3], [10, 3]);
  await expect(status(page)).toContainText(/Too small.*\d+ of 60/s);
  await expect(page.locator('.pin.start')).toBeVisible();
  await room(page);
  await expect(status(page)).toContainText('Ready to race');
  await expect(button(page, 'Race!')).toBeEnabled();

  // Filling over the start takes it away, and the board asks for another.
  await page.keyboard.press('f');
  await expect(button(page, 'Fill')).toHaveAttribute('aria-pressed', 'true');
  await click(page, 3, 3);
  await expect(status(page)).toContainText('No start yet');
  await button(page, 'Choose the start').click();
  await expect(button(page, 'Move start')).toHaveAttribute('aria-pressed', 'true');
  await click(page, 30.5, 20.5);
  await expect(page.getByText('Tap on carved floor, not on rock.')).toBeVisible();
  await click(page, 12.5, 6.5);
  await expect(status(page)).toContainText('Ready to race');
  expect(await page.evaluate(() => window.editor.draft.start)).toEqual({ c: 12, r: 6 });
  await page.keyboard.press('c');
  await expect(button(page, 'Carve')).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('walled-off floor glows and is filled with one click; keys undo and redo', async ({ page }) => {
  const errors = watch(page);
  await draw(page);
  await room(page);
  await drag(page, [30, 22], [34, 22]);
  await expect(status(page)).toContainText('walled off');
  await expect(page.locator('.pin.cut')).toBeVisible();
  // It does not stop a race.
  await expect(button(page, 'Race!')).toBeEnabled();
  const before = await code(page);
  await button(page, 'Fill these in').click();
  await expect(status(page)).toContainText('Ready to race');
  await expect(page.locator('.pin.cut')).toBeHidden();
  expect(await free(page, 31, 22)).toBe(0);
  await page.keyboard.press('ControlOrMeta+z');
  expect(await code(page)).toBe(before);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(status(page)).toContainText('Ready to race');
  // What stands in the dungeon follows the drawing.
  await button(page, 'Clear').click();
  await expect(status(page)).toContainText('Drag across the board');
  expect(errors).toEqual([]);
});

test('a finger can carve', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, hasTouch: true });
  const page = await context.newPage();
  await page.goto('/');
  await button(page, 'Draw your own').tap();
  await boardUp(page);
  const cdp = await context.newCDPSession(page);
  const touch = (type: string, p?: { x: number; y: number }) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: p ? [p] : [] });
  await touch('touchStart', await at(page, 5, 10));
  await touch('touchMove', await at(page, 12, 10));
  await touch('touchMove', await at(page, 20, 10));
  await touch('touchEnd');
  for (const c of [5, 9, 16, 19]) expect(await free(page, c, 10)).toBe(1);
  await context.close();
});

test('a saved maze is listed under My mazes and can be deleted', async ({ page }) => {
  await edit(page, 12);
  await drag(page, [3, 3], [9, 3]);
  const carved = await code(page);
  await button(page, 'Save').click();
  await expect(page.getByText('Saved. You will find it under My mazes.')).toBeVisible();
  await page.reload();
  await button(page, 'My mazes').click();
  await expect(cards(page)).toHaveCount(1);
  await cards(page).getByRole('button', { name: 'Edit', exact: true }).click();
  await boardUp(page);
  await expect(badge(page)).toHaveText('Custom, based on Easy #12');
  expect(await code(page)).toBe(carved);
  await button(page, '◀ All maps').click();
  await cards(page).getByRole('button', { name: 'Delete' }).click();
  await cards(page).getByRole('button', { name: 'Sure?' }).click();
  await expect(cards(page)).toHaveCount(0);
  await expect(page.getByText('No saved mazes yet.')).toBeVisible();
});

test('a browser with no room to save says so', async ({ page }) => {
  const errors = watch(page);
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
  });
  await edit(page, 1);
  await button(page, 'Save').click();
  await expect(page.getByText("This browser won't save it. Copy the link instead.")).toBeVisible();
  expect(errors).toEqual([]);
});

test('a copied link opens the same maze', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await edit(page, 81);
  await drag(page, [3, 3], [9, 3]);
  const carved = await code(page);
  await button(page, 'Copy link').click();
  await expect(page.getByText('Link copied.')).toBeVisible();
  const link = await page.getByRole('textbox', { name: 'Link to this maze' }).inputValue();
  expect(link).toBe(`http://localhost:5199/#m=${carved}`);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);

  const other = await context.newPage();
  await other.goto(link);
  await boardUp(other);
  expect(await code(other)).toBe(carved);
  await expect(badge(other)).toHaveText('Custom maze');
  // Back to the maps, and the link is gone from the address.
  await button(other, '◀ All maps').click();
  await expect(cards(other)).toHaveCount(120);
  expect(new URL(other.url()).hash).toBe('');
});

test('a damaged link says so and shows the gallery', async ({ page }) => {
  const errors = watch(page);
  for (const bad of ['#m=garbage', '#m=1.' + 'A'.repeat(203), '#m=%E0%A4%A']) {
    await page.goto('about:blank');
    await page.goto(`/${bad}`);
    await expect(page.getByRole('alert')).toContainText('This maze link is broken');
    await expect(cards(page)).toHaveCount(120);
  }
  // Pasted into a tab that is already open, too.
  await button(page, 'Draw your own').click();
  await boardUp(page);
  await page.evaluate(() => (location.hash = '#m=still-garbage'));
  await expect(page.getByRole('alert')).toContainText('This maze link is broken');
  await expect(page.locator('.editor')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('going between the screens leaves nothing behind in the scene', async ({ page }) => {
  const errors = watch(page);
  await edit(page, 81);
  const round = async () => {
    await button(page, 'Race!').click();
    await expect(page.getByText('Race not connected yet')).toBeVisible();
    await button(page, 'All maps').click();
    await onCard(page, 81, 'Edit').click();
    await boardUp(page);
    await page.waitForTimeout(400);
    return page.evaluate(() => window.info());
  };
  const first = await round();
  await round();
  const third = await round();
  expect(third.objects).toBe(first.objects);
  expect(third.geometries).toBeLessThanOrEqual(first.geometries);
  expect(third.textures).toBeLessThanOrEqual(first.textures);
  await expect(page.locator('#app > canvas')).toHaveCount(1);
  await expect(page.locator('.board-labels')).toHaveCount(1);
  expect(errors).toEqual([]);
});
