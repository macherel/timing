import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { WORK_DIR } from './env';
import { dropFile, chooseLine, readFile, resetServer, resetWorkDir, writeFiles, closeSettings, notSaved, saved } from './helpers';

/** Unfolds the UDA export of the data tab. */
const openUdaExport = (page: Page) => page.getByTestId('uda-export').locator(':scope > summary').click();

test.beforeEach(async ({ request }) => {
  resetWorkDir();
  await resetServer(request);
});

test('replaces the participant files of an event that has several, but adds none', async ({ page }) => {
  await page.goto('/CFM26/100m/config');
  await expect(page.getByRole('tab', { name: 'Basic settings' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Data' }).click();
  await expect(page).toHaveURL(/\/CFM26\/100m\/config\/data$/);
  const panel = page.getByRole('region', { name: 'Participants' });
  await expect(panel.locator('tbody .mono')).toHaveText(['men.csv', 'women.csv']);
  await expect(panel).toContainText('3 participants in all.');
  await expect(page.getByRole('button', { name: /Send the participant file/ })).toHaveCount(0);

  // Replace a file from its row, whatever the name of the file chosen
  const chooser = page.waitForEvent('filechooser');
  await panel.getByRole('row', { name: /women\.csv/ }).getByRole('button', { name: 'Replace…' }).click();
  await (await chooser).setFiles({ name: 'export.csv', mimeType: 'text/csv', buffer: Buffer.from('bib;name\n12;Léa Martin\n13;Inès Roux\n') });
  await expect(page.getByRole('status')).toHaveText('women.csv replaced.');
  await expect(panel).toContainText('4 participants in all.');
  await expect(panel.locator('tbody .mono')).toHaveText(['men.csv', 'women.csv']);

  const download = page.waitForEvent('download');
  await panel.getByRole('row', { name: /men\.csv/ }).first().getByRole('link', { name: 'Download' }).click();
  expect((await download).suggestedFilename()).toBe('men.csv');
});

test('adds, changes and removes participants by hand, keeping the results', async ({ page }) => {
  writeFiles({
    'CFM26/100m/CFM26-100m-results.csv':
      'bib;name;start;finish;status;updated\n7;Hugo Guérin;2026-11-05T10:00:00Z;2026-11-05T10:00:12Z;OK;2026-11-05T10:00:12Z\n',
  });
  await page.goto('/CFM26/100m/config/data');
  const list = page.getByRole('region', { name: 'Participant list' });
  const row = (name: RegExp) => list.getByRole('row', { name });
  // Folded at first
  await expect(list.getByRole('button', { name: '+ Add a participant' })).toBeHidden();
  await list.getByText('Participant list').click();
  await expect(list.locator('tbody tr')).toHaveCount(3);

  // Added to the file chosen, with a category: the file gets a category column
  await list.getByRole('button', { name: '+ Add a participant' }).click();
  await list.getByLabel('Bib', { exact: true }).fill('30');
  await list.getByLabel('Name', { exact: true }).fill('Zoé Petit');
  await list.getByLabel('Open category', { exact: true }).fill('Junior F');
  await list.getByLabel('File', { exact: true }).selectOption('women.csv');
  await list.getByLabel('Open category', { exact: true }).press('Enter');
  await expect(page.getByRole('status')).toHaveText('30 Zoé Petit added.');
  await expect(row(/Zoé Petit/)).toContainText('Junior F');
  expect(readFile('CFM26/100m/women.csv')).toBe('bib;name;Category\n12;Léa Martin\n30;Zoé Petit;Junior F\n');
  await expect(page.getByRole('region', { name: 'Participants' })).toContainText('4 participants in all.');

  // A participant with runs keeps their bib and cannot be removed, but their name can change
  await expect(row(/Hugo Guérin/).getByRole('button', { name: 'Remove' })).toBeDisabled();
  await row(/Hugo Guérin/).getByRole('button', { name: 'Edit' }).click();
  await expect(list.getByLabel('Bib', { exact: true })).toBeDisabled();
  // The categories already given are offered
  await expect(list.getByLabel('Open category', { exact: true })).toHaveAttribute('list', 'participant-categories');
  await expect(list.locator('#participant-categories option')).toHaveAttribute('value', 'Junior F');
  await list.getByLabel('Name', { exact: true }).fill('Hugo Guérin-Roy');
  const dot = page.getByRole('tab', { name: 'Data' });
  await expect(dot).toHaveAttribute('data-state', 'unsaved');
  await list.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toHaveText('7 Hugo Guérin-Roy saved.');
  await expect(dot).toHaveAttribute('data-state', 'saved');
  expect(readFile('CFM26/100m/men.csv')).toBe('bib;name\n7;Hugo Guérin-Roy\n21;Jean-Luc Martin\n');

  // Escape cancels a change
  await row(/Jean-Luc Martin/).getByRole('button', { name: 'Edit' }).click();
  await list.getByLabel('Name', { exact: true }).fill('Nobody');
  await list.getByLabel('Name', { exact: true }).press('Escape');
  await expect(row(/Jean-Luc Martin/)).toBeVisible();

  // A bib already used is refused
  await row(/Jean-Luc Martin/).getByRole('button', { name: 'Edit' }).click();
  await list.getByLabel('Bib', { exact: true }).fill('12');
  await list.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert')).toHaveText('Cannot change the participants: Bib 12 is already used.');
  await expect(dot).toHaveAttribute('data-state', 'wrong');
  await expect(list.locator('.refused')).toHaveCount(1);
  await list.getByRole('button', { name: 'Cancel' }).click();

  page.once('dialog', (dialog) => dialog.accept());
  await row(/Jean-Luc Martin/).getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('status')).toHaveText('21 Jean-Luc Martin removed.');
  await expect(list.locator('tbody tr')).toHaveCount(3);

  await list.getByPlaceholder('Search a bib or a name').fill('zoe');
  await expect(list.locator('tbody tr')).toHaveCount(1);

  // The results are kept
  expect(readFile('CFM26/100m/CFM26-100m-results.csv')).toContain('7;Hugo Guérin;');
});

test('saves the first participant file of an event as <competition>-<event>-competitors.csv, then replaces it', async ({ page }) => {
  writeFiles({ 'CFM26/200m/config.yaml': 'access: auto\n' });
  await page.goto('/CFM26/200m/config/data');
  await expect(page.getByText('No participant file yet')).toBeVisible();

  await page.getByTestId('add-participant-file').setInputFiles({ name: 'export.csv', mimeType: 'text/csv', buffer: Buffer.from('bib;name\n30;Zoé Petit\n') });
  await expect(page.getByRole('status')).toHaveText('CFM26-200m-competitors.csv added.');
  const panel = page.getByRole('region', { name: 'Participants' });
  await expect(panel.locator('tbody .mono')).toHaveText(['CFM26-200m-competitors.csv']);
  await expect(panel).toContainText('1 participant in all.');
  expect(readFile('CFM26/200m/CFM26-200m-competitors.csv')).toBe('bib;name\n30;Zoé Petit\n');
  // A single file: no other one
  await expect(page.getByRole('button', { name: /Send the participant file/ })).toHaveCount(0);

  const chooser = page.waitForEvent('filechooser');
  await panel.getByRole('button', { name: 'Replace…' }).click();
  await (await chooser).setFiles({ name: 'new.csv', mimeType: 'text/csv', buffer: Buffer.from('bib;name\n30;Zoé Petit\n31;Paul Roux\n') });
  await expect(page.getByRole('status')).toHaveText('CFM26-200m-competitors.csv replaced.');
  await expect(panel).toContainText('2 participants in all.');

  // The race page has the new participants
  await page.goto('/CFM26/200m/race');
  await chooseLine(page);
  await expect(page.getByText('Participant (2)')).toBeVisible();
});

test('takes a participant file dropped on the data tab: the first one, then in place of the only one or of the one of a row', async ({ page }) => {
  writeFiles({ 'CFM26/200m/config.yaml': 'access: auto\n' });
  await page.goto('/CFM26/200m/config/data');
  const zone = page.getByTestId('participant-files');
  await expect(zone).toContainText('Or drop the CSV file here.');
  await dropFile(page, zone, 'export.txt', 'bib;name\n', 'text/plain');
  await expect(zone.getByRole('alert')).toHaveText('export.txt is not a CSV file.');
  await dropFile(page, zone, 'export.csv', 'bib;name\n30;Zoé Petit\n', 'text/csv');
  await expect(zone.getByRole('status')).toHaveText('CFM26-200m-competitors.csv added.');
  await expect(zone.getByRole('alert')).toHaveCount(0);
  await expect(zone).toContainText('Drop a CSV file here to replace this file.');
  await dropFile(page, zone, 'NEW.CSV', 'bib;name\n31;Paul Roux\n', 'application/vnd.ms-excel');
  await expect(zone.getByRole('status')).toHaveText('CFM26-200m-competitors.csv replaced.');
  expect(readFile('CFM26/200m/CFM26-200m-competitors.csv')).toBe('bib;name\n31;Paul Roux\n');
  await page.screenshot({ path: test.info().outputPath('drop-participants.png') });

  // Several files: only on the row of one
  await page.goto('/CFM26/100m/config/data');
  const women = readFile('CFM26/100m/women.csv');
  await expect(zone.locator('tbody tr')).not.toHaveCount(0);
  await dropFile(page, zone, 'women.csv', 'bib;name\n13;Inès Roux\n', 'text/csv');
  await expect(zone.getByRole('alert')).toHaveText('Drop a CSV file on the row of the file to replace.');
  expect(readFile('CFM26/100m/women.csv')).toBe(women);
  await dropFile(page, zone.getByRole('row', { name: /women\.csv/ }).locator('.mono'), 'export.csv', 'bib;name\n13;Inès Roux\n', 'text/csv');
  await expect(zone.getByRole('status')).toHaveText('women.csv replaced.');
  expect(readFile('CFM26/100m/women.csv')).toBe('bib;name\n13;Inès Roux\n');
});

test('resets the results, after a backup with the participants and a confirmation, when the participants change', async ({ page }) => {
  const run = '7;Hugo Guérin;2026-11-05T10:00:00Z;2026-11-05T10:00:10Z;OK;PC;Line 1;2026-11-05T10:00:10Z';
  writeFiles({ 'CFM26/100m/CFM26-100m-results.csv': `bib;name;start;finish;status;computer;line;updated\n${run}\n` });
  await page.goto('/CFM26/100m/config/data');
  const panel = page.getByRole('region', { name: 'Participants' });
  const backups = page.getByRole('region', { name: 'Backups' });
  await expect(backups).toContainText('No backup yet.');

  // Declined: nothing changes
  page.once('dialog', (dialog) => dialog.dismiss());
  let chooser = page.waitForEvent('filechooser');
  await panel.getByRole('row', { name: /women\.csv/ }).getByRole('button', { name: 'Replace…' }).click();
  await (await chooser).setFiles({ name: 'women.csv', mimeType: 'text/csv', buffer: Buffer.from('bib;name\n13;Inès Roux\n') });
  await expect(panel).toContainText('3 participants in all.');
  expect(readFile('CFM26/100m/CFM26-100m-results.csv')).toContain(run);

  page.once('dialog', (dialog) => {
    expect(dialog.message()).toContain('resets the results');
    dialog.accept();
  });
  chooser = page.waitForEvent('filechooser');
  await panel.getByRole('row', { name: /women\.csv/ }).getByRole('button', { name: 'Replace…' }).click();
  await (await chooser).setFiles({ name: 'women.csv', mimeType: 'text/csv', buffer: Buffer.from('bib;name\n13;Inès Roux\n') });
  await expect(page.getByRole('status')).toHaveText('women.csv replaced.');
  expect(readFile('CFM26/100m/CFM26-100m-results.csv')).toBeNull();

  // The backup holds the results and the participants they were timed for
  const backup = backups.locator('summary', { hasText: /^Results of / });
  await expect(backup).toHaveCount(1);
  // Folded at first
  await expect(backups.locator('tbody .mono').first()).toBeHidden();
  await backup.click();
  // Each file suffixed by the date of the backup
  const [folder] = fs.readdirSync(path.join(WORK_DIR, 'CFM26/100m/backup'));
  await expect(backups.locator('tbody .mono')).toHaveText(
    ['CFM26-100m-results', 'CFM26-100m-uda-results', 'CFM26-100m-men', 'CFM26-100m-women'].map((name) => `${name}-${folder}.csv`),
  );
  const download = page.waitForEvent('download');
  await backups.getByRole('row', { name: /CFM26-100m-women-/ }).getByRole('link', { name: 'Download' }).click();
  const file = await (await download).path();
  expect(fs.readFileSync(file, 'utf8')).toContain('Léa Martin');
  expect((await download).suggestedFilename()).toBe(`CFM26-100m-women-${folder}.csv`);
  expect(readFile(`CFM26/100m/backup/${folder}/CFM26-100m-results-${folder}.csv`)).toContain(run.replace(';OK;', ';;OK;'));
  expect(readFile(`CFM26/100m/backup/${folder}/CFM26-100m-uda-results-${folder}.csv`)).toContain('7,,0,10,0');
});

test('downloads the results of an event, and keeps the settings changed in another tab', async ({ page }) => {
  await page.goto('/CFM26/100m/config/data');
  await expect(page.getByText('No result yet')).toBeVisible();

  writeFiles({
    'CFM26/100m/CFM26-100m-results.csv':
      'bib;name;start;finish;status;updated\n7;Hugo Guérin;2026-11-05T10:00:00Z;2026-11-05T10:00:10Z;OK;2026-11-05T10:00:10Z\n',
  });
  await page.reload();
  const row = page.getByRole('row', { name: /CFM26-100m-results\.csv/ });
  await expect(row).toContainText('Every run');
  const download = page.waitForEvent('download');
  await row.getByRole('link', { name: 'Download' }).click();
  expect((await download).suggestedFilename()).toBe('CFM26-100m-results.csv');

  // A change of the settings stays while another tab is shown
  await page.getByRole('tab', { name: 'Advanced settings' }).click();
  await expect(page).toHaveURL(/\/CFM26\/100m\/config\/advanced$/);
  await page.getByTestId('group-measure').locator(':scope > summary').click();
  await page.getByText('Thousandth', { exact: true }).click();
  await page.getByRole('tab', { name: 'Data' }).click();
  await page.getByRole('tab', { name: 'Basic settings' }).click();
  await expect(page.getByText('Thousandth', { exact: true })).toBeHidden();
  await page.getByRole('tab', { name: 'Advanced settings' }).click();
  await expect(page.getByRole('radio', { name: 'Thousandth' })).toBeChecked();
});

test('saves how the race page alerts that it lost the focus during a run', async ({ page }) => {
  await page.goto('/CFM26/100m/config/advanced');
  // The groups are folded at first
  await expect(page.getByTestId('focus-flash')).toBeHidden();
  await page.getByTestId('group-focus-alert').locator(':scope > summary').click();
  await expect(page.getByTestId('focus-flash')).toBeChecked();
  await page.getByTestId('focus-sound').uncheck();
  await saved(page);
  await expect.poll(() => readFile('CFM26/100m/config.yaml')).toContain('focusFlash: true\nfocusSound: false\n');
});

test('saves the name of the event in full screen', async ({ page }) => {
  await page.goto('/CFM26/100m/config/advanced');
  await page.getByTestId('group-display').locator(':scope > summary').click();
  await expect(page.getByTestId('display-name-input')).toHaveAttribute('placeholder', 'CFM26 · 100m');
  await page.getByTestId('display-name-input').fill('  100 m Men: "Final"  ');
  await saved(page);
  await expect.poll(() => readFile('CFM26/100m/config.yaml')).toContain('displayName: "100 m Men: \\"Final\\""\n');
});

test('writes the UDA export from columns set one by one in the data tab, previewed before they are saved', async ({ page }) => {
  writeFiles({
    'CFM26/100m/CFM26-100m-results.csv':
      'bib;name;start;finish;status;updated\n7;Hugo Guérin;2026-11-05T10:00:00Z;2026-11-05T10:01:10.25Z;OK;2026-11-05T10:01:10Z\n12;Léa Martin;2026-11-05T10:02:00Z;2026-11-05T10:02:30Z;DQ;2026-11-05T10:02:30Z\n',
  });
  await page.goto('/CFM26/100m/config/data');
  await openUdaExport(page);
  await expect(page.getByRole('tab', { name: 'Data' })).toHaveAttribute('aria-selected', 'true');
  await page.screenshot({ path: test.info().outputPath('data.png'), fullPage: true });
  // The columns of the UDA format until they are changed
  const values = page.getByTestId('uda-column-value');
  await expect(values).toHaveCount(5);
  await expect(page.getByTestId('uda-preview')).toHaveText('7,,1,10,25\n12,DQ,0,0,0\n21,DNF,0,0,0');
  await expect(page.getByTestId('uda-reset-columns')).toHaveCount(0);

  // Two columns removed, one changed, one added, and a header line of their titles
  await page.getByRole('button', { name: 'Remove column 5' }).click();
  await page.getByRole('button', { name: 'Remove column 4' }).click();
  await page.getByLabel('Value of column 3').fill('{if status == "OK"}{minutes * 60 + seconds}.{pad(fraction, 2)}{end}');
  await page.getByLabel('Value of column 2').fill('{status}');
  await page.getByTestId('uda-add-column').click();
  await page.getByLabel('Value of column 4').fill('{rank}');
  await expect(page.getByLabel('Title of column 1')).toHaveCount(0);
  await page.getByTestId('uda-header').check();
  for (const [n, title] of [[1, 'Bib'], [2, 'Status'], [3, 'Time'], [4, 'Rank']] as const) await page.getByLabel(`Title of column ${n}`).fill(title);
  await page.getByTestId('uda-separator').selectOption({ label: 'Semicolon (;)' });
  await page.getByTestId('uda-sort').fill('-bib');
  await expect(page.getByTestId('uda-preview')).toHaveText('Bib;Status;Time;Rank\n21;DNS;;\n12;DQ;;\n7;OK;70.25;1');

  // Moved: the rank second
  await page.getByRole('button', { name: 'Move column 4 up' }).click();
  await page.getByRole('button', { name: 'Move column 3 up' }).click();
  await expect(page.getByTestId('uda-preview')).toHaveText('Bib;Rank;Status;Time\n21;;DNS;\n12;;DQ;\n7;1;OK;70.25');

  // A mistake is shown on its column, and refused on save
  await page.getByLabel('Value of column 2').fill('{nope}');
  await expect(page.getByTestId('uda-problems')).toContainText('udaColumns column 2 value: unknown variable "nope" (character 2)');
  await expect(page.getByLabel('Value of column 2')).toHaveClass(/wrong/);
  await notSaved(page);
  await expect(page.getByText(/Cannot save the settings: udaColumns column 2 value: unknown variable/)).toBeVisible();

  await page.getByLabel('Value of column 2').fill('{rank}');
  await expect(page.getByLabel('Value of column 2')).not.toHaveClass(/wrong/);
  await closeSettings(page);
  expect(readFile('CFM26/100m/CFM26-100m-uda-results.csv')).toBe('Bib;Rank;Status;Time\r\n21;;DNS;\r\n12;;DQ;\r\n7;1;OK;70.25\r\n');

  // Back to the UDA format: saved as no columns, without header line
  await page.goto('/CFM26/100m/config/data');
  await openUdaExport(page);
  await expect(page.getByTestId('uda-header')).toBeChecked();
  await page.getByTestId('uda-header').uncheck();
  await page.getByTestId('uda-reset-columns').click();
  await expect(values).toHaveCount(5);
  await page.getByTestId('uda-separator').selectOption({ label: 'Comma (,)' });
  await closeSettings(page);
  expect(readFile('CFM26/100m/config.yaml')).toContain('#udaColumns:');
  expect(readFile('CFM26/100m/CFM26-100m-uda-results.csv')).toBe('21,DNF,0,0,0\r\n12,DQ,0,0,0\r\n7,,1,10,25\r\n');
});

test('reuses the UDA export format of the other events: copied, at creation, and when the performance changes', async ({ page, request }) => {
  const columns = (value: string) => `udaHeader: true\nudaColumns:\n  - title: T\n    value: "${value}"\n`;
  writeFiles({
    'CFM26/relay/config.yaml': columns('{bib}-time'),
    'CFM26/jump/config.yaml': `measure: distance\n${columns('{bib}-distance')}`,
  });
  const at = (relative: string, minutes: number) => {
    const time = new Date(Date.UTC(2026, 10, 5, 10, minutes));
    fs.utimesSync(path.join(WORK_DIR, relative), time, time);
  };
  at('CFM26/relay/config.yaml', 1);
  at('CFM26/jump/config.yaml', 2);

  // A new event has the format of the last one saved that measures a time
  expect((await request.post('/api/competitions/CFM26/events', { data: { name: 'sprint' } })).status()).toBe(201);
  await page.goto('/CFM26/sprint/config/data');
  await openUdaExport(page);
  await expect(page.getByLabel('Value of column 1')).toHaveValue('{bib}-time');
  await expect(page.getByTestId('uda-header')).toBeChecked();

  // Another performance: the format of the last event that measures it
  await page.getByRole('tab', { name: 'Basic settings' }).click();
  await page.getByText('Distance', { exact: true }).click();
  await page.getByRole('tab', { name: 'Data' }).click();
  await expect(page.getByLabel('Value of column 1')).toHaveValue('{bib}-distance');

  // Copied from another event, those of the same performance first
  const copy = page.getByTestId('uda-copy');
  await expect(copy.locator('optgroup')).toHaveCount(2);
  await expect(copy.locator('optgroup').first()).toHaveAttribute('label', 'Same performance');
  await expect(copy.locator('optgroup').first().locator('option')).toHaveText(['CFM26 · jump']);
  await copy.selectOption({ label: 'CFM26 · relay' });
  await expect(page.getByLabel('Value of column 1')).toHaveValue('{bib}-time');
  await expect(copy).toHaveValue('');

  await closeSettings(page);
  expect(readFile('CFM26/sprint/config.yaml')).toContain('{bib}-time');
});

test('writes the rules of an event in Markdown or gives them as a PDF, shown from its race page', async ({ page }) => {
  const race = await page.context().newPage();
  await race.goto('/CFM26/100m/race');
  await chooseLine(race);
  // No rules: no button
  await expect(race.getByTestId('current-line')).toBeVisible();
  await expect(race.getByTestId('rules-button')).toHaveCount(0);

  await page.goto('/CFM26/100m/config/rules');
  await expect(page.getByTestId('rules-none')).toBeVisible();
  // Formatted (WYSIWYG) by default: typed as shown, saved in Markdown
  const wysiwyg = page.getByTestId('markdown-wysiwyg').locator('.ProseMirror');
  await wysiwyg.click();
  await page.keyboard.type('## Article 0');
  await page.keyboard.press('Enter');
  await page.keyboard.type('First ');
  await page.keyboard.press('ControlOrMeta+b');
  await page.keyboard.type('bold');
  await expect(wysiwyg.getByRole('heading', { name: 'Article 0' })).toBeVisible();
  await expect(wysiwyg.locator('strong')).toHaveText('bold');
  await page.screenshot({ path: test.info().outputPath('rules-wysiwyg.png'), fullPage: true });
  await saved(page);
  expect(readFile('CFM26/100m/rules.md')).toMatch(/^## Article 0\n\nFirst \*\*bold\*\*\n?$/);

  // The text itself, with its toolbar and its preview
  await page.getByTestId('markdown-mode-text').check({ force: true });
  const editor = page.getByTestId('markdown-text');
  await expect(editor).toHaveValue(/^## Article 0\n\nFirst \*\*bold\*\*/);
  await editor.fill('Article 1');
  await editor.selectText();
  await page.getByTestId('markdown-tool-title').click();
  await editor.press('End');
  await editor.pressSequentially('\nEach participant has ');
  await page.getByTestId('markdown-tool-bold').click();
  await expect(editor).toHaveValue('## Article 1\nEach participant has **Bold**');
  await editor.fill('## Article 1\nEach participant has **one** run.\n\n<script>alert(1)</script>');
  const preview = page.getByTestId('markdown-preview');
  await expect(preview.getByRole('heading', { name: 'Article 1' })).toBeVisible();
  await expect(preview.locator('strong')).toHaveText('one');
  await expect(preview).toContainText('<script>alert(1)</script>');
  await page.screenshot({ path: test.info().outputPath('rules-settings.png'), fullPage: true });
  await saved(page);
  expect(readFile('CFM26/100m/rules.md')).toContain('Each participant has **one** run.');
  // Kept on this browser; the WYSIWYG editor shows the text saved
  await page.reload();
  await expect(page.getByTestId('markdown-text')).toHaveValue(/Each participant has \*\*one\*\* run\./);
  await page.getByTestId('markdown-mode-wysiwyg').check({ force: true });
  await expect(wysiwyg.getByRole('heading', { name: 'Article 1' })).toBeVisible();
  await expect(wysiwyg.locator('strong')).toHaveText('one');
  // Only shown another way: nothing to save
  await page.waitForTimeout(1500);
  await saved(page);
  expect(readFile('CFM26/100m/rules.md')).toBe('## Article 1\nEach participant has **one** run.\n\n<script>alert(1)</script>');

  // Shown at once on the race page
  await race.getByTestId('rules-button').click();
  const dialog = race.getByTestId('rules-dialog');
  await expect(dialog.getByRole('heading', { name: 'Article 1' })).toBeVisible();
  await expect(dialog.locator('strong')).toHaveText('one');
  await race.screenshot({ path: test.info().outputPath('rules-race.png') });
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();

  // A PDF in its place
  await page.getByTestId('rules-kind-pdf').check({ force: true });
  await expect(page.getByText('The rules are a text for now: choosing a PDF replaces it.')).toBeVisible();
  await page.getByTestId('rules-pdf-input').setInputFiles({ name: 'rules.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
  await expect(page.getByTestId('rules-pdf-file')).toContainText('The rules are a PDF (1 KB).');
  expect(readFile('CFM26/100m/rules.md')).toBe('');
  await race.getByTestId('rules-button').click();
  await expect(dialog.getByTestId('rules-pdf')).toHaveAttribute('src', /^\/api\/competitions\/CFM26\/100m\/rules\.pdf\?v=/);
  await dialog.getByRole('button', { name: 'Close' }).click();

  // Not a PDF: refused
  await page.getByTestId('rules-pdf-input').setInputFiles({ name: 'rules.pdf', mimeType: 'application/pdf', buffer: Buffer.from('nope') });
  await expect(page.getByText('The rules could not be saved: The rules must be a PDF file.')).toBeVisible();

  // A text only replaces the PDF once confirmed
  await page.getByTestId('rules-kind-markdown').check({ force: true });
  page.once('dialog', (confirm) => {
    expect(confirm.message()).toBe('Replace the PDF of the rules with this text?');
    return confirm.dismiss();
  });
  await wysiwyg.click();
  await page.keyboard.type('Oops');
  await expect(page.getByTestId('rules-pdf-file')).toBeVisible();
  expect(readFile('CFM26/100m/rules.pdf')).toContain('%PDF-1.4');

  // Removed: the button goes
  page.once('dialog', (confirm) => confirm.accept());
  await page.getByTestId('rules-remove').click();
  await expect(page.getByTestId('rules-none')).toBeVisible();
  await expect(race.getByTestId('rules-button')).toHaveCount(0);
});

test('gives an event type rules, copied to the event that takes its settings', async ({ page }) => {
  await page.request.post('/api/event-types', { data: { name: 'Sprint', settings: { attempts: 2 } } });
  await page.goto('/event-types/new/rules');
  await expect(page.getByTestId('rules-new-type')).toBeVisible();
  await page.goto('/event-types/edit/Sprint');
  await page.getByRole('tab', { name: 'Rules' }).click();
  await expect(page.getByTestId('rules-none')).toHaveText('This event type has no rules yet.');
  await page.getByTestId('rules-kind-pdf').check({ force: true });
  await page.getByTestId('rules-pdf-input').setInputFiles({ name: 'rules.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
  await expect(page.getByTestId('rules-pdf-file')).toContainText('The rules are a PDF (1 KB).');
  await page.screenshot({ path: test.info().outputPath('type-rules.png'), fullPage: true });

  await page.goto('/CFM26/100m/config');
  page.once('dialog', (dialog) => {
    expect(dialog.message()).toBe('Replace the current settings with those of Sprint (but the period and access)?');
    return dialog.accept();
  });
  await page.getByTestId('settings-source').selectOption('Sprint');
  await expect(page.getByTestId('settings-applied')).toContainText('Its rules will be copied too.');
  await closeSettings(page);
  await expect.poll(() => readFile('CFM26/100m/rules.pdf')).toContain('%PDF-1.4');
});

test('keeps the finals settings in an event type: the event that gives the finalists, and a filter on any column', async ({ page }) => {
  writeFiles({ 'CFM26/Finals/config.yaml': '' });
  await page.goto('/event-types/new');
  await page.getByTestId('type-name').fill('Final');
  await page.getByText('Knockout finals', { exact: true }).click();
  await page.getByTestId('finals-source-name').fill('100m');
  await expect(page.getByTestId('ranked-filter-value')).toHaveCount(0);
  await page.getByTestId('ranked-filter-column').fill('Nation');
  await page.getByTestId('ranked-filter-value').fill('FRA');
  await page.getByTestId('ranked-filter-match').selectOption('equals');
  await page.screenshot({ path: test.info().outputPath('type-finals.png'), fullPage: true });
  await saved(page);
  // Added once it has a name, the page goes on at its address
  await expect(page).toHaveURL(/event-types\/edit\/Final$/);
  await page.reload();
  await expect(page.getByTestId('finals-source-name')).toHaveValue('100m');
  await expect(page.getByTestId('ranked-filter-column')).toHaveValue('Nation');

  await page.goto('/CFM26/Finals/config');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByTestId('settings-source').selectOption('Final');
  await expect(page.getByTestId('finals-source')).toHaveValue('100m');
  // The same filter as in the type: the participants of 100m have no such column yet
  await expect(page.getByTestId('ranked-filter-column')).toHaveValue('Nation');
  await saved(page);
  await expect.poll(() => readFile('CFM26/Finals/config.yaml')).toContain('finalsSource: "100m"');
  expect(readFile('CFM26/Finals/config.yaml')).toContain('rankedFilter: {"column":"Nation","match":"equals","value":"FRA"}');
});
