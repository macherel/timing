import { expect, test } from '@playwright/test';
import { resetServer, resetWorkDir, writeFiles, SAMPLE } from './helpers';

const RESULTS_HEADER = 'bib;name;start;finish;status;updated';

test.beforeEach(async ({ request }) => {
  resetWorkDir({ ...SAMPLE, 'CFM26/100m/others.csv': 'bib;name\n30;Zoé Petit\n' });
  await resetServer(request);
  writeFiles({
    'CFM26/100m/CFM26-100m-results.csv': [
      RESULTS_HEADER,
      '7;Hugo Guérin;2026-11-05T10:00:00Z;2026-11-05T10:00:12.000Z;OK;2026-11-05T10:00:12Z',
      '7;Hugo Guérin;2026-11-05T10:05:00Z;2026-11-05T10:05:11.500Z;OK;2026-11-05T10:05:11Z',
      '12;Léa Martin;2026-11-05T10:01:00Z;2026-11-05T10:01:10.250Z;OK;2026-11-05T10:01:10Z',
      '21;Jean-Luc Martin;2026-11-05T10:02:00Z;;DQ;2026-11-05T10:02:05Z',
      '21;Jean-Luc Martin;2026-11-05T10:03:00Z;2026-11-05T10:03:05Z;INVALID;2026-11-05T10:03:05Z',
    ].join('\n'),
  });
});

test('shows the whole ranking, then the participants who did not run yet', async ({ page }) => {
  await page.goto('/CFM26/100m/results');
  const rows = page.locator('main table tbody tr');
  await expect(rows).toHaveCount(4);
  const cells = async (index: number) => (await rows.nth(index).locator('td').allTextContents()).map((text) => text.trim());
  expect(await cells(0)).toEqual(['1', '12', 'Léa Martin', '10.25', '1']);
  expect(await cells(1)).toEqual(['2', '7', 'Hugo Guérin', '11.50', '2']);
  expect(await cells(2)).toEqual(['–', '21', 'Jean-Luc Martin', '—', '1']);
  expect(await cells(3)).toEqual(['–', '30', 'Zoé Petit', '—', '0']);
  // The title bar, the search and the header of the table stay visible while the page scrolls
  await expect(page.locator('nav.nav')).toHaveCSS('position', 'sticky');
  await expect(page.locator('main .head')).toHaveCSS('position', 'sticky');
  await expect(page.locator('main table thead th').first()).toHaveCSS('position', 'sticky');
  // The results page comes between the race page and the live page in the switch
  expect(await page.locator('.page-switch .option').evaluateAll((links) => links.map((link) => link.getAttribute('aria-label')))).toEqual([
    'Race',
    'Results',
    'Live',
  ]);
  // Reached from the race / live / results switch
  await page.goto('/CFM26/100m/live');
  await page.getByRole('link', { name: 'Results' }).click();
  await expect(page).toHaveURL(/\/CFM26\/100m\/results$/);
});

test('finds a participant and goes to their row', async ({ page }) => {
  await page.goto('/CFM26/100m/results');
  const search = page.getByTestId('ranking-search');
  await search.fill('hug');
  await page.getByRole('list', { name: 'Participants found' }).getByRole('button', { name: /Hugo Guérin/ }).click();
  await expect(page.locator('tr.found')).toHaveAttribute('data-bib', '7');
  await expect(search).toHaveValue('');
  // Enter goes to the first match
  await search.fill('zoe');
  await search.press('Enter');
  await expect(page.locator('tr.found')).toHaveAttribute('data-bib', '30');
  await search.fill('nobody');
  await expect(page.getByText('No participant found')).toBeVisible();
});

test('shows the details of a participant, with all their runs', async ({ page }) => {
  await page.goto('/CFM26/100m/results');
  await page.getByRole('button', { name: 'Jean-Luc Martin' }).click();
  const dialog = page.getByRole('dialog', { name: '21 Jean-Luc Martin' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('details-rank')).toHaveText('–');
  const runs = dialog.getByTestId('details-runs').locator('tbody tr');
  await expect(runs).toHaveCount(2);
  await expect(runs.nth(0)).toContainText('Failed');
  await expect(runs.nth(1)).toContainText('Invalid');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: 'Hugo Guérin' }).click();
  const hugo = page.getByRole('dialog', { name: '7 Hugo Guérin' });
  await expect(hugo.getByTestId('details-rank')).toHaveText('2');
  await expect(hugo.locator('tr.best')).toContainText('11.50');
  await hugo.getByRole('button', { name: 'Close' }).click();
  await expect(hugo).toBeHidden();
});
