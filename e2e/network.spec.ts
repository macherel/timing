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
