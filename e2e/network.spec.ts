import { expect, test } from '@playwright/test';
import { resetServer, resetWorkDir, writeFiles } from './helpers';

/**
 * The app opened from another computer of the network: its address is given as the proxy of the dev mode does.
 */
test.use({ extraHTTPHeaders: { 'X-Forwarded-For': '192.0.2.10' } });

test.beforeEach(async ({ playwright, baseURL }) => {
  resetWorkDir();
  const local = await playwright.request.newContext({ baseURL, extraHTTPHeaders: {} });
  await resetServer(local);
  await local.dispose();
});

test('another computer only has the live and results pages', async ({ page, request }) => {
  await page.goto('/CFM26/100m/race');
  await expect(page).toHaveURL(/\/CFM26\/100m\/live$/);
  await expect(page.getByRole('link', { name: 'Results', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Race', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Event settings' })).toHaveCount(0);

  await page.getByRole('link', { name: 'Results', exact: true }).click();
  await expect(page).toHaveURL(/\/CFM26\/100m\/results$/);
  await expect(page.getByText('Léa Martin')).toBeVisible();

  // No menu: only the title chooses the event
  await expect(page.getByRole('button', { name: 'Timing menu' })).toHaveCount(0);

  await page.goto('/config');
  await expect(page).not.toHaveURL(/config/);
  await page.goto('/CFM26/100m/config');
  await expect(page).toHaveURL(/\/CFM26\/100m\/live$/);

  expect((await request.get('/api/config')).status()).toBe(403);
  expect((await request.post('/api/shutdown', { data: { force: true } })).status()).toBe(403);
});

test('another computer only sees the open competitions, as they open and close', async ({ page, playwright, baseURL }) => {
  writeFiles({ 'Old/100m/config.yaml': 'access: locked\n', 'CFM26/200m/config.yaml': 'access: locked\n' });
  // No list: the first open event at once, the others from the title
  await page.goto('/');
  await expect(page).toHaveURL(/\/CFM26\/100m\/live$/);
  await page.getByRole('button', { name: 'CFM26 · 100m' }).click();
  const chooser = page.getByRole('dialog');
  await expect(chooser.getByRole('combobox').first().locator('option:not([disabled])')).toHaveText(['CFM26']);
  await chooser.getByRole('combobox').nth(1).selectOption('200m');
  await expect(page).toHaveURL(/\/CFM26\/200m\/live$/);
  // Then the last one shown
  await page.goto('/?open=results');
  await expect(page).toHaveURL(/\/CFM26\/200m\/results$/);

  // An event already closed of an open competition can still be read, not those of a closed one
  await page.goto('/CFM26/200m/results');
  await expect(page.getByText('CFM26 · 200m')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Choose' })).toHaveCount(0);
  await page.goto('/Old/100m/results');
  await page.getByRole('link', { name: 'Choose' }).click();
  await expect(page).toHaveURL(/\/CFM26\/100m\/results$/);

  // Closed from the computer of the app: the page open on it follows
  await page.goto('/CFM26/100m/results');
  await expect(page.getByText('Léa Martin')).toBeVisible();
  const local = await playwright.request.newContext({ baseURL, extraHTTPHeaders: {} });
  const url = '/api/competitions/CFM26/100m/settings';
  const { settings } = await (await local.get(url)).json();
  expect((await local.put(url, { data: { settings: { ...settings, access: 'locked' } } })).status()).toBe(200);
  await expect(page.getByText('Léa Martin')).toHaveCount(0);
  await page.goto('/');
  await expect(page.getByText('No competition is open at the moment.')).toBeVisible();
  await local.dispose();
});

test('fits a phone, upright and on its side, the sponsors in a thin band at the bottom', async ({ page }) => {
  const svg = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="64"><rect width="200" height="64" fill="${color}"/></svg>`;
  writeFiles({
    'sponsors/bank.svg': svg('teal'),
    'sponsors/town.svg': svg('red'),
    'sponsors/club.svg': svg('navy'),
    'sponsors/sponsors.yaml': 'images:\n  town.svg: right\n  club.svg: top-left\n',
    'CFM26/100m/CFM26-100m-results.csv':
      'bib;name;start;finish;status;updated\n12;Léa Martin;2026-11-05T10:00:00Z;2026-11-05T10:00:10Z;OK;2026-11-05T10:00:10Z\n',
  });
  for (const viewport of [{ width: 390, height: 664 }, { width: 750, height: 342 }]) {
    await page.setViewportSize(viewport);
    for (const name of ['live', 'results']) {
      await page.goto(`/CFM26/100m/${name}`);
      await expect(page.getByText('Léa Martin')).toBeVisible();
      const band = page.getByTestId('sponsors-bottom');
      for (const sponsor of ['bank', 'town', 'club']) await expect(band.getByRole('img', { name: sponsor })).toHaveCount(1);
      await expect(page.getByTestId('sponsors-right')).toHaveCount(0);
      await expect(page.getByTestId('sponsors-top-left')).toHaveCount(0);
      expect((await band.boundingBox())!.height).toBeLessThan(45);
      // Nothing wider than the screen, which would make the browser of the phone show the page smaller
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
    }
  }
  // The runs left out of the ranking are in the details
  await page.setViewportSize({ width: 390, height: 664 });
  await expect(page.getByRole('columnheader', { name: 'Runs' })).toBeHidden();
  await page.getByRole('button', { name: 'Léa Martin' }).click();
  await expect(page.getByTestId('details-runs')).toBeVisible();
});

test('another computer sees the bracket of finals, without its export', async ({ page, browser, baseURL }) => {
  writeFiles({
    'CFM26/100m/CFM26-100m-results.csv':
      'bib;name;start;finish;status\n7;Hugo Guérin;2026-11-05T10:00:00Z;2026-11-05T10:00:11Z;OK\n12;Léa Martin;2026-11-05T10:00:00Z;2026-11-05T10:00:12Z;OK\n',
    'CFM26/Finals/config.yaml': 'format: finals\nfinalsSource: 100m\n',
  });
  await page.goto('/CFM26/Finals/results');
  await expect(page.getByTestId('bracket')).toContainText('Léa Martin');
  const exportButton = /Export the bracket/;
  await expect(page.getByRole('button', { name: exportButton })).toHaveCount(0);

  // Still there on the computer of the app
  const local = await browser.newContext({ baseURL, locale: 'en-US', extraHTTPHeaders: {} });
  const own = await local.newPage();
  await own.goto('/CFM26/Finals/results');
  await expect(own.getByRole('button', { name: exportButton })).toBeVisible();
  await local.close();
});
