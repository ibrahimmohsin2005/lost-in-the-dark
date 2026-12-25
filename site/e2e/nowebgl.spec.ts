import { expect, test } from '@playwright/test';

test.use({ launchOptions: { args: ['--disable-webgl', '--disable-webgl2', '--disable-3d-apis'] } });

test('without WebGL the page says so and keeps the findings readable', async ({ page }) => {
  const crashes: string[] = [];
  page.on('pageerror', (e) => crashes.push(e.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: "This browser can't show 3D" })).toBeVisible();
  const findings = page.locator('#findings');
  await expect(findings).toBeVisible();
  for (const paper of ['ARiADNE', 'Large-Scale Robot Exploration', 'HDPlanner'])
    await expect(findings.getByRole('link', { name: paper })).toBeVisible();
  expect(crashes).toEqual([]);
});

test('without WebGL the whole findings page is there, and the timing still works', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('headline')).toBeVisible();
  await expect(page.getByTestId('table')).toBeVisible();
  await page.getByRole('button', { name: 'Measure on this PC' }).click();
  await expect(page.getByTestId('here-large')).toHaveText(/ms$/, { timeout: 80_000 });
});
