import fs, { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { PORT, WORK_DIR } from './env';
import { chooseLine, cross, getReady, participantInput, readFile, resetServer, resetWorkDir, writeFiles } from './helpers';

const START = '2026-11-05T10:00:00Z';
/** The ranking that gives the finalists: bib 1 first, and so on. */
const qualification = (count: number) => {
  const bibs = Array.from({ length: count }, (_, index) => index + 1);
  return {
    'CFM26/100m/all.csv': ['bib;name', ...bibs.map((bib) => `${bib};Rider ${bib}`)].join('\n'),
    'CFM26/100m/CFM26-100m-results.csv': ['bib;name;start;finish;status', ...bibs.map((bib) => `${bib};Rider ${bib};${START};2026-11-05T10:00:${10 + bib}Z;OK`)].join('\n'),
  };
};
const setup = async (request: APIRequestContext, count: number, config: string) => {
  resetWorkDir({ ...qualification(count), 'CFM26/Finals/config.yaml': config });
  await resetServer(request);
};

/** Runs a finalist on the race page: a time, or a failed run. */
async function run(page: Page, request: APIRequestContext, bib: string, failed = false): Promise<void> {
  await participantInput(page).fill(bib);
  await page.getByRole('option', { name: `Rider ${bib}` }).click();
  await page.getByRole('button', { name: 'Ready to start' }).click();
  await expect(page.getByText('Waiting for the start…')).toBeVisible();
  await cross(request, 'start');
  await expect(page.getByRole('timer')).toBeVisible();
  if (failed) {
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Failed', exact: true }).click();
  } else {
    await cross(request, 'finish');
  }
  await expect(page.getByRole('timer')).toHaveCount(0);
  // Once the result is known: a run left, none, or the duel over, which clears the participant
  await expect(async () => {
    const cleared = (await participantInput(page).inputValue()) === '';
    expect(cleared || (await page.getByTestId('finals-no-run').or(page.getByRole('button', { name: 'Ready to start' })).count()) > 0).toBe(true);
  }).toPass();
}

test('makes an event finals from its settings, with a participant set aside', async ({ page, request }) => {
  await setup(request, 6, '');
  await page.goto('/CFM26/Finals/config');
  await page.getByText('Knockout finals', { exact: true }).click();
  await page.getByTestId('finals-source').selectOption('100m');
  await page.getByTestId('finalists-input').fill('4');
  await page.getByTestId('small-final').check();
  await expect(page.getByTestId('wait-for-opponent')).toBeChecked();
  const list = page.getByTestId('finalists').getByRole('listitem');
  await expect(list).toHaveCount(4);
  await list.filter({ hasText: 'Rider 2' }).getByRole('checkbox').check();
  // The next one of the ranking takes the place
  await expect(list).toHaveCount(5);
  await expect(list.last()).toContainText('Rider 5');
  await page.screenshot({ path: test.info().outputPath('settings.png'), fullPage: true });
  await page.getByRole('button', { name: 'Save' }).click();

  await page.goto('/CFM26/Finals/live');
  await expect(page.getByTestId('duel-semifinal-1')).toContainText(/1\s*Rider 1.*5\s*Rider 5/s);
  await expect(page.getByTestId('duel-semifinal-2')).toContainText(/3\s*Rider 3.*4\s*Rider 4/s);
  await expect(page.getByTestId('duel-small-final')).toContainText('To be decided');
});

test('runs the rounds one after the other, the live page showing the bracket', async ({ page, request }) => {
  await setup(request, 6, 'format: finals\nfinalsSource: 100m\nfinalists: 6\nsmallFinal: true\nwaitForOpponent: false\n');
  const live = await page.context().newPage();
  await page.goto('/CFM26/Finals/race');
  await chooseLine(page);
  await live.goto('/CFM26/Finals/live');
  // A dash facing an exempt finalist, on the live and the race pages
  await expect(live.getByTestId('duel-quarterfinal-1').locator('.side').nth(1)).toHaveText('–');
  await expect(page.getByTestId('duel-quarterfinal-1').last().locator('.side').nth(1)).toHaveText('–');

  // Only the participants of the current round: the first two are exempt
  await participantInput(page).click();
  await expect(page.getByRole('option')).toHaveCount(4);
  await run(page, request, '4', true);
  // Selected alone, not shown on the live page until ready
  await participantInput(page).fill('5');
  await page.getByRole('option', { name: 'Rider 5' }).click();
  const card = live.locator('.lane');
  await live.waitForTimeout(300);
  await expect(card).toHaveClass(/finished/);
  await expect(card).toContainText('4 Rider 4');
  await page.getByRole('button', { name: 'Ready to start' }).click();
  await expect(card).toContainText('Quarterfinal 2 · against 4 Rider 4');
  await cross(request, 'start');
  await cross(request, 'finish');
  await expect(page.getByRole('timer')).toHaveCount(0);
  await run(page, request, '3');
  await run(page, request, '6', true);

  await expect(page.getByTestId('finals').getByRole('heading', { level: 3 })).toHaveText('Current round: Semifinals');
  await participantInput(page).fill('');
  await expect(page.getByRole('option')).toHaveCount(4);
  await run(page, request, '1', true);
  await run(page, request, '5');
  await page.screenshot({ path: test.info().outputPath('race.png'), fullPage: true });
  await run(page, request, '2');
  await run(page, request, '3', true);
  await expect(page.getByTestId('finals').getByRole('heading', { level: 3 })).toHaveText('Current round: Small final');
  await run(page, request, '1');
  await live.screenshot({ path: test.info().outputPath('live.png'), fullPage: true });
  await run(page, request, '3', true);
  await run(page, request, '5');
  // No podium before the end of the final
  await expect(live.getByTestId('finals-podium')).toHaveCount(0);
  await run(page, request, '2', true);

  await expect(page.getByText('The finals are over.')).toBeVisible();
  // The ranking of the finals is on the results page, not on the live page
  await expect(live.getByTestId('duel-final').locator('.winner')).toContainText('Rider 5');
  // The podium with its movement, left out of the tests otherwise
  await live.emulateMedia({ reducedMotion: 'no-preference' });
  // Once the announcements of the winners, run here one just after the other, are over: closed at once
  await expect(async () => {
    await live.keyboard.press('Escape');
    await expect(live.getByTestId('finals-podium')).toBeVisible({ timeout: 700 });
  }).toPass({ timeout: 30_000 });
  await expect(live.getByTestId('finals-podium').getByRole('listitem')).toHaveText([/Rider 5\s*1/, /Rider 2\s*2/, /Rider 1\s*3/], { timeout: 30_000 });
  await expect(live.getByTestId('finals-podium')).toHaveClass(/animated/);
  await live.screenshot({ path: test.info().outputPath('podium-start.png') });
  await live.waitForTimeout(3500);
  await live.screenshot({ path: test.info().outputPath('podium-animated.png') });
  await expect(live.getByTestId('finals-places')).toHaveCount(0);
  await expect(live.getByText('For information only')).toHaveCount(0);
  await live.screenshot({ path: test.info().outputPath('live-over.png'), fullPage: true });
  await live.goto('/CFM26/Finals/results');
  await expect(live.locator('.ranking-table tbody tr')).toHaveText([/Rider 5/, /Rider 2/, /Rider 1/, /Rider 3/, /Rider 4/, /Rider 6/]);
  await live.screenshot({ path: test.info().outputPath('results.png'), fullPage: true });

  // The export is the bracket as a PDF, from the results page and the data tab, which has no UDA export
  const exportPdf = async (name: string) => {
    const downloading = live.waitForEvent('download');
    await live.getByTestId('finals-pdf').click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe('CFM26-Finals-finals.pdf');
    const path = test.info().outputPath(name);
    await download.saveAs(path);
    expect(readFileSync(path, 'latin1')).toMatch(/^%PDF-/);
  };
  await exportPdf('results.pdf');
  await live.goto('/CFM26/Finals/config/data');
  await expect(live.getByText('CFM26-Finals-results.csv')).toBeVisible();
  await expect(live.getByText('CFM26-Finals-uda-results.csv')).toHaveCount(0);
  await expect(live.getByRole('link', { name: 'UDA export' }).or(live.getByRole('tab', { name: 'UDA export' }))).toHaveCount(0);
  await exportPdf('data.pdf');
  await live.screenshot({ path: test.info().outputPath('data.png'), fullPage: true });
});

test('has three finalists meet each other', async ({ page, request }) => {
  await setup(request, 3, 'format: finals\nfinalsSource: 100m\nwaitForOpponent: false\n');
  const live = await page.context().newPage();
  await live.goto('/CFM26/Finals/live');
  await page.goto('/CFM26/Finals/race');
  await chooseLine(page);
  await expect(page.getByTestId('finals')).toContainText('in any order');
  // Not the order of the bracket: 1-2, then 2-3, then 1-3
  for (const [index, [winner, loser]] of [['1', '2'], ['2', '3'], ['3', '1']].entries()) {
    // No podium before the last duel is over
    await expect(live.getByTestId('finals-podium')).toHaveCount(0);
    await participantInput(page).fill('');
    await expect(page.getByRole('option')).toHaveCount(3);
    if (index === 0) {
      await participantInput(page).fill('1');
      await page.getByRole('option', { name: 'Rider 1' }).click();
      await expect(page.getByTestId('opponents').getByRole('radio')).toHaveCount(2);
      await page.getByTestId('opponents').getByText('2 Rider 2').click();
      await page.screenshot({ path: test.info().outputPath('opponents.png'), fullPage: true });
      await page.getByRole('button', { name: 'Ready to start' }).click();
      await expect(page.getByText('Waiting for the start…')).toBeVisible();
      await cross(request, 'start');
      await expect(page.getByRole('timer')).toBeVisible();
      await cross(request, 'finish');
      await expect(page.getByTestId('duel-round-robin-3').first().locator('.result')).toHaveCount(1);
    } else await run(page, request, winner);
    // 1 and 2 fail the duel they lose, 3 only runs slower: 3 has the most valid results
    if (loser !== '3') await run(page, request, loser, true);
    else {
      await participantInput(page).fill(loser);
      await page.getByRole('option', { name: `Rider ${loser}` }).click();
      await page.getByRole('button', { name: 'Ready to start' }).click();
      await expect(page.getByText('Waiting for the start…')).toBeVisible();
      await cross(request, 'start');
      await page.waitForTimeout(1500);
      await cross(request, 'finish');
      await expect(page.getByRole('timer')).toHaveCount(0);
    }
    // The duel run, in the bracket of the race page: the next participant chosen in its duel left, not in this one
    const duel = page.locator('[data-testid^="duel-round-robin-"]').filter({ hasText: `Rider ${winner}` }).filter({ hasText: `Rider ${loser}` }).first();
    await expect(duel.locator('.result.mono:not(.clock)')).toHaveCount(2);
  }
  await expect(live.getByTestId('duel-round-robin-3').locator('.winner')).toHaveCount(1);
  await expect(live.getByTestId('finals-places')).toHaveCount(0);
  // The podium, still there when the page is opened again
  const podium = live.getByTestId('finals-podium').getByRole('listitem');
  // The second and the third depend on the times measured
  await expect(podium).toHaveText([/3\s*Rider 3\s*1/, /Rider [12]\s*2/, /Rider [12]\s*3/], { timeout: 30_000 });
  await live.reload();
  await expect(podium).toHaveCount(3);
  await expect(live.getByTestId('finals-podium')).not.toHaveClass(/animated/);
  await live.screenshot({ path: test.info().outputPath('robin.png'), fullPage: true });
  await live.setViewportSize({ width: 390, height: 800 });
  await live.screenshot({ path: test.info().outputPath('robin-phone.png'), fullPage: true });
  await live.setViewportSize({ width: 1920, height: 1080 });
  await live.screenshot({ path: test.info().outputPath('robin-large.png'), fullPage: true });
  await live.goto('/CFM26/Finals/results');
  await expect(live.locator('.ranking-table tbody tr').first()).toContainText('Rider 3');
});

test('has two of three finalists meet as soon as both are ready, in any order', async ({ page, request }) => {
  await setup(request, 3, 'format: finals\nfinalsSource: 100m\nannouncements: false\n');
  const other = await page.context().newPage();
  const live = await page.context().newPage();
  await live.goto('/CFM26/Finals/live');
  for (const [tab, line] of [[page, 'Line 1'], [other, 'Line 2']] as const) {
    await tab.goto('/CFM26/Finals/race');
    await chooseLine(tab, line);
  }
  const select = async (tab: Page, bib: string) => {
    await participantInput(tab).fill(bib);
    await tab.getByRole('option', { name: `Rider ${bib}` }).click();
  };
  const duels = async (first: string, second: string) => {
    await select(page, first);
    await expect(page.getByRole('button', { name: 'Ready to start' })).toBeDisabled();
    await select(other, second);
    await page.getByRole('button', { name: 'Ready to start' }).click();
    await expect(page.getByText(/Start blocked/)).toBeVisible();
    await other.getByRole('button', { name: 'Ready to start' }).click();
    for (const tab of [page, other]) await expect(tab.getByText('Waiting for the start…')).toBeVisible();
    for (const line of ['Line 1', 'Line 2']) await cross(request, 'start', undefined, line);
    for (const tab of [page, other]) await expect(tab.getByRole('timer')).toBeVisible();
    await expect(live.locator('.finals .clock')).toHaveCount(2);
    await cross(request, 'finish', undefined, 'Line 1');
    await page.waitForTimeout(300);
    await cross(request, 'finish', undefined, 'Line 2');
    for (const tab of [page, other]) await expect(participantInput(tab)).toHaveValue('');
  };
  // Both possible opponents of 1 are shown on the other line
  await select(page, '1');
  await expect(other.getByTestId('finals').locator('.rounds').first().locator('.highlighted')).toHaveCount(2);
  // The first of them on a line will be the opponent: nothing to choose, but not ready before
  await expect(page.getByTestId('opponents')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ready to start' })).toBeDisabled();
  await expect(page.getByTestId('duel-blocked')).toHaveText(/Waiting for (2 Rider 2 \/ 3 Rider 3|3 Rider 3 \/ 2 Rider 2) on another line/);
  await other.screenshot({ path: test.info().outputPath('robin-awaited.png'), fullPage: true });
  // Unless the operator allows it anyway: the start does not wait for the opponent either
  await page.getByTestId('allow-anyway').click();
  await page.getByRole('button', { name: 'Ready to start' }).click();
  await expect(page.getByText('Waiting for the start…')).toBeVisible();
  await expect(page.getByText(/Start blocked/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel' }).click();

  await duels('1', '2');
  await duels('1', '3');
  await duels('2', '3');
  // The podium without its animation, as the announcements are turned off
  await expect(live.getByTestId('finals-podium')).toBeVisible();
  await expect(live.getByTestId('finals-podium')).not.toHaveClass(/animated/);
  // The ranking of the finals is on the results page, not on the live page
  await expect(live.getByTestId('duel-round-robin-1').locator('.winner')).toHaveCount(1);
  await expect(live.getByTestId('finals-places')).toHaveCount(0);
  await expect(live.getByText('For information only')).toHaveCount(0);
});

test('blocks the start of a finalist until their opponent is ready too', async ({ page, request }) => {
  await setup(request, 2, 'format: finals\nfinalsSource: 100m\n');
  const other = await page.context().newPage();
  const live = await page.context().newPage();
  await live.goto('/CFM26/Finals/live');
  for (const [tab, line, bib] of [[page, 'Line 1', '1'], [other, 'Line 2', '2']] as const) {
    await tab.goto('/CFM26/Finals/race');
    await chooseLine(tab, line);
    await participantInput(tab).fill(bib);
    await tab.getByRole('option', { name: `Rider ${bib}` }).click();
    // Not ready before the duel is formed, then announced on the live page
    if (bib === '1') {
      await expect(page.getByTestId('duel-blocked').locator('span')).toHaveText('Waiting for 2 Rider 2 on another line: the start is possible once both finalists of the duel are selected.');
      await expect(page.getByRole('button', { name: 'Ready to start' })).toBeDisabled();
    }
  }
  await expect(page.getByTestId('duel-blocked').locator('span')).toHaveText('The duel is being announced on the live page…');
  await expect(page.getByRole('button', { name: 'Ready to start' })).toBeDisabled();
  await expect(live.getByTestId('announcement')).toHaveClass(/versus/);
  await expect(page.getByTestId('duel-blocked')).toHaveCount(0, { timeout: 8000 });
  await expect(live.getByTestId('announcement')).toHaveCount(0);
  const ready = (tab: Page) => tab.getByRole('button', { name: 'Ready to start' }).click();
  const blocked = 'Start blocked: waiting for 2 Rider 2…';
  await ready(page);
  await expect(page.getByText(blocked)).toBeVisible();
  await expect(live.getByText(blocked)).toBeVisible();
  await cross(request, 'start', undefined, 'Line 1');
  await expect(page.getByText(blocked)).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('blocked.png'), fullPage: true });
  await live.screenshot({ path: test.info().outputPath('blocked-live.png'), fullPage: true });

  await ready(other);
  await expect(other.getByText('Waiting for the start…')).toBeVisible();
  await expect(page.getByText('Waiting for the start…')).toBeVisible();
  for (const line of ['Line 1', 'Line 2']) await cross(request, 'start', undefined, line);
  await expect(page.getByRole('timer')).toBeVisible();
  await expect(other.getByRole('timer')).toBeVisible();
  for (const line of ['Line 1', 'Line 2']) await cross(request, 'finish', undefined, line);
  await expect(page.getByRole('timer')).toHaveCount(0);
});

test('highlights the opponent of a finalist selected on another line', async ({ page, request }) => {
  await setup(request, 8, 'format: finals\nfinalsSource: 100m\n');
  const other = await page.context().newPage();
  for (const [tab, line] of [[page, 'Line 1'], [other, 'Line 2']] as const) {
    await tab.goto('/CFM26/Finals/race');
    await chooseLine(tab, line);
  }
  await participantInput(other).click();
  await expect(other.getByRole('option')).toHaveCount(8);
  await expect(other.getByTestId('awaited')).toHaveCount(0);
  await participantInput(other).blur();

  await participantInput(page).fill('3');
  await page.getByRole('option', { name: 'Rider 3' }).click();
  // 3 meets 6
  const duel = other.getByTestId('duel-quarterfinal-4').first();
  await expect(duel.locator('.highlighted')).toHaveText(/6\s*Rider 6/);
  await participantInput(other).click();
  await expect(other.getByTestId('awaited')).toHaveText('Opponent of 3 Rider 3');
  await expect(other.getByRole('option', { selected: true })).toContainText('Rider 6');
  await other.screenshot({ path: test.info().outputPath('awaited.png'), fullPage: true });
  await participantInput(other).press('Enter');
  await expect(participantInput(other)).toHaveValue('6 · Rider 6');
  // Both are on a line: nobody is awaited
  await expect(duel.locator('.highlighted')).toHaveCount(0);
});

test('forgets the last result of a line on the live page when the finals start over', async ({ page, request }) => {
  await setup(request, 2, 'format: finals\nfinalsSource: 100m\nwaitForOpponent: false\n');
  const live = await page.context().newPage();
  await live.goto('/CFM26/Finals/live');
  await page.goto('/CFM26/Finals/race');
  await chooseLine(page);
  await run(page, request, '1');
  const card = live.locator('.lane');
  await expect(card.locator('.clock.done')).toBeVisible();
  await page.locator('.picker .clear').click();

  expect((await request.post('/api/competitions/CFM26/Finals/finals/restart')).ok()).toBe(true);
  await expect(card).toContainText('Waiting');
  await expect(card).not.toContainText('Rider 1');
  // Selected again alone, not shown until ready, without the time dropped
  await participantInput(page).fill('1');
  await page.getByRole('option', { name: 'Rider 1' }).click();
  await live.waitForTimeout(300);
  await expect(card).toContainText('Waiting');
  await expect(card.locator('.clock.done')).toHaveCount(0);

  // The results file removed by hand: the live page forgets the run once opened again
  await page.getByRole('button', { name: 'Ready to start' }).click();
  await expect(page.getByText('Waiting for the start…')).toBeVisible();
  await cross(request, 'start');
  await cross(request, 'finish');
  await expect(card.locator('.clock.done')).toBeVisible();
  await expect.poll(() => readFile('CFM26/Finals/CFM26-Finals-results.csv')).toContain(';final');
  fs.rmSync(path.join(WORK_DIR, 'CFM26/Finals/CFM26-Finals-results.csv'));
  await live.reload();
  await expect(card).toContainText('Waiting');
  await expect(card.locator('.clock.done')).toHaveCount(0);
});

test('clears the participants once their duel is over, and highlights the opponent again for the next one', async ({ page, request }) => {
  await setup(request, 4, 'format: finals\nfinalsSource: 100m\n');
  const other = await page.context().newPage();
  const tabs = [[page, 'Line 1'], [other, 'Line 2']] as const;
  for (const [tab, line] of tabs) {
    await tab.goto('/CFM26/Finals/race');
    await chooseLine(tab, line);
  }
  const choose = async (tab: Page, bib: string) => {
    await participantInput(tab).fill(bib);
    await tab.getByRole('option', { name: `Rider ${bib}` }).click();
  };
  // Another participant who can run is selected here: the opponent is highlighted all the same
  await choose(other, '2');
  await choose(page, '1');
  const highlighted = other.getByTestId('bracket').first().locator('.highlighted');
  await expect(highlighted).toHaveText(/Rider 4/);
  await highlighted.locator('button.who').click();
  await expect(participantInput(other)).toHaveValue('4 · Rider 4');
  await expect(highlighted).toHaveCount(0);

  for (const [tab] of tabs) await tab.getByRole('button', { name: 'Ready to start' }).click();
  for (const [tab] of tabs) await expect(tab.getByText('Waiting for the start…')).toBeVisible();
  for (const [, line] of tabs) await cross(request, 'start', undefined, line);
  await cross(request, 'finish', undefined, 'Line 1');
  // Clearly slower: the same time would be a tie, with one more run each
  await page.waitForTimeout(300);
  await cross(request, 'finish', undefined, 'Line 2');
  for (const [tab] of tabs) await expect(participantInput(tab)).toHaveValue('');
  // Opened again to change their result, they stay
  await page.getByTestId('recent-runs').getByRole('button', { name: 'Rider 1' }).click();
  await expect(participantInput(page)).toHaveValue('1 · Rider 1');
  await expect(page.getByTestId('finals-no-run')).toBeVisible();
  // Also when the finals are loaded again, e.g. the settings saved
  const { settings } = await (await request.get('/api/competitions/CFM26/Finals/settings')).json();
  const reloaded = page.waitForResponse((response) => response.url().endsWith('/Finals/finals'));
  expect((await request.put('/api/competitions/CFM26/Finals/settings', { data: { settings } })).ok()).toBe(true);
  await reloaded;
  await page.waitForTimeout(200);
  await expect(participantInput(page)).toHaveValue('1 · Rider 1');

  // Second duel: 2 on line 1, so 3 on line 2
  await choose(page, '2');
  await expect(highlighted).toHaveText(/Rider 3/);
  await participantInput(other).click();
  await expect(other.getByRole('option', { selected: true })).toContainText('Rider 3');
  await participantInput(other).press('Enter');
  await expect(participantInput(other)).toHaveValue('3 · Rider 3');
});

test('unblocks the start of a finalist whose page gets its own answer after the opponent is ready', async ({ page, request }) => {
  await setup(request, 2, 'format: finals\nfinalsSource: 100m\nannouncements: false\n');
  const other = await page.context().newPage();
  for (const [tab, line, bib] of [[other, 'Line 2', '2'], [page, 'Line 1', '1']] as const) {
    await tab.goto('/CFM26/Finals/race');
    await chooseLine(tab, line);
    await participantInput(tab).fill(bib);
    await tab.getByRole('option', { name: `Rider ${bib}` }).click();
  }
  // The opponent gets ready between the answer of the server and its arrival on the page
  await page.route('**/ready', async (route) => {
    const response = await route.fetch();
    expect((await response.json()).waitingFor).toMatchObject({ bib: '2' });
    // Not with the request of Playwright: it waits for the route callback to end
    const ready = await fetch(`http://127.0.0.1:${PORT}/api/lines/Line%202/ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ competition: 'CFM26', event: 'Finals', bib: '2' }),
    });
    expect(ready.ok).toBe(true);
    await page.waitForTimeout(300);
    await route.fulfill({ response });
  });
  const answered = page.waitForResponse('**/ready');
  await page.getByRole('button', { name: 'Ready to start' }).click();
  await answered;
  await page.waitForTimeout(200);
  await expect(page.getByText('Waiting for the start…')).toBeVisible();
});

/** The first semifinal, 1 against 4, run on lines 1 and 2; the lines of the live page show their results. */
async function firstSemifinal(page: Page, request: APIRequestContext, config: string) {
  await setup(request, 4, `format: finals\nfinalsSource: 100m\nfinalists: 4\n${config}`);
  const other = await page.context().newPage();
  const live = await page.context().newPage();
  await live.goto('/CFM26/Finals/live');
  await expect(live.locator('section.finals')).toBeVisible();
  const lane = (line: string) => live.locator('.lane').filter({ hasText: line });
  const announcement = live.getByTestId('announcement');
  for (const [tab, line, bib] of [[page, 'Line 1', '1'], [other, 'Line 2', '4']] as const) {
    await tab.goto('/CFM26/Finals/race');
    await chooseLine(tab, line);
    await participantInput(tab).fill(bib);
    await tab.getByRole('option', { name: `Rider ${bib}` }).click();
  }
  if (config.includes('announcements: false')) await expect(announcement).toHaveCount(0);
  else {
    await expect(announcement).toHaveClass(/versus/);
    await announcement.click();
  }
  for (const tab of [page, other]) await tab.getByRole('button', { name: 'Ready to start' }).click();
  for (const tab of [page, other]) await expect(tab.getByText('Waiting for the start…')).toBeVisible();
  for (const line of ['Line 1', 'Line 2']) await cross(request, 'start', undefined, line);
  // Rider 4 first: no tie
  await cross(request, 'finish', undefined, 'Line 2');
  await page.waitForTimeout(300);
  await cross(request, 'finish', undefined, 'Line 1');
  await expect(lane('Line 1')).toHaveClass(/finished/);
  await expect(lane('Line 2')).toHaveClass(/finished/);
  await expect(lane('Line 1')).toContainText('Rider 1');
  await expect(lane('Line 2')).toContainText('Rider 4');
  if (!config.includes('announcements: false')) {
    await expect(announcement).toHaveClass(/winner/);
    await announcement.click();
    await expect(announcement).toHaveCount(0);
  }
  return { other, live, lane, announcement };
}

test('shows the next duel on the lines of the live page once it is formed', async ({ page, request }) => {
  const { other, live, lane, announcement } = await firstSemifinal(page, request, '');
  // A finalist of the second semifinal selected on line 1: the live page does not change yet
  await participantInput(page).fill('2');
  await page.getByRole('option', { name: 'Rider 2' }).click();
  await live.waitForTimeout(500);
  await expect(lane('Line 1')).toHaveClass(/finished/);
  await expect(lane('Line 1')).toContainText('Rider 1');
  await expect(lane('Line 2')).toContainText('Rider 4');
  // Their opponent on line 2: the duel is formed, shown on the lines from the start of its announcement
  await participantInput(other).fill('3');
  await other.getByRole('option', { name: 'Rider 3' }).click();
  await expect(announcement).toHaveClass(/versus/);
  await expect(lane('Line 1')).toHaveClass(/selected/);
  await expect(lane('Line 1')).toContainText('Rider 2');
  await expect(lane('Line 2')).toHaveClass(/selected/);
  await expect(lane('Line 2')).toContainText('Rider 3');
});

test('shows on the live page a finalist allowed to start without their opponent, and clears the other lines', async ({ page, request }) => {
  const { live, lane } = await firstSemifinal(page, request, 'announcements: false\n');
  // A finalist of the second semifinal selected on line 1: the live page does not change yet
  await participantInput(page).fill('2');
  await page.getByRole('option', { name: 'Rider 2' }).click();
  await live.waitForTimeout(500);
  await expect(lane('Line 1')).toHaveClass(/finished/);
  await expect(lane('Line 1')).toContainText('Rider 1');
  await expect(lane('Line 2')).toContainText('Rider 4');
  // Allowed to start without their opponent: shown at once, the result of line 2 goes
  await page.getByTestId('allow-anyway').click();
  await expect(lane('Line 1')).toHaveClass(/selected/);
  await expect(lane('Line 1')).toContainText('Rider 2');
  await expect(lane('Line 2')).toHaveClass(/waiting/);
  await expect(lane('Line 2')).not.toContainText('Rider 4');
  // Let go: the results of the lines come back
  await page.getByTitle('Clear').click();
  await expect(lane('Line 1')).toHaveClass(/finished/);
  await expect(lane('Line 1')).toContainText('Rider 1');
  await expect(lane('Line 2')).toContainText('Rider 4');

  // Allowed again, ready, then cancelled: the results come back too
  await participantInput(page).fill('2');
  await page.getByRole('option', { name: 'Rider 2' }).click();
  await page.getByTestId('allow-anyway').click();
  await page.getByRole('button', { name: 'Ready to start' }).click();
  await expect(lane('Line 1')).toHaveClass(/ready/);
  await expect(lane('Line 2')).toHaveClass(/waiting/);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByTitle('Clear').click();
  await expect(lane('Line 1')).toHaveClass(/finished/);
  await expect(lane('Line 1')).toContainText('Rider 1');
  await expect(lane('Line 2')).toContainText('Rider 4');

  // Ready on their own, they start without waiting for their opponent
  await participantInput(page).fill('2');
  await page.getByRole('option', { name: 'Rider 2' }).click();
  await page.getByTestId('allow-anyway').click();
  await page.getByRole('button', { name: 'Ready to start' }).click();
  await expect(page.getByText('Waiting for the start…')).toBeVisible();
  await cross(request, 'start', undefined, 'Line 1');
  await expect(page.getByRole('timer')).toBeVisible();
  await expect(lane('Line 1')).toHaveClass(/running/);
  // Their run over, the result of the duel before does not come back on line 2
  await cross(request, 'finish', undefined, 'Line 1');
  await expect(page.getByRole('timer')).toHaveCount(0);
  await expect(lane('Line 1')).toHaveClass(/finished/);
  await expect(lane('Line 1')).toContainText('Rider 2');
  await live.waitForTimeout(300);
  await expect(lane('Line 2')).toHaveClass(/waiting/);
  await expect(lane('Line 2')).not.toContainText('Rider 4');
});

test('announces a duel and its winner on the whole screen of the live page, with the portraits', async ({ page, request }) => {
  // Twice the announcement of the duel, then that of its winner
  test.setTimeout(60_000);
  await setup(request, 2, 'format: finals\nfinalsSource: 100m\n');
  // A portrait added in the settings: a small red PNG, made smaller and sent as a JPEG
  await page.goto('/CFM26/Finals/config');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAYAAAAICAIAAABVpBlvAAAAEUlEQVR4nGM4oaGBhhgGgxAAtXk0gW7HQKEAAAAASUVORK5CYII=', 'base64');
  const row = page.getByTestId('finalists').getByRole('listitem').filter({ hasText: 'Rider 1' });
  await row.getByLabel('Add a portrait · 1 Rider 1').setInputFiles({ name: 'rider1.png', mimeType: 'image/png', buffer: png });
  // The generic portrait it had until then gives way to it once it is saved
  await expect(row.locator('img:not(.generic)')).toBeVisible();
  expect(fs.readdirSync(path.join(WORK_DIR, 'CFM26/Finals/portraits'))).toContain('1.jpg');

  const other = await page.context().newPage();
  const live = await page.context().newPage();
  await live.goto('/CFM26/Finals/live');
  await expect(live.locator('section.finals')).toBeVisible();
  for (const [tab, line, bib] of [[page, 'Line 1', '1'], [other, 'Line 2', '2']] as const) {
    await tab.goto('/CFM26/Finals/race');
    await chooseLine(tab, line);
    await participantInput(tab).fill(bib);
    await tab.getByRole('option', { name: `Rider ${bib}` }).click();
  }
  const announcement = live.getByTestId('announcement');
  await expect(announcement).toHaveClass(/versus/);
  await expect(announcement).toContainText('Final');
  await expect(announcement).toContainText('Rider 1');
  await expect(announcement).toContainText('Rider 2');
  // Rider 2 has none: a generic one instead
  await expect(announcement.locator('img')).toHaveCount(2);
  await expect(announcement.locator('img.generic')).toHaveCount(1);
  await live.waitForTimeout(1800);
  await live.screenshot({ path: test.info().outputPath('versus.png') });
  // A click closes it
  await announcement.click();
  await expect(announcement).toHaveCount(0);
  // Announced again once the duel is formed again: one of them let go, then selected again
  await other.getByTitle('Clear').click();
  await live.waitForTimeout(300);
  await participantInput(other).fill('2');
  await other.getByRole('option', { name: 'Rider 2' }).click();
  await expect(announcement).toHaveClass(/versus/);
  await announcement.click();
  await expect(announcement).toHaveCount(0);

  for (const tab of [page, other]) await tab.getByRole('button', { name: 'Ready to start' }).click();
  for (const tab of [page, other]) await expect(tab.getByText('Waiting for the start…')).toBeVisible();
  for (const line of ['Line 1', 'Line 2']) await cross(request, 'start', undefined, line);
  await expect(page.getByRole('timer')).toBeVisible();
  await cross(request, 'finish', undefined, 'Line 2');
  await page.waitForTimeout(300);
  await cross(request, 'finish', undefined, 'Line 1');
  await expect(announcement).toHaveClass(/winner/);
  await expect(announcement).toContainText('Winner');
  await expect(announcement.locator('.name')).toContainText('Rider 2');
  await expect(announcement.locator('.against')).toContainText('1 Rider 1');
  await live.waitForTimeout(2000);
  await live.screenshot({ path: test.info().outputPath('winner.png') });
  // Gone by itself
  await expect(announcement).toHaveCount(0, { timeout: 8000 });
  // Not again when the page opens again
  await live.reload();
  await expect(live.locator('section.finals')).toBeVisible();
  await live.waitForTimeout(500);
  await expect(announcement).toHaveCount(0);
});

test('shows the portraits in the bracket and on the lines of the live page, and no announcement when they are turned off', async ({ page, request }) => {
  await setup(request, 4, 'format: finals\nfinalsSource: 100m\nfinalists: 4\nannouncements: false\n');
  const live = await page.context().newPage();
  await live.goto('/CFM26/Finals/live');
  const bracket = live.getByTestId('bracket');
  // None has a portrait: the generic ones, one per finalist
  await expect(bracket.locator('img.avatar.generic')).toHaveCount(4);
  await live.screenshot({ path: test.info().outputPath('bracket.png') });

  const other = await page.context().newPage();
  for (const [tab, line, bib] of [[page, 'Line 1', '1'], [other, 'Line 2', '4']] as const) {
    await tab.goto('/CFM26/Finals/race');
    await chooseLine(tab, line);
    await participantInput(tab).fill(bib);
    await tab.getByRole('option', { name: `Rider ${bib}` }).click();
  }
  // On the cards of the lines too
  await expect(live.locator('.lane .lane-portrait')).toHaveCount(2);
  await live.screenshot({ path: test.info().outputPath('lanes.png') });
  await live.waitForTimeout(800);
  await expect(live.getByTestId('announcement')).toHaveCount(0);
});

test('announces a duel without portraits when they are turned off', async ({ page, request }) => {
  await setup(request, 2, 'format: finals\nfinalsSource: 100m\nlivePortraits: false\n');
  const live = await page.context().newPage();
  await live.goto('/CFM26/Finals/live');
  await expect(live.locator('section.finals')).toBeVisible();
  await expect(live.getByTestId('bracket').locator('img')).toHaveCount(0);
  const other = await page.context().newPage();
  for (const [tab, line, bib] of [[page, 'Line 1', '1'], [other, 'Line 2', '2']] as const) {
    await tab.goto('/CFM26/Finals/race');
    await chooseLine(tab, line);
    await participantInput(tab).fill(bib);
    await tab.getByRole('option', { name: `Rider ${bib}` }).click();
  }
  const announcement = live.getByTestId('announcement');
  await expect(announcement).toHaveClass(/versus/);
  await expect(announcement).toContainText('Rider 1');
  await expect(announcement).toContainText('Rider 2');
  await expect(announcement.locator('img')).toHaveCount(0);
  await live.waitForTimeout(1800);
  await live.screenshot({ path: test.info().outputPath('versus.png') });
});

test('only takes the participants of the source whose category matches the filter', async ({ page, request }) => {
  const bibs = [1, 2, 3, 4, 5, 6];
  resetWorkDir({
    'CFM26/100m/all.csv': ['bib;name;Age Group', ...bibs.map((bib) => `${bib};Rider ${bib};U16 ${bib % 2 ? 'F' : 'M'}`)].join('\n'),
    'CFM26/100m/CFM26-100m-results.csv': ['bib;name;start;finish;status', ...bibs.map((bib) => `${bib};Rider ${bib};${START};2026-11-05T10:00:${10 + bib}Z;OK`)].join('\n'),
    'CFM26/Finals/config.yaml': 'format: finals\nfinalsSource: 100m\nfinalists: 4\n',
  });
  await resetServer(request);
  await page.goto('/CFM26/Finals/config');
  const list = page.getByTestId('finalists').getByRole('listitem');
  await expect(list).toHaveCount(4);
  // The columns of the file are listed, to choose one
  const columns = page.getByTestId('filter-columns').getByRole('button');
  await expect(columns).toHaveText(['bib', 'name', 'Age Group']);
  await columns.filter({ hasText: 'Age Group' }).click();
  await expect(page.getByTestId('filter-column')).toHaveValue('Age Group');
  await page.getByTestId('filter-match').selectOption('endsWith');
  await page.getByTestId('filter-value').fill('F');
  // 1, 3 and 5 only
  await expect(list).toHaveCount(3);
  await expect(list.nth(1)).toContainText('Rider 3');
  await expect(page.getByTestId('finals-settings')).toContainText('3 of the 6 ranked participants match.');
  await page.screenshot({ path: test.info().outputPath('filter.png'), fullPage: true });
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => readFile('CFM26/Finals/config.yaml')).toContain('finalsFilter: {"column":"Age Group","match":"endsWith","value":"F"}');
  const { finals } = await (await request.get('/api/competitions/CFM26/Finals/finals')).json();
  expect(finals.finalists.map((finalist: { bib: string }) => finalist.bib)).toEqual(['1', '3', '5']);

  // A filter already on the category, whatever the title of its column, is still shown, and applied
  writeFiles({ 'CFM26/Finals/config.yaml': 'format: finals\nfinalsSource: 100m\nfinalists: 4\nfinalsFilter: { column: category, match: endsWith, value: M }\n' });
  await page.goto('/CFM26/Finals/config');
  await expect(page.getByTestId('filter-column')).toHaveValue('category');
  await expect(list).toHaveCount(3);
  await expect(list.nth(0)).toContainText('Rider 2');
});

test('lists the columns of the source for the filters before anyone is ranked in it', async ({ page, request }) => {
  resetWorkDir({
    'CFM26/100m/all.csv': 'ID;LastName;FirstName;Country\n1;One;Rider;FRA',
    'CFM26/Finals/config.yaml': 'format: finals\nfinalsSource: 100m\n',
  });
  await resetServer(request);
  await page.goto('/CFM26/Finals/config');
  await expect(page.getByTestId('ranked-filter-columns').getByRole('button')).toHaveText(['ID', 'LastName', 'FirstName', 'Country']);
});

test('gives a place of their own in the ranking of the finals only to the finalists who match a filter', async ({ page, request }) => {
  const bibs = [1, 2, 3, 4];
  // Rider 2 is a foreigner
  const run = (bib: number, duel: string, seconds: number) => `${bib};Rider ${bib};${START};2026-11-05T10:00:${seconds}Z;;OK;;;;${duel};`;
  resetWorkDir({
    'CFM26/100m/all.csv': ['bib;name;Nation', ...bibs.map((bib) => `${bib};Rider ${bib};${bib === 2 ? 'BEL' : 'FRA'}`)].join('\n'),
    'CFM26/100m/CFM26-100m-results.csv': ['bib;name;start;finish;status', ...bibs.map((bib) => `${bib};Rider ${bib};${START};2026-11-05T10:00:${10 + bib}Z;OK`)].join('\n'),
    'CFM26/Finals/config.yaml': 'format: finals\nfinalsSource: 100m\nfinalists: 4\nsmallFinal: true\n',
    // Over: Rider 2 wins the final against Rider 1, Rider 3 the small final against Rider 4
    'CFM26/Finals/CFM26-Finals-results.csv': [
      'bib;name;start;finish;distance;status;computer;line;updated;duel;qualified',
      run(1, 'semifinal-1', 11), run(4, 'semifinal-1', 14), run(2, 'semifinal-2', 12), run(3, 'semifinal-2', 13),
      run(3, 'small-final', 13), run(4, 'small-final', 14), run(2, 'final', 11), run(1, 'final', 12),
    ].join('\n'),
  });
  await resetServer(request);
  await page.goto('/CFM26/Finals/results');
  const rows = page.locator('.ranking-table tbody tr');
  // Each row: the place, the bib and the name
  const placed = (places: [number, number][]) => places.map(([rank, bib]) => new RegExp(`^\\s*${rank}\\s*${bib}\\s*Rider ${bib}`));
  await expect(rows).toHaveText(placed([[1, 2], [2, 1], [3, 3], [4, 4]]));

  await page.goto('/CFM26/Finals/config');
  await page.getByTestId('ranked-filter-column').fill('Nation');
  await page.getByTestId('ranked-filter-match').selectOption('equals');
  await page.getByTestId('ranked-filter-value').fill('FRA');
  await expect(page.getByTestId('finals-settings')).toContainText('3 of the 4 finalists match.');
  await expect(page.getByTestId('unranked')).toHaveCount(1);
  await expect(page.getByTestId('finalists').getByRole('listitem').filter({ hasText: 'Rider 2' })).toContainText('no place of their own');
  await page.screenshot({ path: test.info().outputPath('ranked-filter.png'), fullPage: true });
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => readFile('CFM26/Finals/config.yaml')).toContain('rankedFilter: {"column":"Nation","match":"equals","value":"FRA"}');

  // Rider 2 shares the place of Rider 1, the next one behind, after them
  const { finals } = await (await request.get('/api/competitions/CFM26/Finals/finals')).json();
  expect(finals.ranking).toEqual([
    { bib: '1', name: 'Rider 1', rank: 1 },
    { bib: '2', name: 'Rider 2', rank: 1, unranked: true },
    { bib: '3', name: 'Rider 3', rank: 2 },
    { bib: '4', name: 'Rider 4', rank: 3 },
  ]);
  await page.goto('/CFM26/Finals/results');
  await expect(rows).toHaveText(placed([[1, 1], [1, 2], [2, 3], [3, 4]]));
  // Marked after their name, everywhere it is shown
  await expect(page.locator('.ranking-table').getByTestId('unranked-mark')).toHaveCount(1);
  await expect(rows.nth(1).getByTestId('unranked-mark')).toHaveText('*');
  await expect(rows.nth(1).getByTestId('unranked-mark')).toHaveAttribute('title', 'no place of their own');
  await expect(page.getByTestId('duel-final').getByTestId('unranked-mark')).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath('ranked-results.png'), fullPage: true });
  await page.goto('/CFM26/Finals/live');
  await expect(page.getByTestId('duel-final').locator('.side').filter({ hasText: 'Rider 2' }).getByTestId('unranked-mark')).toBeVisible();
  // On the podium under the one whose place they share; it takes the place of the lines
  await expect(page.locator('.track')).toHaveCount(0);
  await expect(page.getByTestId('finals-podium').getByRole('listitem')).toHaveText([/Rider 1\s*2\s*Rider 2\s*1$/, /Rider 3\s*2$/, /Rider 4\s*3$/]);
  await page.screenshot({ path: test.info().outputPath('ranked-live.png'), fullPage: true });
  await page.goto('/CFM26/Finals/results');

  // The PDF: the bracket, then the ranking
  const downloading = page.waitForEvent('download');
  await page.getByTestId('finals-pdf').click();
  const file = test.info().outputPath('ranked.pdf');
  await (await downloading).saveAs(file);
  const pdf = readFileSync(file, 'latin1');
  expect(pdf.match(/\/Type \/Page\b/g)).toHaveLength(2);
  expect(pdf).toContain('(no place of their own) Tj');
});

test('disqualifies a finalist absent at their start: their opponent runs alone and wins', async ({ page, request }) => {
  await setup(request, 2, 'format: finals\nfinalsSource: 100m\nannouncements: false\n');
  const other = await page.context().newPage();
  for (const [tab, line, bib] of [[page, 'Line 1', '1'], [other, 'Line 2', '2']] as const) {
    await tab.goto('/CFM26/Finals/race');
    await chooseLine(tab, line);
    await participantInput(tab).fill(bib);
    await tab.getByRole('option', { name: `Rider ${bib}` }).click();
  }
  await other.screenshot({ path: test.info().outputPath('absent.png') });
  other.once('dialog', (dialog) => dialog.accept());
  await other.getByTestId('absent').click();
  await expect(participantInput(other)).toHaveValue('');
  await expect(other.getByTestId('duel-final').first()).toContainText('Failed');

  // Nobody to wait for: Rider 1 runs alone
  await page.getByRole('button', { name: 'Ready to start' }).click();
  await expect(page.getByText('Waiting for the start…')).toBeVisible();
  await cross(request, 'start', undefined, 'Line 1');
  await expect(page.getByRole('timer')).toBeVisible();
  await cross(request, 'finish', undefined, 'Line 1');
  await expect(page.getByTestId('duel-final').first().locator('.winner')).toContainText('Rider 1');
});

test('disqualifies a finalist absent at their start from the bracket, without selecting them', async ({ page, request }) => {
  await setup(request, 2, 'format: finals\nfinalsSource: 100m\nannouncements: false\n');
  await page.goto('/CFM26/Finals/race');
  await chooseLine(page, 'Line 1');
  await participantInput(page).fill('1');
  await page.getByRole('option', { name: 'Rider 1' }).click();
  const duel = page.getByTestId('duel-final').first();
  await expect(duel.getByTestId('bracket-absent')).toHaveCount(2);
  page.once('dialog', (dialog) => dialog.accept());
  await duel.locator('.side', { hasText: 'Rider 2' }).getByTestId('bracket-absent').click();
  await expect(duel).toContainText('Failed');
  // Rider 1 stays selected, and runs alone
  await expect(participantInput(page)).toHaveValue('1 · Rider 1');
  await expect(duel.getByTestId('bracket-absent')).toHaveCount(1);
  await getReady(page);
  await cross(request, 'start', undefined, 'Line 1');
  await expect(page.getByRole('timer')).toBeVisible();
  await cross(request, 'finish', undefined, 'Line 1');
  await expect(duel.locator('.winner')).toContainText('Rider 1');
});

test('qualifies a finalist without a run from the bracket, and cancels it', async ({ page, request }) => {
  await setup(request, 2, 'format: finals\nfinalsSource: 100m\nannouncements: false\n');
  const live = await page.context().newPage();
  await live.goto('/CFM26/Finals/live');
  await page.goto('/CFM26/Finals/race');
  await chooseLine(page, 'Line 1');
  const duel = page.getByTestId('duel-final').first();
  page.once('dialog', (dialog) => dialog.accept());
  await duel.locator('.side', { hasText: 'Rider 2' }).getByTestId('bracket-qualify').click();
  await expect(duel.locator('.winner')).toContainText('Rider 2');
  await expect(duel.getByTestId('qualified')).toHaveAttribute('title', 'Qualified');
  // The live page: the winner, without the ✅
  await expect(live.getByTestId('duel-final').locator('.winner')).toContainText('Rider 2');
  await expect(live.getByTestId('duel-final').getByTestId('qualified')).toHaveCount(0);
  await expect(duel.getByTestId('bracket-qualify')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('qualified.png'), fullPage: true });

  // The finals are over: the whole bracket has it
  await page.getByTestId('finals').locator('details summary').click();
  page.once('dialog', (dialog) => dialog.accept());
  await duel.getByTestId('bracket-unqualify').click();
  await expect(duel.getByTestId('qualified')).toHaveCount(0);
  await expect(duel.getByTestId('bracket-qualify')).toHaveCount(2);
});

test('lets no one go on from a duel where both are disqualified, shown with dashes on the live page', async ({ page, request }) => {
  await setup(request, 4, 'format: finals\nfinalsSource: 100m\nannouncements: false\n');
  const live = await page.context().newPage();
  await live.goto('/CFM26/Finals/live');
  await page.goto('/CFM26/Finals/race');
  await chooseLine(page, 'Line 1');
  const duel = page.getByTestId('duel-semifinal-1').first();
  for (const name of ['Rider 4', 'Rider 1']) {
    page.once('dialog', (dialog) => dialog.accept());
    await duel.locator('.side', { hasText: name }).getByTestId('bracket-absent').click();
    await expect(duel.locator('.side', { hasText: name })).toContainText('Failed');
  }
  // No run left for either, no tie break
  await expect(duel.getByTestId('bracket-absent')).toHaveCount(0);
  await expect(duel.locator('.winner')).toHaveCount(0);
  await expect(duel.locator('.tie')).toHaveCount(0);

  // The live page: dashes where there will be no value, Nobody facing the winner of the other semifinal
  const semifinal = live.getByTestId('duel-semifinal-1');
  await expect(semifinal.locator('.result')).toHaveText(['–', '–']);
  await expect(live.getByTestId('duel-final')).toContainText('–');
  await expect(live.getByTestId('duel-final')).not.toContainText('Nobody');
  await expect(page.getByTestId('duel-final').first()).toContainText('Nobody');
  await live.screenshot({ path: test.info().outputPath('both-disqualified.png'), fullPage: true });
});

test('shows the qualification places in the first round of the brackets, in every round or in none', async ({ page, request }) => {
  await setup(request, 6, 'format: finals\nfinalsSource: 100m\nfinalists: 6\n');
  const live = await page.context().newPage();
  await live.goto('/CFM26/Finals/live');
  // The first two are exempt from the first round: 1 meets the winner of 4-5 in a semifinal
  const seeds = (duel: string) => live.getByTestId(`duel-${duel}`).locator('.seed');
  await expect(seeds('quarterfinal-2')).toHaveText(['4', '5']);
  await expect(live.getByTestId('duel-semifinal-1')).toContainText('Rider 1');
  await expect(seeds('semifinal-1')).toHaveCount(0);

  await page.goto('/CFM26/Finals/config');
  await expect(page.getByTestId('bracket-seeds')).toHaveValue('first');
  await page.getByTestId('bracket-seeds').scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('settings.png') });
  await page.getByTestId('bracket-seeds').selectOption('all');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => readFile('CFM26/Finals/config.yaml')).toContain('bracketSeeds: all');
  await expect(seeds('semifinal-1')).toHaveText(['1']);
  await expect(seeds('quarterfinal-2')).toHaveText(['4', '5']);

  // Saving goes back to the race page
  await page.goto('/CFM26/Finals/config');
  await page.getByTestId('bracket-seeds').selectOption('none');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(live.locator('.seed')).toHaveCount(0);
});

test('sets how long the animations of the live page last', async ({ page, request }) => {
  await setup(request, 2, 'format: finals\nfinalsSource: 100m\n');
  await page.goto('/CFM26/Finals/config');
  await expect(page.getByTestId('duel-seconds')).toHaveValue('6.5');
  await page.getByTestId('duel-seconds').fill('2');
  await page.getByRole('button', { name: 'Save' }).click();
  // Refused by the field itself, nothing saved
  expect(await page.getByTestId('duel-seconds').evaluate((input: HTMLInputElement) => input.validity.rangeUnderflow)).toBe(true);
  expect(readFile('CFM26/Finals/config.yaml')).not.toContain('duelSeconds');
  await page.getByTestId('duel-seconds').fill('3');
  await page.getByTestId('winner-seconds').fill('');
  await page.getByTestId('podium-seconds').fill('4.5');
  await page.getByTestId('animation-seconds').scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('seconds.png') });
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => readFile('CFM26/Finals/config.yaml')).toMatch(/duelSeconds: 3\nwinnerSeconds: 7.5\npodiumSeconds: 4.5\n/);
  // Not shown without the announcements
  await page.goto('/CFM26/Finals/config');
  await page.getByTestId('announcements').uncheck();
  await expect(page.getByTestId('animation-seconds')).toHaveCount(0);
  page.on('dialog', (dialog) => dialog.accept());

  const live = await page.context().newPage();
  await live.goto('/CFM26/Finals/live');
  const other = await page.context().newPage();
  for (const [tab, line, bib] of [[page, 'Line 1', '1'], [other, 'Line 2', '2']] as const) {
    await tab.goto('/CFM26/Finals/race');
    await chooseLine(tab, line);
    await participantInput(tab).fill(bib);
    await tab.getByRole('option', { name: `Rider ${bib}` }).click();
  }
  // Over sooner than the usual 6.5 s, on the live page and on the race pages that wait for it
  await expect(live.getByTestId('announcement')).toHaveClass(/versus/);
  await expect(live.getByTestId('announcement')).toHaveCount(0, { timeout: 4500 });
  await expect(page.getByRole('button', { name: 'Ready to start' })).toBeEnabled({ timeout: 1000 });

  for (const tab of [page, other]) await tab.getByRole('button', { name: 'Ready to start' }).click();
  for (const tab of [page, other]) await expect(tab.getByText('Waiting for the start…')).toBeVisible();
  for (const line of ['Line 1', 'Line 2']) await cross(request, 'start', undefined, line);
  await cross(request, 'finish', undefined, 'Line 2');
  await cross(request, 'finish', undefined, 'Line 1');
  await expect(live.getByTestId('announcement')).toHaveClass(/winner/);
  await live.keyboard.press('Escape');
  await expect(live.getByTestId('finals-podium')).toHaveClass(/animated/);
  await expect(live.getByTestId('finals-podium')).toHaveAttribute('style', /--pace: 0\.5/);
});
