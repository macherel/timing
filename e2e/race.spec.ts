import { expect, test, type Page } from '@playwright/test';
import { SAMPLE, resetServer, cross, getReady, participantInput, pickParticipant, readFile, chooseLine, resetWorkDir, startRun, writeFiles, closeSettings, notSaved, saved } from './helpers';

/** Opens the settings page of the event with the gear beside the title. */
async function openSettings(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Event settings' }).click();
  await expect(page).toHaveURL(/\/CFM26\/100m\/config$/);
}

test.beforeEach(async ({ request }) => {
  resetWorkDir();
  await resetServer(request);
});

test('times a run from the start to the finish gate and saves it', async ({ page, request }) => {
  await page.goto('/CFM26/100m/race');
  await chooseLine(page);
  await pickParticipant(page, 'hug', '7 Hugo Guérin');
  await expect(page.getByText('Attempt 1', { exact: true })).toBeVisible();

  await getReady(page);
  // The participant cannot change during a run
  await expect(participantInput(page)).toBeDisabled();

  await cross(request, 'start');
  await expect(page.getByRole('timer')).toBeVisible();
  await cross(request, 'finish');

  const row = page.locator('.results tbody tr');
  await expect(row).toHaveCount(1);
  await expect(row.locator('td').nth(1)).toHaveText(/^\d+\.\d{2}$/);
  await expect(page.getByText('Attempt 2', { exact: true })).toBeVisible();
  await expect.poll(() => readFile('CFM26/100m/CFM26-100m-results.csv')).toMatch(/\n7;Hugo Guérin;.+;OK;/);
});

/** Makes the page lose the focus, or take it back, as when another window is clicked. */
async function setFocus(page: Page, focused: boolean): Promise<void> {
  await page.evaluate((value) => {
    Object.defineProperty(document, 'hasFocus', { value: () => value, configurable: true });
    window.dispatchEvent(new Event(value ? 'focus' : 'blur'));
  }, focused);
}

test('keeps the race page during a run, and alerts when it loses the focus', async ({ page, request }) => {
  await page.goto('/CFM26/100m/race');
  await chooseLine(page);
  await pickParticipant(page, 'hug', '7 Hugo Guérin');
  // Without a run, the page can be left, and losing the focus is no matter
  const live = page.getByRole('navigation', { name: 'Race, results or live page' }).getByLabel('Live');
  await expect(live).toHaveAttribute('href', /\/CFM26\/100m\/live$/);
  await setFocus(page, false);
  await expect(page.getByTestId('focus-alert')).toHaveCount(0);
  await setFocus(page, true);

  await startRun(page, request);
  // The race / live switch and the other pages of the menu are disabled, and the page cannot be left by a link
  await expect(live).not.toHaveAttribute('href');
  await expect(live).toHaveAttribute('title', 'A run is in progress: the page cannot change until it ends.');
  await page.getByRole('button', { name: 'Timing menu' }).click();
  await expect(page.getByRole('menuitem', { name: 'Configuration' })).toHaveAttribute('aria-disabled', 'true');
  await page.getByRole('button', { name: 'Timing menu' }).click();
  await page.getByRole('link', { name: 'Event settings' }).click();
  await expect(page.getByTestId('page-locked')).toBeVisible();
  await expect(page).toHaveURL(/\/CFM26\/100m\/race$/);

  // Out of focus, the page flashes until it has it again
  await setFocus(page, false);
  await expect(page.getByTestId('focus-alert')).toHaveClass(/flashing/);
  await setFocus(page, true);
  await expect(page.getByTestId('focus-alert')).toHaveCount(0);

  // Once the run ended, the page can be left again
  await cross(request, 'finish');
  await expect(page.locator('.results tbody tr')).toHaveCount(1);
  await expect(live).toHaveAttribute('href', /\/CFM26\/100m\/live$/);

  // Without flashing in the settings of the event, it still says it, steadily
  writeFiles({ 'CFM26/100m/config.yaml': 'focusFlash: false\nfocusSound: false\n' });
  await page.reload();
  await chooseLine(page);
  await pickParticipant(page, 'lea', '12 Léa Martin');
  await startRun(page, request);
  await setFocus(page, false);
  await expect(page.getByTestId('focus-alert')).toBeVisible();
  await expect(page.getByTestId('focus-alert')).not.toHaveClass(/flashing/);
});

test('times runs on two lines at once, each from its own gates', async ({ page, request }) => {
  await page.goto('/CFM26/100m/race');
  await chooseLine(page);
  const back = () => page.getByRole('button', { name: 'Back to the choice of a line' }).click();
  await expect(page.getByTestId('current-line')).toHaveText('Line 1');
  await pickParticipant(page, 'hug', '7 Hugo Guérin');
  await startRun(page, request);

  // The other line is free: another participant can get ready and run on it meanwhile
  await back();
  await expect(page.getByTestId('line-choice').getByRole('button', { name: /^Line 1/ })).toContainText('7 Hugo Guérin');
  await chooseLine(page, 'Line 2');
  await expect(participantInput(page)).toBeEnabled();
  await pickParticipant(page, 'lea', '12 Léa Martin');
  await getReady(page);
  await cross(request, 'start', undefined, 'Line 2');
  await expect(page.getByRole('timer')).toBeVisible();
  await cross(request, 'finish', undefined, 'Line 2');
  await expect(page.locator('.results tbody tr')).toHaveCount(1);
  // The results file records the computer and the line of the run, and the line shows its last runs from it
  await expect.poll(() => readFile('CFM26/100m/CFM26-100m-results.csv')).toMatch(/\n12;Léa Martin;.+;OK;[^;\n]+;Line 2;/);
  const recent = page.getByTestId('recent-runs').locator('tbody tr');
  await expect(recent).toHaveCount(1);
  await expect(recent).toContainText('Léa Martin');

  // Hugo is still running on line 1, until its finish gate
  await back();
  await chooseLine(page, 'Line 1');
  await expect(participantInput(page)).toHaveValue('7 · Hugo Guérin');
  await expect(page.getByRole('timer')).toBeVisible();
  await cross(request, 'finish', undefined, 'Line 1');
  await expect(page.locator('.results tbody tr')).toHaveCount(1);
  await expect.poll(() => readFile('CFM26/100m/CFM26-100m-results.csv')).toMatch(/\n7;Hugo Guérin;.+;OK;[^;\n]+;Line 1;/);
  // Only the runs of this line
  await expect(recent).toHaveCount(1);
  await expect(recent).toContainText('Hugo Guérin');
});

test('disqualifies a running participant, then turns the run into an invalid one that gives the attempt back', async ({ page, request }) => {
  writeFiles({ 'CFM26/100m/config.yaml': 'attempts: 1\n' });
  await page.goto('/CFM26/100m/race');
  await chooseLine(page);
  await expect(page.getByText('Participant (3 remaining / 3)')).toBeVisible();
  await pickParticipant(page, 'lea', '12 Léa Martin');
  await startRun(page, request);

  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Failed', exact: true }).click();

  const status = page.getByRole('combobox', { name: 'Status of run 1' });
  await expect(status).toHaveValue('dq');
  await expect(page.getByText('Its only attempt is used')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ready to start' })).toBeDisabled();
  await expect(page.getByText('Participant (2 remaining / 3)')).toBeVisible();

  // An invalid run is not the participant's fault: it does not use the attempt
  await status.selectOption('invalid');
  await expect(status).toHaveValue('invalid');
  await expect(page.getByText('Attempt 1 of 1', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ready to start' })).toBeEnabled();
  await expect.poll(() => readFile('CFM26/100m/CFM26-100m-results.csv')).toMatch(/\n12;Léa Martin;.+;;INVALID;/);
});

test('shows participants without attempts left as done in the list', async ({ page }) => {
  writeFiles({
    'CFM26/100m/config.yaml': 'attempts: 1\n',
    'CFM26/100m/CFM26-100m-results.csv':
      'bib;name;start;finish;status;updated\n21;Jean-Luc Martin;2026-11-05T10:00:00Z;2026-11-05T10:00:10Z;OK;2026-11-05T10:00:10Z\n',
  });
  await page.goto('/CFM26/100m/race');
  await chooseLine(page);
  await participantInput(page).fill('martin');
  await expect(page.getByRole('option', { name: '21 Jean-Luc Martin' })).toContainText('done');
  await expect(page.getByRole('option', { name: '12 Léa Martin' })).not.toContainText('done');
});

test('locks the event from its settings, which disables runs and result changes', async ({ page }) => {
  writeFiles({
    'CFM26/100m/CFM26-100m-results.csv':
      'bib;name;start;finish;status;updated\n7;Hugo Guérin;2026-11-05T10:00:00Z;2026-11-05T10:00:10Z;OK;2026-11-05T10:00:10Z\n',
  });
  await page.goto('/CFM26/100m/race');
  await chooseLine(page);
  await pickParticipant(page, '7', '7 Hugo Guérin');

  await openSettings(page);
  await page.getByText('Locked', { exact: true }).click();
  await page.screenshot({ path: test.info().outputPath('lock.png'), fullPage: true });
  await closeSettings(page);

  // Back on the race page, on the same line
  await expect(page).toHaveURL(/\/CFM26\/100m\/race$/);
  await pickParticipant(page, '7', '7 Hugo Guérin');
  await expect(page.getByText('CFM26 / 100m is closed: its results are locked.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ready to start' })).toBeDisabled();
  await expect(page.getByRole('combobox', { name: 'Status of run 1' })).toBeDisabled();
  expect(readFile('CFM26/100m/config.yaml')).toContain('access: locked');
});

test('shows the times with the precision and rounding of the event settings', async ({ page }) => {
  writeFiles({
    'CFM26/100m/CFM26-100m-results.csv':
      'bib;name;start;finish;status;updated\n7;Hugo Guérin;2026-11-05T10:00:00Z;2026-11-05T10:00:10.3441Z;OK;2026-11-05T10:00:11Z\n',
  });
  await page.goto('/CFM26/100m/race');
  await chooseLine(page);
  await pickParticipant(page, '7', '7 Hugo Guérin');
  // By default: rounded up to the hundredth
  const time = page.locator('.results tbody tr td').nth(1);
  await expect(time).toHaveText('10.35');

  await openSettings(page);
  await page.getByRole('tab', { name: 'Advanced settings' }).click();
  await page.getByTestId('group-measure').locator(':scope > summary').click();
  await page.getByText('Thousandth', { exact: true }).click();
  await page.getByText('Truncate', { exact: true }).click();
  await expect(page.getByText('A measured time of 12.3456 s gives 12.345.')).toBeVisible();
  await closeSettings(page);

  await pickParticipant(page, '7', '7 Hugo Guérin');
  await expect(time).toHaveText('10.344');
  expect(readFile('CFM26/100m/config.yaml')).toMatch(/precision: thousandth\n.*\nrounding: truncate\n/);
  // The fraction of a second in the unit of the precision
  await expect.poll(() => readFile('CFM26/100m/CFM26-100m-uda-results.csv')).toContain('7,,0,10,344\r\n');
});

test('asks for the line each time it is opened, and goes back to this choice', async ({ page }) => {
  await page.goto('/CFM26/100m/race');
  const choice = page.getByTestId('line-choice');
  await expect(choice.getByRole('heading', { name: 'Which line do you time on?' })).toBeVisible();
  await expect(participantInput(page)).toHaveCount(0);

  await choice.getByRole('button', { name: /^Line 2/ }).click();
  await expect(page.getByTestId('current-line')).toHaveText('Line 2');
  // No tabs: changing the line always goes through the choice
  await expect(page.getByRole('tab')).toHaveCount(0);
  await expect(participantInput(page)).toBeVisible();

  // The back button goes back to the choice
  await page.getByRole('button', { name: 'Back to the choice of a line' }).click();
  await expect(choice).toBeVisible();
  await choice.getByRole('button', { name: /^Line 1/ }).click();
  await expect(page.getByTestId('current-line')).toHaveText('Line 1');

  // Asked again when the page is opened again
  await page.reload();
  await expect(choice).toBeVisible();
});

test('opens a disabled line to see its results, but starts no run on it', async ({ browser, request }) => {
  const gate = (mask: number) => `{ device: "G", byteIndex: 0, mask: ${mask}, value: ${mask} }`;
  resetWorkDir({
    ...SAMPLE,
    'config.yaml': [
      'lines:',
      `  - { name: "North", enabled: true, start: ${gate(1)}, finish: ${gate(2)} }`,
      `  - { name: "Off", enabled: false, start: ${gate(1)}, finish: ${gate(2)} }`,
      'devices: [{ name: "G", vendorId: 1, productId: 1 }]',
    ].join('\n'),
  });
  await resetServer(request);
  const page = await (await browser.newContext()).newPage();
  await page.goto('/CFM26/100m/race');
  const choice = page.getByTestId('line-choice');
  const disabled = 'No new start on this line: it is disabled on the Configuration page. Its results can still be changed.';
  await expect(choice.getByRole('button', { name: /^Off/ })).toHaveAttribute('title', disabled);
  await choice.getByRole('button', { name: /^Off/ }).click();
  await expect(page.getByTestId('start-blocked')).toHaveText(disabled);
  await pickParticipant(page, 'hug', '7 Hugo Guérin');
  await expect(page.getByRole('button', { name: 'Ready to start' })).toBeDisabled();

  // The other line starts runs
  await page.getByRole('button', { name: 'Back to the choice of a line' }).click();
  await chooseLine(page, 'North');
  await expect(page.getByTestId('start-blocked')).toHaveCount(0);
  // The participant selected on the line left is not on this one
  await expect(participantInput(page)).toHaveValue('');
  await pickParticipant(page, 'hug', '7 Hugo Guérin');
  await expect(page.getByRole('button', { name: 'Ready to start' })).toBeEnabled();
  await page.context().close();
});

test('times an event by hand with its trigger key, on the manual line', async ({ page }) => {
  await page.goto('/CFM26/100m/race');
  // The manual line is not one of the lines to choose
  await expect(page.getByTestId('line-choice').getByRole('button')).toHaveCount(2);

  await openSettings(page);
  // Without the setting, the event is timed by the gates
  await expect(page.getByRole('radio', { name: 'Gates' })).toBeChecked();
  await expect(page.getByTestId('trigger-key')).toHaveCount(0);
  await page.getByText('Manual (keyboard)', { exact: true }).click();
  // What a choice does shows when it is pointed at, not under it
  await expect(page.locator('label', { hasText: 'Manual (keyboard)' })).toHaveAttribute('title', /on a manual line \(“Manuel”, “Manuel 2”…, one per tab\)/);
  await expect(page.getByText('on a manual line (“Manuel”')).toHaveCount(0);
  // The help of a field shows while its mark is pointed at
  await page.locator('label', { hasText: 'Attempts per participant' }).getByTestId('help-mark').hover();
  await expect(page.getByRole('tooltip')).toContainText('do not use up an attempt');
  await page.screenshot({ path: test.info().outputPath('help.png') });
  await page.mouse.move(0, 0);
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  // The space bar by default, changed by pressing the new key: any key, Tab too
  await expect(page.getByTestId('trigger-key')).toHaveText('Space');
  await page.getByRole('button', { name: 'Change the key' }).click();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('trigger-key')).toHaveText('Tab');
  // Taken for the choice only: the focus did not move to the next field
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BODY');
  await page.getByRole('button', { name: 'Change the key' }).click();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('trigger-key')).toHaveText('Enter');
  await closeSettings(page);
  await expect.poll(() => readFile('CFM26/100m/config.yaml')).toMatch(/trigger: keyboard\n.*\ntriggerKey: Enter\n/);

  // No line to choose: the event runs on the manual line
  await expect(page.getByTestId('current-line')).toHaveText('Manuel');
  await expect(page.getByRole('button', { name: 'Back to the choice of a line' })).toHaveCount(0);
  await pickParticipant(page, 'hug', '7 Hugo Guérin');

  // Nobody is ready: the key does nothing
  await participantInput(page).blur();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Waiting for the start…')).toHaveCount(0);
  await getReady(page);
  await expect(page.getByTestId('key-hint')).toHaveText('Press Enter to start.');
  // Only the trigger key starts the run
  await page.keyboard.press('Space');
  await expect(page.getByText('Waiting for the start…')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('timer')).toBeVisible();
  await expect(page.getByTestId('key-hint')).toHaveText('Press Enter at the finish.');

  // A focused button is not clicked by the key during the run: the press finishes the run
  page.on('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('button', { name: 'Invalidate' }).focus();
  await page.keyboard.press('Enter');
  const row = page.locator('.results tbody tr');
  await expect(row).toHaveCount(1);
  await expect(row.locator('td').nth(1)).toHaveText(/^\d+\.\d{2}$/);
  await expect.poll(() => readFile('CFM26/100m/CFM26-100m-results.csv')).toMatch(/\n7;Hugo Guérin;.+;OK;[^;]*;Manuel;/);
});

test('measures a distance typed by the operator, then validated or not, on the manual line', async ({ page }) => {
  await page.goto('/CFM26/100m/race');
  await openSettings(page);
  await expect(page.getByRole('radio', { name: 'Time' })).toBeChecked();
  await page.getByText('Distance', { exact: true }).click();
  await expect(page.locator('label', { hasText: /^\s*Distance\s*$/ })).toHaveAttribute('title', /The longest distance is the best/);
  // No best time nor trigger for a distance
  await expect(page.getByRole('radio', { name: 'Gates' })).toHaveCount(0);
  await closeSettings(page);
  await expect.poll(() => readFile('CFM26/100m/config.yaml')).toMatch(/\nmeasure: distance\n/);

  // No line to choose: the distance is typed on the manual line
  await expect(page.getByTestId('current-line')).toHaveText('Manuel');
  await pickParticipant(page, 'hug', '7 Hugo Guérin');
  // In centimetres
  await page.getByTestId('distance-input').fill('345');
  await page.getByTestId('distance-input').press('Enter');
  await expect(page.getByTestId('distance-to-validate')).toHaveText('345 cm');
  await page.getByRole('button', { name: 'Validate', exact: true }).click();

  const rows = page.locator('.results tbody tr');
  await expect(rows).toHaveCount(1);
  await expect(rows.locator('td').nth(1)).toHaveText('345 cm');
  await expect.poll(() => readFile('CFM26/100m/CFM26-100m-results.csv')).toMatch(/\n7;Hugo Guérin;[^;]+;[^;]+;345;OK;[^;]*;Manuel;/);
  await expect.poll(() => readFile('CFM26/100m/CFM26-100m-uda-results.csv')).toContain('7,,345\r\n');

  // A longer distance, not valid: saved with its distance, struck through
  await page.getByTestId('distance-input').fill('410');
  await page.getByRole('button', { name: 'Ready', exact: true }).click();
  await page.getByRole('button', { name: 'Failed', exact: true }).click();
  await expect(rows).toHaveCount(2);
  // The latest first
  await expect(rows.first().locator('td s')).toHaveText('410 cm');

  await page.goto('/CFM26/100m/live');
  await expect(page.locator('.ranking th.time')).toHaveText('Best distance');
  const time = page.locator('.ranking tbody tr').first().locator('td.time');
  await expect(time).toContainText('345 cm');
  // The run that just ended, failed, shown beside the best for information
  await expect(time.getByTestId('current-run')).toHaveText('Failed');
});

test('gives each tab its own manual line, so several participants run at once on one computer', async ({ page, context }) => {
  writeFiles({ 'CFM26/100m/config.yaml': 'measure: distance\n' });
  await page.goto('/CFM26/100m/race');
  await expect(page.getByTestId('current-line')).toHaveText('Manuel');
  const other = await context.newPage();
  await other.goto('/CFM26/100m/race');
  await expect(other.getByTestId('current-line')).toHaveText('Manuel 2');

  // Both ready at once, each in its tab
  await pickParticipant(page, 'hug', '7 Hugo Guérin');
  await page.getByTestId('distance-input').fill('345');
  await page.getByTestId('distance-input').press('Enter');
  await pickParticipant(other, 'lea', '12 Léa Martin');
  await other.getByTestId('distance-input').fill('290');
  await other.getByTestId('distance-input').press('Enter');
  await expect(page.getByTestId('distance-to-validate')).toHaveText('345 cm');
  await expect(other.getByTestId('distance-to-validate')).toHaveText('290 cm');

  await other.getByRole('button', { name: 'Validate', exact: true }).click();
  await page.getByRole('button', { name: 'Validate', exact: true }).click();
  await expect.poll(() => readFile('CFM26/100m/CFM26-100m-results.csv')).toMatch(/\n12;Léa Martin;[^;]+;[^;]+;290;OK;[^;]*;Manuel 2;/);
  await expect.poll(() => readFile('CFM26/100m/CFM26-100m-results.csv')).toMatch(/\n7;Hugo Guérin;[^;]+;[^;]+;345;OK;[^;]*;Manuel;/);
  // Each tab lists the last runs of its line
  await expect(other.getByTestId('recent-runs').locator('tbody tr')).toHaveCount(1);
  await expect(other.getByTestId('recent-runs')).toContainText('Léa Martin');

  // A reload keeps the line of the tab
  await other.reload();
  await expect(other.getByTestId('current-line')).toHaveText('Manuel 2');
});

test('does not let a participant selected on another line be selected again', async ({ page, context }) => {
  await page.goto('/CFM26/100m/race');
  await chooseLine(page, 'Line 1');
  await pickParticipant(page, 'hug', '7 Hugo Guérin');

  const other = await context.newPage();
  await other.goto('/CFM26/100m/race');
  await chooseLine(other, 'Line 2');
  await participantInput(other).fill('hug');
  const hugo = other.getByRole('option', { name: /7 Hugo Guérin/ });
  await expect(hugo).toHaveAttribute('aria-disabled', 'true');
  await expect(hugo.getByTestId('taken')).toContainText('on Line 1');
  // Playwright does not click a disabled option by itself
  await hugo.click({ force: true });
  await expect(participantInput(other)).toHaveValue('hug');

  // Once chosen another participant on the first line, Hugo is free again
  await pickParticipant(page, 'lea', '12 Léa Martin');
  await expect(hugo).not.toHaveAttribute('aria-disabled');
  await hugo.click();
  await expect(participantInput(other)).toHaveValue('7 · Hugo Guérin');
});

test('saves the event settings by itself, and closes them with the gear, asking first when a change cannot be saved', async ({ page }) => {
  await page.goto('/CFM26/100m/race');
  await chooseLine(page);
  const gear = page.getByRole('link', { name: 'Event settings' });

  // Nothing changed: closed at once, nothing written
  await openSettings(page);
  await gear.click();
  await expect(page).toHaveURL(/\/CFM26\/100m\/race$/);
  expect(readFile('CFM26/100m/config.yaml')).toBeNull();

  // Left right after a change: saved before
  await openSettings(page);
  await page.getByRole('tab', { name: 'Advanced settings' }).click();
  await page.getByTestId('group-measure').locator(':scope > summary').click();
  await page.getByText('Thousandth', { exact: true }).click();
  await gear.click();
  await expect(page).toHaveURL(/\/CFM26\/100m\/race$/);
  expect(readFile('CFM26/100m/config.yaml')).toContain('precision: thousandth');

  // A wrong change: asks, and stays when the answer is no
  await openSettings(page);
  await page.getByLabel('Attempts per participant').fill('0');
  const answers: string[] = [];
  page.on('dialog', (dialog) => {
    answers.push(dialog.message());
    return answers.length === 1 ? dialog.dismiss() : dialog.accept();
  });
  await gear.click();
  await expect.poll(() => answers.length).toBe(1);
  await expect(page).toHaveURL(/\/CFM26\/100m\/config$/);
  await gear.click();
  await expect(page).toHaveURL(/\/CFM26\/100m\/race$/);
  expect(answers).toEqual(Array(2).fill('Some changes could not be saved. Leave this page anyway?'));
  expect(readFile('CFM26/100m/config.yaml')).not.toContain('attempts: 0');
});

test('saves the event settings but the wrong ones, highlighted, and says which field is wrong', async ({ page }) => {
  await page.goto('/CFM26/100m/config');
  const status = page.getByTestId('save-problems');
  const dot = (name: string) => page.getByRole('tab', { name });
  await expect(dot('Basic settings')).toHaveAttribute('data-state', 'saved');
  await page.getByLabel('Attempts per participant').fill('0');
  await notSaved(page);
  await expect(status).toContainText('Attempts per participant –');
  const wrong = page.locator('.unsaved');
  await expect(wrong).toHaveAttribute('data-part', 'attempts');
  await expect(wrong).toHaveClass(/refused/);
  await page.screenshot({ path: test.info().outputPath('unsaved.png') });
  // The others are saved all the same
  await page.getByText('Longest', { exact: true }).click();
  await expect.poll(() => readFile('CFM26/100m/config.yaml')).toContain('best: longest');
  expect(readFile('CFM26/100m/config.yaml')).not.toContain('attempts: 0');
  await expect(wrong).toHaveCount(1);
  await expect(dot('Basic settings')).toHaveAttribute('data-state', 'wrong');
  await expect(dot('Advanced settings')).toHaveAttribute('data-state', 'saved');

  // An end before the start, still said from another tab
  await page.getByLabel('Attempts per participant').fill('');
  await page.getByLabel('Start').fill('2026-11-05T18:00');
  await saved(page);
  await page.getByLabel('End').fill('2026-11-05T08:00');
  await notSaved(page);
  await page.getByRole('tab', { name: 'Advanced settings' }).click();
  await expect(status).toContainText('End –');
  await expect(dot('Basic settings')).toHaveAttribute('data-state', 'wrong');
  await page.getByRole('tab', { name: 'Basic settings' }).click();
  expect(readFile('CFM26/100m/config.yaml')).not.toMatch(/^end:/m);

  // Corrected: saved
  await page.getByLabel('End').fill('2026-11-05T19:00');
  await saved(page);
  await expect(status).toHaveCount(0);
  await expect(wrong).toHaveCount(0);
  expect(readFile('CFM26/100m/config.yaml')).toMatch(/^end:/m);
});

test('lists the problems of the participant files', async ({ page }) => {
  writeFiles({ 'CFM26/100m/men.csv': 'bib;name\n7;Hugo Guérin\nx;No bib\n' });
  await page.goto('/CFM26/100m/race');
  await chooseLine(page);
  // The participant list opens when the page focuses the search field: close it
  await participantInput(page).press('Escape');
  await page.getByText('1 problem in the files of 100m').click();
  await expect(page.getByText('men.csv, line 3: bib "x" is not a number')).toBeVisible();
});
