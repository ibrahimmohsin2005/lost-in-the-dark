/** The findings page: every figure follows results.json, and it stands without the dungeon. */
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const published = () => JSON.parse(readFileSync(new URL('../public/data/results.json', import.meta.url), 'utf8'));
const serve = (page: Page, body: unknown) =>
  page.route('**/data/results.json', (route) => route.fulfill({ contentType: 'application/json', body: typeof body === 'string' ? body : JSON.stringify(body) }));
const watch = (page: Page) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const SHOTS = '../.superpowers/sdd/2026-12-24-lost-in-the-dark/shots';
const SIZES = [
  { width: 1920, height: 1080 },
  { width: 1366, height: 768 },
];

/** Nothing wider than the window, and no name broken out of its column. */
const fits = (page: Page) =>
  page.evaluate(() => {
    const findings = document.querySelector<HTMLElement>('.findings')!;
    const wide = [...findings.querySelectorAll<HTMLElement>('.card-sheet, .scroll-x, .plot-row, .who, .val')].filter((e) => e.scrollWidth > e.clientWidth + 1 && !e.dataset.tip);
    return { page: findings.scrollWidth - findings.clientWidth, wide: wide.map((e) => e.className) };
  });

test('the gallery leads to the findings, and Back returns', async ({ page }) => {
  const errors = watch(page);
  const outside: string[] = [];
  page.on('request', (r) => !/^(http:\/\/localhost:\d+|data:|blob:)/.test(r.url()) && outside.push(r.url()));
  await page.goto('/');
  await button(page, 'Test results').click();
  await expect(page.getByTestId('headline')).toContainText('walls were dropped');
  await expect(page.getByTestId('cleared-path')).toContainText("Why don't they run to a path we just cleared?");
  await expect(page.getByTestId('cleared-path')).toContainText('often don’t use');
  await expect(page.getByTestId('findings')).toContainText('same mazes, starts and planned changes');
  await expect(page.getByTestId('exposure')).toContainText('timed by decision number');
  await expect(page.getByTestId('findings')).not.toContainText('same changes for every explorer');
  for (const id of ['10160565', '10476684', '10767278'])
    await expect(page.locator(`a[href="https://ieeexplore.ieee.org/document/${id}/"]`)).toHaveCount(1);
  await button(page, '◀ All maps').click();
  await expect(page.getByTestId('maze-card').first()).toBeVisible();
  await expect(page.getByTestId('findings')).toHaveCount(0);
  await button(page, 'Test results').click();
  await page.goBack();
  await expect(page.getByTestId('findings')).toHaveCount(0);
  expect(outside).toEqual([]);
  expect(errors).toEqual([]);
});

test('headline, charts and table follow the file, and a new row appears by itself', async ({ page }) => {
  const errors = watch(page);
  const data = published();
  const meta = data.meta.mazes + 17;
  data.meta.mazes = meta;
  const drop = data.robots.large.mapped.conditions.drop;
  drop.explored = { count: 299, share: 0.996, ci: [0.981, 0.999] };
  drop.distance.mean = 4000;
  // Large-Scale now clearly ahead of the others.
  for (const pair of data.pairs.mapped.drop) {
    if (pair.a === 'large') Object.assign(pair.explored, { diff: 0.2, clear: true, supported: true });
    if (pair.b === 'large') Object.assign(pair.explored, { diff: -0.2, clear: true, supported: true });
  }
  const added = structuredClone(data.robots.large);
  delete added.name;
  added.minUtility = data.robots.large.minUtility - 1;
  data.robots.large4 = added;
  await serve(page, data);
  await page.goto('/#findings');
  await expect(page.getByTestId('headline')).toContainText('Large-Scale finished the most mazes');
  await expect(page.getByTestId('findings')).toContainText(`Tested on ${meta} mazes`);
  const name = `Large-Scale, minimum ${added.minUtility}`;
  const row = page.getByTestId('chart-finished').locator('[data-condition="drop"] [data-robot="large4"]');
  await expect(row).toContainText(name);
  await expect(row).toContainText('99.6%');
  await expect(page.getByTestId('chart-distance').locator('[data-condition="drop"] [data-robot="large"]')).toContainText('250.0');
  const table = page.getByTestId('table').locator('[data-condition="drop"] [data-robot="large4"]');
  await expect(table).toContainText(name);
  await expect(table).toContainText('99.6%');
  await expect(page.getByTestId('headline')).not.toContainText('minimum');
  expect(errors).toEqual([]);
});

test('the matched check appears once the file carries it, and not before', async ({ page }) => {
  const data = published();
  delete data.exposureMatched;
  await serve(page, data);
  await page.goto('/#findings');
  await expect(page.getByTestId('table')).toBeVisible();
  await expect(page.getByTestId('matched')).toHaveCount(0);
  const figure = { count: 263, share: 0.876, ci: [0.83, 0.91] };
  data.exposureMatched = { description: '', mapped: { drop: { large: { explored: figure } } } };
  await serve(page, data);
  await page.reload();
  const row = page.getByTestId('matched').locator('[data-robot="large"]');
  await expect(row).toContainText('87.6%');
  const asPublished = data.robots.large.mapped.conditions.drop.explored.share;
  await expect(row).toContainText(`published ${(asPublished * 100).toFixed(1)}%`);
});

test('the switch shows the strict count, with no ranking of smashed walls', async ({ page }) => {
  await page.goto('/#findings');
  const table = page.getByTestId('table');
  await expect(table).toHaveAttribute('data-rule', 'mapped');
  const smash = table.locator('[data-condition="smash"]');
  const before = await smash.textContent();
  await button(page, 'Strict count').click();
  await expect(table).toHaveAttribute('data-rule', 'strict');
  expect(await smash.textContent()).not.toBe(before);
  await expect(smash).toContainText('Do not rank');
  await expect(table.locator('[data-condition="drop"]')).not.toContainText('Do not rank');
});

test('a damaged or missing file gives a plain message and keeps the papers', async ({ page }) => {
  const errors = watch(page);
  await serve(page, '{"meta":');
  await page.goto('/#findings');
  await expect(page.getByRole('alert')).toContainText("couldn't be read");
  await expect(page.getByRole('link', { name: 'HDPlanner' })).toBeVisible();
  await page.unroute('**/data/results.json');
  await page.route('**/data/results.json', (route) => route.fulfill({ status: 404, body: 'no' }));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText("couldn't be read");
  expect(errors).toEqual([]);
});

test('decision times are measured here with the real networks', async ({ page }) => {
  const errors = watch(page);
  await page.goto('/#findings');
  await button(page, 'Measure on this PC').click();
  for (const id of ['ariadne', 'large', 'hdplanner'])
    await expect(page.getByTestId(`here-${id}`)).toHaveText(/^\d+\.\d ms$/, { timeout: 80_000 });
  await expect(page.getByTestId('timing-status')).toContainText('Measured on this computer');
  await expect(button(page, 'Measure on this PC')).toBeEnabled();
  expect(errors).toEqual([]);
});

test('a measurement that runs out of time calls the worker off', async ({ page }) => {
  await page.addInitScript(() => {
    const sent: string[] = ((window as any).sent = []);
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, message: any, ...rest: any[]) {
      sent.push(message.type);
      return (post as any).call(this, message, ...rest);
    };
  });
  await page.clock.install();
  await page.goto('/#findings');
  await button(page, 'Measure on this PC').click();
  await expect(page.getByTestId('timing-status')).toContainText('Measuring', { timeout: 60_000 });
  await page.clock.runFor(130_000);
  await expect(page.getByTestId('timing-status')).toContainText('did not finish');
  expect(await page.evaluate(() => (window as any).sent)).toContain('stop');
  await expect(button(page, 'Measure on this PC')).toBeEnabled();
});

test('an explorer that could not be measured is named', async ({ page }) => {
  await page.route('**/models/large.onnx', (route) => route.fulfill({ status: 404, body: 'no' }));
  const data = published();
  data.robots.ours = { ...structuredClone(data.robots.large), modelSha256: 'ours', name: 'Ours' };
  await serve(page, data);
  await page.goto('/#findings');
  await button(page, 'Measure on this PC').click();
  await expect(page.getByTestId('timing-status')).toContainText('Measured on this computer', { timeout: 80_000 });
  await expect(page.getByTestId('timing-status')).toContainText("Not measured: Large-Scale (couldn't load), Ours (not in the race)");
  await expect(page.getByTestId('here-large')).toHaveText("couldn't load");
  await expect(page.getByTestId('here-ours')).toHaveText('not in the race');
});

test('a race result leads to the findings', async ({ page }) => {
  const errors = watch(page);
  await page.goto('/');
  await page
    .getByTestId('maze-card')
    .filter({ has: button(page, 'Look at No. 81') })
    .getByRole('button', { name: 'Race', exact: true })
    .click();
  await page.waitForFunction(() => (window as any).raceDebug?.frame?.t > 500, undefined, { timeout: 60_000 });
  await button(page, 'End race').click();
  await page.waitForTimeout(900); // until then a key is the race's, not the reveal's
  await page.keyboard.press('Escape'); // past the reveal
  // Its six buttons stay on one line on the smaller screen.
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(page.getByTestId('ranking')).toBeVisible({ timeout: 30_000 });
  const tops = await page.locator('.race-over .card-actions .btn').evaluateAll((all) => new Set(all.map((b) => b.getBoundingClientRect().top)).size);
  expect(tops).toBe(1);
  await page.getByRole('dialog').getByRole('button', { name: 'Test results' }).click();
  await expect(page.getByTestId('headline')).toBeVisible();
  expect(errors).toEqual([]);
});

for (const size of SIZES) {
  test(`fits ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/#findings');
    await expect(page.getByTestId('table')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await fits(page)).toEqual({ page: 0, wide: [] });
    const small = size.width < 1500;
    await page.screenshot({ path: `${SHOTS}/${small ? 'findings-small' : 'findings-top'}.png` });
    if (!small) {
      await page.getByTestId('table').scrollIntoViewIfNeeded();
      await page.getByTestId('table').evaluate((t) => {
        t.closest('section')!.scrollIntoView();
        document.querySelector('.findings')!.scrollBy(0, -74);
      });
      await page.screenshot({ path: `${SHOTS}/findings-table.png` });
    }
    await page.screenshot({ path: `test-results/findings-${size.width}.png`, fullPage: true });
  });
}
