import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { resetWorkDir, saved } from './helpers';

/**
 * A computer that publishes on a public mirror: two more servers started by this test, with their own working
 * directories. The pages are opened on the mirror.
 */
const KEY = 'e2e-key-of-the-public-mirror';
const app = { port: 3984, dir: path.join(os.tmpdir(), 'timing-e2e-publisher') };
const mirror = { port: 3986, dir: path.join(os.tmpdir(), 'timing-e2e-mirror') };
const url = (server: { port: number }, urlPath: string) => `http://127.0.0.1:${server.port}${urlPath}`;
const processes = new Set<ChildProcess>();

function start(server: { port: number; dir: string }, ...args: string[]): ChildProcess {
  const child = spawn(process.execPath, ['backend/dist/server.js', '--work-dir', server.dir, '--port', String(server.port), ...args], {
    env: { ...process.env, TIMING_SIMULATE_GATES: '1', HTTPS_PORT: 'off', TIMING_MIRROR_KEY: KEY },
    stdio: 'ignore',
  });
  processes.add(child);
  return child;
}

const stop = (child: ChildProcess) =>
  new Promise((resolve) => {
    child.once('exit', resolve);
    child.kill();
    processes.delete(child);
  });

// The same two servers in every test: one test at a time
test.describe.configure({ mode: 'default' });

test.afterEach(() => {
  for (const child of processes) child.kill();
  processes.clear();
  for (const { dir } of [app, mirror]) fs.rmSync(dir, { recursive: true, force: true });
});

test('shows a run live on the public mirror, through a restart of the mirror, until the competition is withdrawn', async ({ page, request }) => {
  resetWorkDir({}, mirror.dir);
  resetWorkDir({ 'CFM26/100m/men.csv': 'bib;name\n7;Hugo Guérin\n12;Léa Martin\n', 'CFM26/competition.yaml': 'published: true\n' }, app.dir);
  let mirrorProcess = start(mirror, '--mirror');
  let appProcess = start(app);
  const post = async (urlPath: string, data?: unknown) => expect((await request.post(url(app, urlPath), { data })).ok(), urlPath).toBe(true);
  const state = async () => (await request.get(url(app, '/api/mirror')).catch(() => null))?.json();
  await expect.poll(state, { timeout: 20_000 }).toMatchObject({ enabled: false });
  const time = async (bib: string) => {
    await post('/api/lines/Line%201/ready', { competition: 'CFM26', event: '100m', bib });
    await post('/api/simulate/crossing', { gate: 'start' });
  };

  await page.goto(url(mirror, '/'));
  await expect(page.getByText('No competition is open at the moment.')).toBeVisible();
  // Without the menu, the source code has its link in the title bar
  await expect(page.getByRole('link', { name: 'Source code' })).toHaveAttribute('href', 'https://github.com/macherel/timing');
  // The mirror is added while the app runs
  fs.writeFileSync(path.join(app.dir, 'config.yaml'), `mirror:\n  url: ${url(mirror, '')}\n  key: ${KEY}\ndevices: []\n`);
  await expect.poll(state, { timeout: 20_000 }).toMatchObject({ connected: true, upToDate: true });

  await page.goto(url(mirror, '/'));
  await expect(page).toHaveURL(/\/CFM26\/100m\/live$/);
  await time('7');
  const lane = page.locator('.lane');
  await expect(lane).toContainText('Hugo Guérin');
  await expect(lane.getByRole('timer')).toHaveText(/^\d\.\d$/);
  await post('/api/simulate/crossing', { gate: 'finish' });
  await expect(page.locator('.ranking tbody tr')).toHaveCount(1);
  await expect(page.locator('.ranking')).toContainText('Hugo Guérin');

  // The computer of the competition is cut during a run: the page says so, without a clock that would go on for ever
  const banner = page.getByTestId('mirror-banner');
  await time('12');
  await expect(lane.getByRole('timer')).toBeVisible();
  await expect(banner).toHaveCount(0);
  await stop(appProcess);
  await expect(banner).toHaveText(/^Connection lost, last updated at \d+:\d\d\s[AP]M$/, { timeout: 20_000 });
  await expect(page.getByText('The live view will resume once the connection to the competition is back.')).toBeVisible();
  await expect(lane).toHaveCount(0);
  await expect(page.locator('.ranking')).toContainText('Hugo Guérin');
  // On a phone, the banner and the tabs are within the margins of the title bar
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 800 });
  for (const part of [banner, page.locator('.page-tool')]) {
    const box = (await part.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(11);
    expect(box.x + box.width).toBeLessThanOrEqual(379);
  }
  await page.setViewportSize(size);
  appProcess = start(app);
  await expect(banner).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(state).toMatchObject({ connected: true, upToDate: true });

  // Without the mirror, the timing goes on; the page finds everything once it is back
  await stop(mirrorProcess);
  await expect.poll(state).toMatchObject({ connected: false });
  await time('12');
  await post('/api/simulate/crossing', { gate: 'finish' });
  mirrorProcess = start(mirror, '--mirror');
  await expect(page.locator('.ranking tbody tr')).toHaveCount(2, { timeout: 40_000 });

  expect((await request.put(url(app, '/api/competitions/CFM26/published'), { data: { published: false } })).ok()).toBe(true);
  await expect(page.locator('.ranking tbody tr')).toHaveCount(0);
  await page.goto(url(mirror, '/'));
  await expect(page.getByText('No competition is open at the moment.')).toBeVisible();
});

test('sets the mirror on the configuration page, then publishes and withdraws a competition with its globe', async ({ page, request }) => {
  resetWorkDir({}, mirror.dir);
  resetWorkDir({ 'CFM26/100m/men.csv': 'bib;name\n7;Hugo Guérin\n', 'Other/100m/men.csv': 'bib;name\n1;Ann Other\n' }, app.dir);
  let mirrorProcess = start(mirror, '--mirror');
  start(app);
  for (const server of [app, mirror]) await expect.poll(async () => (await request.get(url(server, '/api/status')).catch(() => null))?.ok(), { timeout: 20_000 }).toBe(true);
  const names = async () => (await (await request.get(url(mirror, '/api/competitions'))).json()).competitions.map(({ name }: { name: string }) => name);

  // Without a mirror, no globe
  await page.goto(url(app, '/'));
  await expect(page.getByRole('button', { name: 'Lock the competition CFM26' })).toBeVisible();
  await expect(page.getByRole('button', { name: /on the internet/ })).toHaveCount(0);

  await page.goto(url(app, '/config/network'));
  await page.getByTestId('mirror-enabled').check();
  await page.getByTestId('mirror-url').fill(url(mirror, ''));
  await page.getByTestId('mirror-key').fill('short');
  // Saved as soon as the field is left
  await page.keyboard.press('Tab');
  await expect(page.getByText(/mirror\.key must be the key of the mirror/)).toBeVisible();
  await page.getByTestId('mirror-key').fill('another key, long enough');
  await page.keyboard.press('Tab');
  await saved(page);
  await expect(page.getByTestId('mirror-status')).toHaveText('The key is not that of the mirror.', { timeout: 20_000 });
  await page.getByTestId('mirror-key').fill(KEY);
  await page.keyboard.press('Tab');
  await saved(page);
  await expect(page.getByTestId('mirror-status')).toHaveText('Connected, the mirror is up to date.', { timeout: 20_000 });
  await expect(page.getByTestId('mirror-published')).toHaveText('No competition is published.');

  await page.getByRole('link', { name: 'list of the competitions' }).click();
  const publish = page.getByRole('button', { name: 'Publish the competition CFM26 on the internet' });
  const withdraw = page.getByRole('button', { name: 'Withdraw the competition CFM26 from the internet' });
  // Only once confirmed
  page.once('dialog', (dialog) => dialog.dismiss());
  await publish.click();
  await expect(publish).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await publish.click();
  await expect(withdraw).toBeVisible();
  await expect.poll(names).toEqual(['CFM26']);

  // Without the mirror, the page says that it is for later
  await stop(mirrorProcess);
  await expect(page.getByTestId('mirror-problem')).toContainText('The mirror does not answer.');
  await withdraw.click();
  await expect(publish).toBeVisible();
  mirrorProcess = start(mirror, '--mirror');
  await expect(page.getByTestId('mirror-problem')).toHaveCount(0, { timeout: 40_000 });
  await expect.poll(names).toEqual([]);
});
