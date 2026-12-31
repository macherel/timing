import { expect, test, type Page } from '@playwright/test';
import { resetServer, cross, getReady, participantInput, pickParticipant, chooseLine, readFile, resetWorkDir, startRun, writeFiles } from './helpers';

const RESULTS_HEADER = 'bib;name;start;finish;status;updated';

test.beforeEach(async ({ request }) => {
  resetWorkDir();
  await resetServer(request);
});

/** The race page and the live page of the same computer, side by side. */
async function openPages(page: Page) {
  const live = await page.context().newPage();
  await page.goto('/CFM26/100m/race');
  await chooseLine(page);
  await live.goto('/CFM26/100m/live');
  return { race: page, live, card: live.locator('.lane') };
}

test('follows the race page: next up, ready, running, finished, waiting', async ({ page, request }) => {
  const { race, live, card } = await openPages(page);
  await expect(card).toContainText('Waiting');

  await pickParticipant(race, 'hug', '7 Hugo Guérin');
  await expect(card).toContainText('7 Hugo Guérin');
  await expect(card).toContainText('Next up');
  await expect(card).toContainText('No time yet');

  await getReady(race);
  await expect(card).toContainText('Ready');

  await cross(request, 'start');
  await expect(card.getByRole('timer')).toBeVisible();
  // Nobody ranked yet: first, and in the lead
  await expect(card.getByTestId('virtual-rank')).toHaveText('Virtual rank: 1');
  await expect(card.getByRole('timer')).toHaveClass(/lead/);
  // Not in the ranking unless the event settings say so
  await expect(live.getByTestId('virtual-time')).toHaveCount(0);

  await cross(request, 'finish');
  await expect(card.locator('.clock.done')).toHaveText(/^\d+\.\d{2}$/);
  await expect(card).toContainText(/Best: \d+\.\d{2} \(rank 1\)/);
  await expect(live.locator('.ranking tbody tr')).toHaveCount(1);
  // Their run is their best: not shown twice
  await expect(live.locator('.ranking tr.recent')).toHaveCount(1);
  await expect(live.getByTestId('current-run')).toHaveCount(0);

  // Clearing the participant keeps the time of the last run
  await race.locator('.picker .clear').click();
  await expect(card.locator('.clock.done')).toBeVisible();
});

test('counts the running clock on the clock of the server, whatever that of the phone', async ({ page, request }) => {
  // An hour ahead
  await page.addInitScript(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + 3_600_000;
  });
  await page.goto('/CFM26/100m/live');
  const ready = await request.post('/api/lines/Line%201/ready', { data: { competition: 'CFM26', event: '100m', bib: '7' } });
  expect(ready.ok()).toBe(true);
  await cross(request, 'start');
  await expect(page.locator('.lane').getByRole('timer')).toHaveText(/^\d{1,2}\.\d$/);
});

test('shows the display name of the event as its title, and only it in full screen', async ({ page }) => {
  await page.goto('/CFM26/100m/live');
  const title = page.locator('.switch-button');
  const caret = title.locator('.caret');
  await expect(title).toContainText('CFM26 · 100m');

  // The display name, once set, replaces the competition and event
  await page.request.put('/api/competitions/CFM26/100m/settings', { data: { settings: { displayName: '100 m Men – Final' } } });
  await expect(title).toContainText('100 m Men – Final');
  await expect(caret).toBeVisible();

  // In full screen, by the button of the title bar: the title alone, without menu, buttons nor arrow
  await page.getByTestId('fullscreen-button').click();
  await expect(caret).toBeHidden();
  await expect(title).toHaveText('100 m Men – Final', { useInnerText: true });
  await expect(page.locator('.settings-link')).toBeHidden();
  await expect(page.locator('.menu-button')).toBeHidden();
  await expect(page.locator('.nav .tools')).toBeHidden();
  // Centred, and it opens nothing
  const box = (await title.boundingBox())!;
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(2);
  await expect(title).toHaveCSS('pointer-events', 'none');

  // Out of full screen, the menu again
  await page.evaluate(() => document.exitFullscreen());
  await expect(page.locator('.menu-button')).toBeVisible();
  await expect(caret).toBeVisible();
});

test('does not show a participant without attempts left as next up', async ({ page, request }) => {
  writeFiles({
    'CFM26/100m/config.yaml': 'attempts: 1\n',
    'CFM26/100m/CFM26-100m-results.csv': `${RESULTS_HEADER}\n12;Léa Martin;2026-11-05T10:00:00Z;2026-11-05T10:00:10Z;OK;2026-11-05T10:00:10Z\n`,
  });
  const { race, card } = await openPages(page);
  await pickParticipant(race, 'lea', '12 Léa Martin');
  // Once the server knows Léa is selected, the card still does not show her
  await expect
    .poll(async () => JSON.stringify((await (await request.get('/api/live')).json()).instances[0].viewing))
    .toContain('Léa Martin');
  await expect(card).not.toContainText('Next up');
  await expect(card).not.toContainText('Léa Martin');

  // A participant with an attempt left (and who is not the last one to have run) is shown
  await race.locator('.picker .clear').click();
  await pickParticipant(race, 'jean', '21 Jean-Luc Martin');
  await expect(card).toContainText('Next up');
});

test('ranks by best valid time, invalid runs left out and disqualified runs without time last', async ({ page }) => {
  writeFiles({
    'CFM26/100m/CFM26-100m-results.csv': [
      RESULTS_HEADER,
      '7;Hugo Guérin;2026-11-05T10:00:00Z;2026-11-05T10:00:12.000Z;OK;2026-11-05T10:00:12Z',
      '7;Hugo Guérin;2026-11-05T10:05:00Z;2026-11-05T10:05:11.500Z;OK;2026-11-05T10:05:11Z',
      '12;Léa Martin;2026-11-05T10:01:00Z;2026-11-05T10:01:10.250Z;OK;2026-11-05T10:01:10Z',
      '21;Jean-Luc Martin;2026-11-05T10:02:00Z;;DQ;2026-11-05T10:02:05Z',
      // Faster, but invalid: it does not count
      '21;Jean-Luc Martin;2026-11-05T10:03:00Z;2026-11-05T10:03:05Z;INVALID;2026-11-05T10:03:05Z',
    ].join('\n'),
  });
  const { live } = await openPages(page);
  const rows = live.locator('.ranking tbody tr');
  await expect(rows).toHaveCount(3);
  const cells = async (index: number) => (await rows.nth(index).locator('td').allTextContents()).map((text) => text.trim());
  expect(await cells(0)).toEqual(['1', '12', 'Léa Martin', '10.25', '1']);
  expect(await cells(1)).toEqual(['2', '7', 'Hugo Guérin', '11.50', '2']);
  expect(await cells(2)).toEqual(['–', '21', 'Jean-Luc Martin', '—', '1']);
  await expect(live.getByTestId('provisional-note')).toHaveText('For information only: this ranking is not official.');
});

test('shows the columns of the ranking set in the settings, the usual ones without the category', async ({ page }) => {
  writeFiles({
    'CFM26/100m/women.csv': 'bib;name;Category;Club\n12;Léa Martin;Junior F;CNM\n',
    'CFM26/100m/CFM26-100m-results.csv': [RESULTS_HEADER, '12;Léa Martin;2026-11-05T10:01:00Z;2026-11-05T10:01:10.250Z;OK;2026-11-05T10:01:10Z'].join('\n'),
  });
  const { race, live } = await openPages(page);
  const headers = live.locator('.ranking thead th');
  await expect(headers).toHaveText(['#', 'Bib', 'Name', 'Best time', 'Number of runs']);
  await expect(live.locator('.ranking tbody tr').first().locator('td')).toHaveText(['1', '12', 'Léa Martin', '10.25', '1']);

  // The bib and the runs removed, the name with the club and moved first, the rank last
  await race.goto('/CFM26/100m/config/advanced');
  await race.getByTestId('group-live-page').locator(':scope > summary').click();
  const editor = race.getByTestId('live-columns');
  await editor.getByRole('button', { name: 'Live page, column 5: remove' }).click();
  await editor.getByRole('button', { name: 'Live page, column 2: remove' }).click();
  await editor.getByRole('button', { name: 'Live page, column 1: move down' }).click();
  await editor.getByRole('button', { name: 'Live page, column 2: move down' }).click();
  // The usual columns have no title: the usual one is shown, in the language of the page
  await expect(editor.getByLabel('Live page, column 1: title')).toHaveValue('');
  await expect(editor.getByLabel('Live page, column 1: title')).toHaveAttribute('placeholder', 'Name');
  await editor.getByLabel('Live page, column 1: title').fill('Who');
  // A template that cannot be read is said, and refused
  await editor.getByLabel('Live page, column 1: value').fill('{name} ({club})');
  await expect(editor.getByRole('alert')).toContainText('unknown variable "club"');
  await race.getByRole('button', { name: 'Save' }).click();
  await expect(editor.getByLabel('Live page, column 1: value')).toHaveJSProperty('validity.valid', false);
  await editor.getByLabel('Live page, column 1: value').fill('{name} ({col("Club")})');
  await expect(editor.getByRole('alert')).toHaveCount(0);
  await race.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => readFile('CFM26/100m/config.yaml')).toContain('liveColumns:\n  - title: Who\n    value: \'{name} ({col("Club")})\'\n');
  await expect(headers).toHaveText(['Who', 'Best time', '#']);
  await expect(live.locator('.ranking tbody tr').first().locator('td')).toHaveText(['Léa Martin (CNM)', '10.25', '1']);

  // Back to the usual columns: none saved
  await race.goto('/CFM26/100m/config/advanced');
  await race.getByTestId('group-live-page').locator(':scope > summary').click();
  await race.getByTestId('live-reset-columns').click();
  await race.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => readFile('CFM26/100m/config.yaml')).toContain('#liveColumns:');
  await expect(headers).toHaveText(['#', 'Bib', 'Name', 'Best time', 'Number of runs']);
});

test('shows the first participants of the ranking, and one who just ran below them with their neighbours', async ({ page, request }) => {
  // A slow race: the longest time wins, so the short simulated run does not change the best of the runner
  const runners = [1, 2, 3, 4, 5, 6];
  writeFiles({
    'CFM26/100m/config.yaml': 'best: longest\nrankingRows: 2\n',
    'CFM26/100m/men.csv': `bib;name\n${runners.map((bib) => `${bib};Runner ${bib}`).join('\n')}\n`,
    'CFM26/100m/CFM26-100m-results.csv': [
      RESULTS_HEADER,
      ...runners.map((bib) => `${bib};Runner ${bib};2026-11-05T10:0${bib}:00Z;2026-11-05T10:0${bib}:${20 - bib}Z;OK;2026-11-05T10:0${bib}:30Z`),
    ].join('\n'),
  });
  const { race, live } = await openPages(page);
  const rows = live.locator('.ranking tbody tr');
  // The bib of each row, … for an ellipsis
  const bibs = () => rows.evaluateAll((trs) => trs.map((tr) => (tr.classList.contains('gap') ? '…' : tr.children[1].textContent!.trim())));
  await expect(rows).toHaveCount(3);
  expect(await bibs()).toEqual(['1', '2', '…']);

  // Runner 5, 5th: shown below, between the 4th and the 6th
  await pickParticipant(race, 'runner 5', '5 Runner 5');
  await getReady(race);
  await cross(request, 'start');
  await cross(request, 'finish');
  await expect(rows).toHaveCount(6);
  expect(await bibs()).toEqual(['1', '2', '…', '4', '5', '6']);
  await expect(live.locator('.ranking tr.recent')).toContainText('Runner 5');
  // The run that just ended, short, is not their best (the longest): shown beside it, for information
  await expect(live.locator('.ranking tr.recent [data-testid="current-run"]')).toHaveText(/^0\.\d{2}$/);
  await expect(live.locator('.ranking tr.recent td.time')).toContainText('15.00');
  // Only for the participant highlighted
  await expect(live.getByTestId('current-run')).toHaveCount(1);

  // Runner 2, the last of the first ones: shown with the 3rd too. Runner 5 is no longer highlighted, as the next
  // participant finished on their line
  await pickParticipant(race, 'runner 2', '2 Runner 2');
  await getReady(race);
  await cross(request, 'start');
  await cross(request, 'finish');
  await expect(rows).toHaveCount(4);
  expect(await bibs()).toEqual(['1', '2', '3', '…']);
  await expect(live.locator('.ranking tr.recent')).toContainText('Runner 2');
});

test('shows a participant running at their virtual rank in the ranking, when the event settings say so', async ({ page, request }) => {
  // Runner n has run in 20 - n seconds: runner 6 first, in 14 s
  const runners = [1, 2, 3, 4, 5, 6];
  writeFiles({
    'CFM26/100m/config.yaml': 'rankingRows: 2\nvirtualRanking: true\n',
    'CFM26/100m/men.csv': `bib;name\n${runners.map((bib) => `${bib};Runner ${bib}`).join('\n')}\n`,
    'CFM26/100m/CFM26-100m-results.csv': [
      RESULTS_HEADER,
      ...runners.map((bib) => `${bib};Runner ${bib};2026-11-05T10:0${bib}:00Z;2026-11-05T10:0${bib}:${20 - bib}Z;OK;2026-11-05T10:0${bib}:30Z`),
    ].join('\n'),
  });
  const { race, live } = await openPages(page);
  const rows = live.locator('.ranking tbody tr');
  const bibs = () => rows.evaluateAll((trs) => trs.map((tr) => (tr.classList.contains('gap') ? '…' : tr.children[1].textContent!.trim())));
  await expect(rows).toHaveCount(3);
  expect(await bibs()).toEqual(['6', '5', '…']);

  // Runner 3 runs: their time so far, under a second, would rank first
  await pickParticipant(race, 'runner 3', '3 Runner 3');
  await getReady(race);
  await cross(request, 'start');
  const running = live.locator('.ranking tr.running');
  await expect(running).toContainText('Runner 3');
  // Shown twice: running at their virtual rank, and with their best at their real rank, with their neighbours
  expect(await bibs()).toEqual(['3', '6', '…', '4', '3', '2', '…']);
  await expect(running.locator('td.rank')).toHaveText('1');
  await expect(running.getByTestId('virtual-time')).toHaveClass(/lead/);
  await expect(rows.nth(4).locator('td.rank')).toHaveText('4');
  await expect(rows.nth(4).locator('td.time')).toHaveText('17.00');
  // The ranks of the others do not change during the run
  await expect(rows.nth(1).locator('td.rank')).toHaveText('1');

  // Once their run ended, the ranking shows the best of each participant again
  await cross(request, 'finish');
  await expect(live.locator('.ranking tr.running')).toHaveCount(0);
  await expect(live.getByTestId('virtual-time')).toHaveCount(0);
});

test('keeps a participant running at their real rank in the ranking while their best is better', async ({ page, request }) => {
  // A slow race: the longest time wins. Runner n has run in 20 - n seconds: runner 1 first, in 19 s
  const runners = [1, 2, 3, 4, 5, 6];
  writeFiles({
    'CFM26/100m/config.yaml': 'best: longest\nrankingRows: 2\nvirtualRanking: true\n',
    'CFM26/100m/men.csv': `bib;name\n${runners.map((bib) => `${bib};Runner ${bib}`).join('\n')}\n`,
    'CFM26/100m/CFM26-100m-results.csv': [
      RESULTS_HEADER,
      ...runners.map((bib) => `${bib};Runner ${bib};2026-11-05T10:0${bib}:00Z;2026-11-05T10:0${bib}:${20 - bib}Z;OK;2026-11-05T10:0${bib}:30Z`),
    ].join('\n'),
  });
  const { race, live } = await openPages(page);
  const rows = live.locator('.ranking tbody tr');
  const bibs = () => rows.evaluateAll((trs) => trs.map((tr) => (tr.classList.contains('gap') ? '…' : tr.children[1].textContent!.trim())));

  // Runner 5 runs: their time so far, under their best of 15 s, would rank last, but they stay 5th
  await pickParticipant(race, 'runner 5', '5 Runner 5');
  await getReady(race);
  await cross(request, 'start');
  const running = live.locator('.ranking tr.running');
  await expect(running).toContainText('Runner 5');
  expect(await bibs()).toEqual(['1', '2', '…', '4', '5', '6']);
  await expect(running.locator('td.rank')).toHaveText('5');
  await expect(running.getByTestId('virtual-time')).toHaveClass(/slower/);
  // Their best stays the main time, the time so far smaller before it
  await expect(running.locator('td.time')).toHaveText(/^\d+\.\d\s+15\.00$/);
  await expect(rows.last().locator('td.rank')).toHaveText('6');
});

test('keeps a participant who just ran highlighted for the seconds of the event settings', async ({ page, request }) => {
  const runners = [1, 2, 3, 4, 5, 6];
  writeFiles({
    'CFM26/100m/config.yaml': 'best: longest\nrankingRows: 2\nhighlightSeconds: 2\n',
    'CFM26/100m/men.csv': `bib;name\n${runners.map((bib) => `${bib};Runner ${bib}`).join('\n')}\n`,
    'CFM26/100m/CFM26-100m-results.csv': [
      RESULTS_HEADER,
      ...runners.map((bib) => `${bib};Runner ${bib};2026-11-05T10:0${bib}:00Z;2026-11-05T10:0${bib}:${20 - bib}Z;OK;2026-11-05T10:0${bib}:30Z`),
    ].join('\n'),
  });
  const { race, live } = await openPages(page);
  const rows = live.locator('.ranking tbody tr');
  await expect(rows).toHaveCount(3);

  await pickParticipant(race, 'runner 5', '5 Runner 5');
  await getReady(race);
  await cross(request, 'start');
  await cross(request, 'finish');
  await expect(live.locator('.ranking tr.recent')).toContainText('Runner 5');
  // Back to the first participants once the 2 seconds are over
  await expect(rows).toHaveCount(3, { timeout: 5000 });
  await expect(live.locator('.ranking tr.recent')).toHaveCount(0);
});

test('never highlights a participant who just ran with 0 seconds, not even for an instant', async ({ page, request }) => {
  const runners = [1, 2, 3, 4, 5, 6];
  writeFiles({
    'CFM26/100m/config.yaml': 'best: longest\nrankingRows: 2\nhighlightSeconds: 0\n',
    'CFM26/100m/men.csv': `bib;name\n${runners.map((bib) => `${bib};Runner ${bib}`).join('\n')}\n`,
    'CFM26/100m/CFM26-100m-results.csv': [
      RESULTS_HEADER,
      ...runners.map((bib) => `${bib};Runner ${bib};2026-11-05T10:0${bib}:00Z;2026-11-05T10:0${bib}:${20 - bib}Z;OK;2026-11-05T10:0${bib}:30Z`),
    ].join('\n'),
  });
  const { race, live } = await openPages(page);
  const rows = live.locator('.ranking tbody tr');
  await expect(rows).toHaveCount(3);
  // Records whether a highlighted row ever appears, however briefly
  await live.evaluate(() => {
    const seen = window as unknown as { highlighted: boolean };
    seen.highlighted = false;
    new MutationObserver(() => {
      if (document.querySelector('.ranking tr.recent')) seen.highlighted = true;
    }).observe(document.body, { subtree: true, childList: true, attributes: true });
  });

  await pickParticipant(race, 'runner 5', '5 Runner 5');
  await getReady(race);
  await cross(request, 'start');
  await cross(request, 'finish');
  // The run is shown on its line card, then the ranking stays as it was
  await expect(live.getByText('Runner 5').first()).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(rows).toHaveCount(3);
  expect(await live.evaluate(() => (window as unknown as { highlighted: boolean }).highlighted)).toBe(false);
});

test('keeps a participant who just ran highlighted until the next one finishes on the same line', async ({ page, request }) => {
  const runners = [1, 2, 3, 4, 5, 6];
  writeFiles({
    'CFM26/100m/config.yaml': 'best: longest\nrankingRows: 2\nhighlightSeconds: 1\nhighlightUntilNext: true\n',
    'CFM26/100m/men.csv': `bib;name\n${runners.map((bib) => `${bib};Runner ${bib}`).join('\n')}\n`,
    'CFM26/100m/CFM26-100m-results.csv': [
      RESULTS_HEADER,
      ...runners.map((bib) => `${bib};Runner ${bib};2026-11-05T10:0${bib}:00Z;2026-11-05T10:0${bib}:${20 - bib}Z;OK;2026-11-05T10:0${bib}:30Z`),
    ].join('\n'),
  });
  const { race, live } = await openPages(page);
  const recent = live.locator('.ranking tr.recent');
  await pickParticipant(race, 'runner 5', '5 Runner 5');
  await getReady(race);
  await cross(request, 'start');
  await cross(request, 'finish');
  await expect(recent).toContainText('Runner 5');
  // Still there well after highlightSeconds, ignored
  await page.waitForTimeout(2500);
  await expect(recent).toContainText('Runner 5');
  // Even while the next participant is ready, then running on the line
  await pickParticipant(race, 'runner 4', '4 Runner 4');
  await getReady(race);
  await expect(live.getByText('Runner 4').first()).toBeVisible();
  await expect(recent).toContainText('Runner 5');
  await cross(request, 'start');
  await expect(race.getByRole('timer')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(recent).toContainText('Runner 5');
  // Until they finish
  await cross(request, 'finish');
  await expect(recent).toHaveCount(1);
  await expect(recent).toContainText('Runner 4');
});

test('does not show the category, even when a participant has one', async ({ page }) => {
  writeFiles({
    'CFM26/100m/men.csv': 'Dossard;Nom;Age Group\n7;Hugo Guérin;Sénior M\n',
    'CFM26/100m/CFM26-100m-results.csv': [RESULTS_HEADER, '7;Hugo Guérin;2026-11-05T10:00:00Z;2026-11-05T10:00:12.000Z;OK;2026-11-05T10:00:12Z'].join('\n'),
  });
  const { live } = await openPages(page);
  await expect(live.locator('.ranking tbody tr')).toHaveCount(1);
  await expect(live.locator('.ranking thead th')).toHaveText(['#', 'Bib', 'Name', 'Best time', 'Number of runs']);
  await expect(live.locator('.ranking')).not.toContainText('Sénior M');
});

test('updates the ranking at each finish, also for a participant who runs again', async ({ page, request }) => {
  const { race, live, card } = await openPages(page);
  await pickParticipant(race, 'hug', '7 Hugo Guérin');
  for (const runs of ['1', '2', '3']) {
    await getReady(race);
    await cross(request, 'start');
    await expect(card.getByRole('timer')).toBeVisible();
    await cross(request, 'finish');
    await expect(card.locator('.clock.done')).toBeVisible();
    // The results are reloaded once the new one is saved
    await expect(live.locator('.ranking tbody tr td.runs')).toHaveText(runs);
  }
});

test('shows a participant on their line only, once another line is chosen in the same tab', async ({ page, request }) => {
  const live = await page.context().newPage();
  await live.goto('/CFM26/100m/live');
  const card = (line: string) => live.locator('.lane', { hasText: line });
  await page.goto('/CFM26/100m/race');
  const changeLine = async (line: string) => {
    await page.getByRole('button', { name: 'Back to the choice of a line' }).click();
    await chooseLine(page, line);
  };

  // Selected on line 1, then line 2 is chosen: nobody was selected on it
  await chooseLine(page, 'Line 1');
  await pickParticipant(page, 'hug', '7 Hugo Guérin');
  await expect(card('Line 1')).toContainText('7 Hugo Guérin');
  await changeLine('Line 2');
  await expect(card('Line 2')).toContainText('Waiting');
  await expect(participantInput(page)).toHaveValue('');

  // The same while they run on line 1, where they are found again
  await changeLine('Line 1');
  await pickParticipant(page, 'hug', '7 Hugo Guérin');
  await startRun(page, request);
  await changeLine('Line 2');
  await expect(card('Line 1').getByRole('timer')).toBeVisible();
  await expect(card('Line 2')).toContainText('Waiting');
  await changeLine('Line 1');
  await expect(participantInput(page)).toHaveValue('7 · Hugo Guérin');
  await cross(request, 'finish');
});

test('shows the manual line of each tab as soon as it is open, before any run on it', async ({ page, request }) => {
  writeFiles({ 'CFM26/100m/config.yaml': 'trigger: keyboard\n' });
  await resetServer(request);
  const live = await page.context().newPage();
  await live.goto('/CFM26/100m/live');
  const other = await page.context().newPage();
  await page.goto('/CFM26/100m/race');
  await expect(page.getByTestId('current-line')).toHaveText('Manuel');
  await other.goto('/CFM26/100m/race');
  await expect(other.getByTestId('current-line')).toHaveText('Manuel 2');

  const cards = live.locator('.lane');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(1)).toContainText('Waiting');
  await pickParticipant(other, 'hug', '7 Hugo Guérin');
  await expect(cards.nth(1)).toContainText(/Manuel 2.*7 Hugo Guérin.*Next up/s);
  // Once its tab is closed, the line goes
  await other.close();
  await expect(cards).toHaveCount(1);
});

test('keeps the screen on: on the live and results pages, and on the race page while a participant is ready or running', async ({ page, request }) => {
  // The wake locks held by each page, as the browser would give them
  await page.context().addInitScript(() => {
    const held = { count: 0 };
    (window as unknown as { wakeLocks: typeof held }).wakeLocks = held;
    Object.defineProperty(navigator, 'wakeLock', {
      value: {
        request: async () => {
          held.count++;
          const sentinel = {
            released: false,
            release: async () => {
              if (!sentinel.released) held.count--;
              sentinel.released = true;
            },
          };
          return sentinel;
        },
      },
    });
  });
  const held = (tab: Page) => tab.evaluate(() => (window as unknown as { wakeLocks: { count: number } }).wakeLocks.count);
  const { race, live } = await openPages(page);
  await expect.poll(() => held(live)).toBe(1);
  await expect.poll(() => held(race)).toBe(0);

  await pickParticipant(race, 'hug', '7 Hugo Guérin');
  await race.waitForTimeout(200);
  expect(await held(race)).toBe(0);
  await getReady(race);
  await expect.poll(() => held(race)).toBe(1);
  await cross(request, 'start');
  await expect(race.getByRole('timer')).toBeVisible();
  expect(await held(race)).toBe(1);
  await cross(request, 'finish');
  await expect(race.getByRole('timer')).toHaveCount(0);
  await expect.poll(() => held(race)).toBe(0);
  expect(await held(live)).toBe(1);

  // Let go when the page is left, and asked again by the results page (without loading the app again)
  await live.locator('a[href$="/results"]').first().click();
  await expect(live.locator('main.results')).toBeVisible();
  await expect.poll(() => held(live)).toBe(1);
  await live.goto('/CFM26/100m/results');
  await expect.poll(() => held(live)).toBe(1);
});
