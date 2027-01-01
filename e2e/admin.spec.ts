import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { expect, test } from '@playwright/test';
import { chooseLine, notSaved, readFile, resetServer, resetWorkDir, saved, writeFiles } from './helpers';
import { PORT, WORK_DIR } from './env';

test.beforeEach(() => resetWorkDir());

test.describe('configuration page', () => {
  test('creates config.yaml with a line on a device, after the problems are fixed', async ({ page }) => {
    await page.goto('/config');
    await expect(page.getByText('does not exist yet: the first change creates it')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Lines' })).toHaveAttribute('aria-selected', 'true');

    await page.getByRole('tab', { name: 'Devices' }).click();
    await expect(page).toHaveURL(/\/config\/devices$/);
    await page.getByRole('button', { name: '+ Add device' }).click();
    // A new device has no IDs yet: the backend lists the problem on the device, counted on its tab
    await expect(page.getByText('vendorId and productId must be integers')).toBeVisible();
    await expect(page.getByRole('tab', { name: /^Devices/ })).toHaveAttribute('data-state', 'wrong');
    await notSaved(page);
    expect(readFile('config.yaml')).toBeNull();

    await page.getByLabel('Device name').fill('Receiver');
    await page.getByLabel('Vendor ID (hex)').fill('0x046d');
    await page.getByLabel('Product ID (hex)').fill('c548');
    await saved(page);

    // A new line uses the only device for its start and finish; its buttons are still to set
    await page.getByRole('tab', { name: 'Lines' }).click();
    await page.getByRole('button', { name: '+ Add line' }).click();
    await expect(page.getByText('Start: byteIndex, mask and value must be integers')).toBeVisible();
    for (const [gate, mask] of [['Start', '0x01'], ['Finish', '0x02']]) {
      const fieldset = page.getByRole('group', { name: gate });
      await expect(fieldset.getByLabel('Device')).toHaveValue(/\d+/);
      await fieldset.getByLabel('Byte').fill('1');
      await fieldset.getByLabel('Mask').fill(mask);
      await fieldset.getByLabel('Value').fill(mask);
    }
    await page.getByRole('group', { name: 'Finish' }).getByLabel('Crossing on').selectOption('release');
    await saved(page);
    await page.getByRole('tab', { name: 'Devices' }).click();
    await expect(page.getByText('Used by: Line 1')).toBeVisible();

    await saved(page);
    const file = readFile('config.yaml')!;
    expect(file).toContain('vendorId: 0x046d');
    expect(file).toContain('productId: 0xc548');
    expect(file).toMatch(/lines:\n {2}- name: "Line 1"\n {4}enabled: true\n {4}start:\n {6}device: "Receiver"\n {6}byteIndex: 1\n {6}mask: 0x01/);
    expect(file).toMatch(/finish:\n {6}device: "Receiver"\n {6}byteIndex: 1\n {6}mask: 0x02\n {6}value: 0x02\n {6}edge: release/);
  });

  test('keeps the lines on their device when it is renamed, and asks before removing a used device', async ({ page }) => {
    writeFiles({
      'config.yaml': [
        'lines:',
        '  - { name: "North", enabled: true, start: { device: "G", byteIndex: 0, mask: 1, value: 1 }, finish: { device: "G", byteIndex: 0, mask: 2, value: 2 } }',
        'devices: [{ name: "G", vendorId: 1, productId: 1 }]',
      ].join('\n'),
    });
    await page.goto('/config/devices');
    await page.getByLabel('Device name').fill('Gate');
    await page.getByRole('tab', { name: 'Lines' }).click();
    await expect(page.getByRole('group', { name: 'Start' }).getByLabel('Device')).toContainText('Gate');
    await saved(page);
    await page.getByRole('tab', { name: 'Devices' }).click();

    page.once('dialog', (dialog) => {
      expect(dialog.message()).toBe('Remove device "Gate"? It is used by: North. Their start or finish will have no device.');
      return dialog.dismiss();
    });
    await page.getByTitle('Remove device').click();
    await expect(page.getByLabel('Device name')).toHaveValue('Gate');
  });

  test('saves the port and the sync settings', async ({ page }) => {
    writeFiles({ 'config.yaml': 'devices: []\n' });
    await page.goto('/config');
    await expect(page.getByText('No line yet')).toBeVisible();
    await page.getByRole('tab', { name: 'Network' }).click();
    await page.getByLabel('Port of the app').fill('70000');
    await expect(page.getByText('port must be a whole number from 1 to 65535')).toBeVisible();
    await notSaved(page);
    // The rest is saved all the same
    await expect(page.locator('.unsaved')).toHaveAttribute('data-part', 'port');
    await expect(page.locator('.refused')).toHaveAttribute('data-part', 'port');
    await page.getByTestId('https-enabled').uncheck();
    await expect.poll(() => readFile('config.yaml')).toContain('httpsPort: false');
    expect(readFile('config.yaml')).not.toContain('70000');
    await page.screenshot({ path: test.info().outputPath('unsaved.png') });
    await page.getByTestId('https-enabled').check();
    await page.getByLabel('Port of the app').fill('8080');

    await page.getByText('Sync the competitions with the other computers').click();
    await page.getByLabel('Key', { exact: true }).fill('amber-otter-glide');
    await page.getByLabel('Name of this computer').fill('Finish line');
    await page.keyboard.press('Tab');
    await saved(page);
    await expect.poll(() => readFile('config.yaml')).toMatch(/port: 8080[\s\S]*sync:\n {2}key: "amber-otter-glide"\n {2}name: "Finish line"/);
  });

  test('opens the app over HTTPS for the other computers, with the certificate of this computer to install on them', async ({ page, browser }) => {
    writeFiles({ 'config.yaml': 'devices: []\n' });
    await page.goto('/config/network');
    const status = page.getByTestId('https-status');
    // The server of the tests: HTTPS on its port + 1
    const httpsPort = PORT + 1;
    await expect(status.getByRole('link', { name: `https://${os.hostname().toLowerCase()}.local:${httpsPort}` })).toBeVisible();
    await expect(page.getByTestId('https-insecure-here')).toHaveCount(0);
    // Empty: the port of the app + 1, that of config.yaml (none here: 3001)
    await expect(page.getByTestId('https-port')).toHaveAttribute('placeholder', '3002');
    await page.screenshot({ path: test.info().outputPath('https.png'), fullPage: true });
    // The certificate to install: that of an authority, with the fingerprint shown
    const response = await page.request.get('/api/https/ca.crt');
    expect(response.headers()['content-disposition']).toBe('attachment; filename="timing-ca.crt"');
    const authority = new crypto.X509Certificate(await response.body());
    expect(authority.ca).toBe(true);
    await expect(page.getByTestId('https-fingerprint')).toHaveText(authority.fingerprint256);

    // Over HTTPS: a secure context, with its WebSocket (here without the authority installed: the warning is skipped)
    const context = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: `https://127.0.0.1:${httpsPort}` });
    const secure = await context.newPage();
    await secure.goto('/CFM26/100m/race');
    await chooseLine(secure);
    expect(await secure.evaluate(() => window.isSecureContext)).toBe(true);
    await expect(secure.getByTestId('current-line')).toBeVisible();
    await context.close();

    // Turned off: false in config.yaml, read at the next start
    await page.getByTestId('https-enabled').uncheck();
    await saved(page);
    expect(readFile('config.yaml')).toContain('httpsPort: false');
  });

  test('shows an invalid config.yaml as text, to fix it by hand', async ({ page }) => {
    writeFiles({ 'config.yaml': 'devices: [\n' });
    await page.goto('/config');
    await expect(page.getByText('config.yaml cannot be shown in the form because it is invalid:')).toBeVisible();
    await expect(page.locator('pre.raw')).toHaveText('devices: [\n');

    // Fixed by hand, then changed again: the page follows the file
    writeFiles({ 'config.yaml': 'port: 8081\ndevices: []\n' });
    await page.getByRole('tab', { name: 'Network' }).click();
    await expect(page.getByLabel('Port of the app')).toHaveValue('8081');
    writeFiles({ 'config.yaml': 'port: 8082\ndevices: []\n' });
    await expect(page.getByLabel('Port of the app')).toHaveValue('8082');
  });

  test('asks before leaving with a change that cannot be saved', async ({ page }) => {
    writeFiles({ 'config.yaml': 'devices: []\n' });
    await page.goto('/config/network');
    await page.getByLabel('Port of the app').fill('80800');
    await notSaved(page);
    // Another tab keeps them, without asking
    await page.getByRole('tab', { name: 'Access' }).click();
    await page.getByRole('tab', { name: 'Network' }).click();
    await expect(page.getByLabel('Port of the app')).toHaveValue('80800');

    page.once('dialog', (dialog) => {
      expect(dialog.message()).toBe('Some changes could not be saved. Leave this page anyway?');
      return dialog.dismiss();
    });
    await page.getByRole('button', { name: /Timing/ }).click();
    await page.getByRole('menuitem', { name: 'Diagnostics' }).click();
    await expect(page).toHaveURL(/\/config\/network$/);
  });

  test('chooses another working folder, browsed to, with its competitions and lines', async ({ page, request }) => {
    const other = `${WORK_DIR}-other`;
    resetWorkDir({ 'Season/UNICON22/Jump/men.csv': 'bib;name\n7;Hugo Guérin\n', 'Season/config.yaml': 'devices: []\n' }, other);
    try {
      await page.goto('/config/folder');
      await expect(page.getByTestId('work-dir')).toHaveText(WORK_DIR);
      // The server is started with --work-dir: another folder is only used until the next start
      await expect(page.getByText('This folder is set at startup by --work-dir')).toBeVisible();

      await page.getByTestId('work-dir-input').fill(other);
      await page.getByRole('button', { name: 'Open', exact: true }).click();
      await page.getByTestId('work-dir-directories').getByRole('button', { name: /Season/ }).click();
      await expect(page.getByTestId('work-dir-input')).toHaveValue(`${other}/Season`);
      await expect(page.getByText('holds a config.yaml')).toHaveCount(1);

      page.once('dialog', (dialog) => dialog.accept());
      await page.getByRole('button', { name: 'Use this folder' }).click();
      await expect(page.getByTestId('work-dir')).toHaveText(`${other}/Season`);
      await expect(page.getByText('holds a config.yaml')).toHaveCount(2);

      await page.goto('/');
      await expect(page.getByText('UNICON22')).toBeVisible();
      await expect(page.getByText('CFM26')).toHaveCount(0);

      // A new folder, created from the browser, then a folder typed that does not exist yet
      await page.goto('/config/folder');
      page.once('dialog', (dialog) => dialog.accept('2027'));
      await page.getByRole('button', { name: 'New folder' }).click();
      await expect(page.getByTestId('work-dir-input')).toHaveValue(`${other}/Season/2027`);
      await expect(page.getByText('No subfolder.')).toBeVisible();
      await page.getByTestId('work-dir-input').fill(`${other}/Season/2028`);
      page.once('dialog', (dialog) => dialog.accept());
      await page.getByRole('button', { name: 'Open', exact: true }).click();
      // The folder shown once created
      await expect(page.locator('.browser .mono')).toHaveText(`${other}/Season/2028`);
      expect(fs.readdirSync(`${other}/Season`).sort()).toEqual(['2027', '2028', 'UNICON22', 'config.yaml']);
    } finally {
      expect((await request.put('/api/work-dir', { data: { path: WORK_DIR } })).ok()).toBe(true);
      fs.rmSync(other, { recursive: true, force: true });
    }
  });
});

test('the administration password hides the administration until it is typed', async ({ page }) => {
  await page.goto('/config/access');
  await page.getByTestId('admin-password').fill('s3cret');
  // Saved as soon as the field is left
  await page.keyboard.press('Tab');
  await saved(page);
  await expect.poll(() => readFile('config.yaml')).toContain('adminPassword: "s3cret"');

  // The browser that set the password stays unlocked; the padlock locks it
  await page.getByRole('button', { name: 'Lock the administration' }).click();
  await expect(page).toHaveURL(/\/CFM26\/100m\/race$/);
  await page.getByRole('button', { name: /Timing/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Diagnostics' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Competitions' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Source code' })).toHaveAttribute('href', 'https://github.com/macherel/timing');
  // Anyone can close the app
  await expect(page.getByRole('menuitem', { name: 'Quit the app' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('link', { name: 'Event settings' })).toHaveCount(0);

  // The administration URLs lead to the home page, the settings of an event to its race page
  await page.goto('/diagnostics');
  await expect(page).toHaveURL(/\/CFM26\/100m\/race$/);
  await page.goto('/CFM26/100m/config');
  await expect(page).toHaveURL(/\/CFM26\/100m\/race$/);

  await page.getByRole('button', { name: 'Unlock the administration' }).click();
  await page.getByLabel('Password').fill('wrong');
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(page.getByText('Wrong password.')).toBeVisible();
  await page.getByLabel('Password').fill('s3cret');
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await page.getByRole('button', { name: /Timing/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Diagnostics' })).toBeVisible();
});

test('diagnostics page shows the backend and the configuration state', async ({ page }) => {
  writeFiles({ 'config.yaml': 'devices: []\n' });
  await page.goto('/diagnostics');
  await expect(page.locator('.summary')).toContainText('online');
  await expect(page.locator('.summary')).toContainText('connected');
  await expect(page.getByRole('link', { name: 'Edit configuration' })).toBeVisible();
});

test.describe('language', () => {
  // The lines of the server: a config.yaml written by an earlier test is still loaded after the working directory is reset
  test.beforeEach(({ request }) => resetServer(request));

  test('switches to French with the flag, and keeps it after a reload', async ({ page }) => {
    await page.goto('/CFM26/100m/race');
    await chooseLine(page);
    // In the navigation bar: the flag of the current language opens the list of the languages
    await page.getByRole('button', { name: 'Language: English' }).click();
    await page.getByRole('menuitemradio', { name: 'Français' }).click();
    await expect(page.getByRole('menuitemradio')).toHaveCount(0);

    await expect(page.getByPlaceholder('Numéro de dossard ou nom')).toBeVisible();
    await expect(page).toHaveTitle('Course · Timing');
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');

    await page.reload();
    await chooseLine(page);
    await expect(page.getByPlaceholder('Numéro de dossard ou nom')).toBeVisible();
    await page.getByRole('button', { name: 'Langue : Français' }).click();
    await expect(page.getByRole('menuitemradio', { name: 'Français' })).toHaveAttribute('aria-checked', 'true');
  });

  test("uses the browser's language the first time", async ({ browser }) => {
    const context = await browser.newContext({ locale: 'fr-FR' });
    const page = await context.newPage();
    await page.goto('/CFM26/100m/live');
    await expect(page).toHaveTitle('Direct · Timing');
    await expect(page.getByRole('heading', { name: 'Classement provisoire' })).toBeVisible();
    await context.close();
  });
});

test('quits the app from the menu, asking again while a participant is on a line', async ({ page }) => {
  // The server of the tests must keep running: its answers are given here
  const bodies: string[] = [];
  await page.route('/api/shutdown', (route) => {
    bodies.push(route.request().postData() ?? '');
    return bodies.length === 1
      ? route.fulfill({ status: 409, json: { problems: ['A participant is ready or running on a line.'], code: 'runActive' } })
      : route.fulfill({ status: 202, json: { stopping: true } });
  });
  // A page that stays open (the home page opens the race page of the only event, which would close the menu)
  await page.goto('/CFM26/100m/results');
  await expect(page.getByRole('button', { name: 'Language: English' })).toBeVisible();
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message());
    return dialog.accept();
  });
  await page.getByRole('button', { name: /Timing/ }).click();
  await page.getByRole('menuitem', { name: 'Quit the app' }).click();
  await expect(page.getByRole('alertdialog', { name: 'App stopped' })).toBeVisible();
  expect(dialogs).toEqual([
    'Quit the app? It stops on this computer: the timing, the sync and all its pages stop.',
    'A participant is ready or running on a line: their run will be lost. Quit anyway?',
  ]);
  expect(bodies).toEqual(['{}', '{"force":true}']);
});
