import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { cross, chooseLine, readFile, resetWorkDir, SAMPLE } from './helpers';

/**
 * Two computers on the network with the same sync key: two more servers started by this test, with their own
 * working directories. Discovery (UDP broadcast every 3 s) takes a few seconds.
 */
const KEY = `e2e-${crypto.randomUUID()}`;
const computers = [
  { name: 'Start line', port: 3980, dir: path.join(os.tmpdir(), 'timing-e2e-sync-a') },
  { name: 'Finish line', port: 3982, dir: path.join(os.tmpdir(), 'timing-e2e-sync-b') },
];
const [a, b] = computers;
const url = (computer: (typeof computers)[number], urlPath: string) => `http://127.0.0.1:${computer.port}${urlPath}`;
const processes: ChildProcess[] = [];

// Its tests share the two servers: in order, in the same worker
test.describe.configure({ mode: 'default', timeout: 60_000 });

test.beforeAll(async ({ request }) => {
  for (const computer of computers) {
    resetWorkDir({ 'config.yaml': `sync:\n  key: ${KEY}\n  name: ${computer.name}\ndevices: []\n` }, computer.dir);
    processes.push(
      spawn(process.execPath, ['backend/dist/server.js', '--work-dir', computer.dir, '--port', String(computer.port)], {
        env: { ...process.env, TIMING_SIMULATE_GATES: '1', HTTPS_PORT: 'off' },
        stdio: 'ignore',
      }),
    );
  }
  // Each one sees the other
  for (const computer of computers) {
    await expect
      .poll(async () => (await (await request.get(url(computer, '/api/sync')).catch(() => null))?.json())?.peers?.length ?? 0, {
        timeout: 20_000,
      })
      .toBe(1);
  }
});

test.afterAll(() => {
  for (const child of processes) child.kill();
  for (const computer of computers) fs.rmSync(computer.dir, { recursive: true, force: true });
});

test('shares the participants, the results and the live activity', async ({ page, request }) => {
  // The participants are added on one computer only
  for (const [file, content] of Object.entries(SAMPLE)) {
    fs.mkdirSync(path.dirname(path.join(a.dir, file)), { recursive: true });
    fs.writeFileSync(path.join(a.dir, file), content);
  }
  await expect.poll(() => readFile('CFM26/100m/men.csv', b.dir), { timeout: 15_000 }).toBe(SAMPLE['CFM26/100m/men.csv']);

  // The finish line computer shows the live page, the start line computer times a run
  const live = page;
  await live.goto(url(b, '/CFM26/100m/live'));
  const race = await page.context().newPage();
  await race.goto(url(a, '/CFM26/100m/race'));
  await chooseLine(race);
  await race.getByPlaceholder('Bib number or name').fill('lea');
  await race.getByRole('option', { name: '12 Léa Martin' }).click();

  const card = live.locator('.lane', { hasText: 'Start line' });
  await expect(card).toContainText('Next up', { timeout: 10_000 });

  await race.getByRole('button', { name: 'Ready to start' }).click();
  await expect(card).toContainText('Ready');
  await cross(request, 'start', url(a, ''));
  await expect(card.getByRole('timer')).toBeVisible();
  await cross(request, 'finish', url(a, ''));

  // The result reaches the other computer's results file and ranking
  await expect.poll(() => readFile('CFM26/100m/CFM26-100m-results.csv', b.dir), { timeout: 15_000 }).toMatch(/\n12;Léa Martin;.+;OK;/);
  await expect(live.locator('.ranking tbody tr')).toHaveCount(1);
  await expect(live.locator('.ranking tbody tr td.name')).toHaveText('Léa Martin');
});

test('resets the results on both computers when the participants change, and shares the backup', async ({ request }) => {
  // Runs from the test before
  await expect.poll(() => readFile('CFM26/100m/CFM26-100m-results.csv', b.dir), { timeout: 15_000 }).toMatch(/\n12;Léa Martin;/);

  const response = await request.put(url(a, '/api/competitions/CFM26/100m/files/women.csv'), {
    headers: { 'Content-Type': 'text/csv' },
    data: 'bib;name\n13;Inès Roux\n',
  });
  expect(response.status()).toBe(200);

  // The other computer gets the backup, with the participants of before, then drops the runs
  await expect.poll(() => readFile('CFM26/100m/women.csv', b.dir), { timeout: 15_000 }).toBe('bib;name\n13;Inès Roux\n');
  await expect.poll(() => readFile('CFM26/100m/CFM26-100m-results.csv', b.dir), { timeout: 15_000 }).toBeNull();
  const backups = fs.readdirSync(path.join(b.dir, 'CFM26/100m/backup'));
  expect(backups).toEqual(fs.readdirSync(path.join(a.dir, 'CFM26/100m/backup')));
  expect(readFile(`CFM26/100m/backup/${backups[0]}/CFM26-100m-women-${backups[0]}.csv`, b.dir)).toBe(SAMPLE['CFM26/100m/women.csv']);
  expect(readFile(`CFM26/100m/backup/${backups[0]}/CFM26-100m-results-${backups[0]}.csv`, b.dir)).toMatch(/\n12;Léa Martin;/);

  // The runs dropped do not come back
  await new Promise((resolve) => setTimeout(resolve, 4000));
  expect(readFile('CFM26/100m/CFM26-100m-results.csv', a.dir)).toBeNull();
  expect(readFile('CFM26/100m/CFM26-100m-results.csv', b.dir)).toBeNull();
});

test('shares the sponsor images, their renaming and their deletion', async ({ page, request }) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="64"><rect width="200" height="64" fill="teal"/></svg>';
  for (const [file, content] of Object.entries(SAMPLE)) {
    fs.mkdirSync(path.dirname(path.join(a.dir, file)), { recursive: true });
    fs.writeFileSync(path.join(a.dir, file), content);
  }
  await expect.poll(() => readFile('CFM26/100m/men.csv', b.dir), { timeout: 15_000 }).toBe(SAMPLE['CFM26/100m/men.csv']);
  // The live page of the other computer shows them as they come
  await page.goto(url(b, '/CFM26/100m/live'));

  expect((await request.put(url(a, '/api/sponsors/all/bank.svg'), { data: svg })).status()).toBe(201);
  expect((await request.put(url(a, '/api/sponsors/event/CFM26/100m/town.svg'), { data: svg })).status()).toBe(201);
  expect((await request.patch(url(a, '/api/sponsors/event/CFM26/100m/town.svg'), { data: { placement: 'right' } })).status()).toBe(200);
  await expect.poll(() => readFile('sponsors/bank.svg', b.dir), { timeout: 15_000 }).toBe(svg);
  await expect(page.getByTestId('sponsors-bottom').getByRole('img', { name: 'bank' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('sponsors-right').getByRole('img', { name: 'town' })).toBeVisible({ timeout: 15_000 });

  expect((await request.patch(url(a, '/api/sponsors/all/bank.svg'), { data: { name: 'big bank' } })).status()).toBe(200);
  await expect.poll(() => readFile('sponsors/big bank.svg', b.dir), { timeout: 15_000 }).toBe(svg);
  await expect.poll(() => readFile('sponsors/bank.svg', b.dir), { timeout: 15_000 }).toBeNull();

  expect((await request.delete(url(a, '/api/sponsors/event/CFM26/100m/town.svg'))).status()).toBe(204);
  await expect.poll(() => readFile('CFM26/100m/sponsors/town.svg', b.dir), { timeout: 15_000 }).toBeNull();
  await expect(page.getByTestId('sponsors-right')).toHaveCount(0, { timeout: 15_000 });
  // Not copied back from the other computer
  await new Promise((resolve) => setTimeout(resolve, 4000));
  expect(readFile('CFM26/100m/sponsors/town.svg', a.dir)).toBeNull();
  await expect(page.getByTestId('sponsors-bottom').getByRole('img', { name: 'big bank' })).toBeVisible();
});

test('shares the general theme and that of a competition, followed by the open pages', async ({ page, request }) => {
  for (const [file, content] of Object.entries(SAMPLE)) {
    fs.mkdirSync(path.dirname(path.join(a.dir, file)), { recursive: true });
    fs.writeFileSync(path.join(a.dir, file), content);
  }
  await expect.poll(() => readFile('CFM26/100m/men.csv', b.dir), { timeout: 15_000 }).toBe(SAMPLE['CFM26/100m/men.csv']);
  await page.goto(url(b, '/CFM26/100m/live'));
  const accent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());

  expect((await request.put(url(a, '/api/theme'), { data: { primary: '#1f7a3d', secondary: '#c9a227', mode: 'light' } })).status()).toBe(200);
  await expect.poll(() => readFile('theme.yaml', b.dir), { timeout: 15_000 }).toContain("primary: '#1f7a3d'");
  await expect.poll(accent, { timeout: 15_000 }).toBe('#1f7a3d');

  expect((await request.put(url(a, '/api/competitions/CFM26/theme'), { data: { primary: '#c62828', secondary: '#f59e0b', mode: 'dark' } })).status()).toBe(200);
  await expect.poll(accent, { timeout: 15_000 }).not.toBe('#1f7a3d');
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.mode), { timeout: 15_000 }).toBe('dark');
});

test('locks and unlocks a competition on both computers', async ({ request }) => {
  for (const [file, content] of Object.entries(SAMPLE)) {
    fs.mkdirSync(path.dirname(path.join(a.dir, file)), { recursive: true });
    fs.writeFileSync(path.join(a.dir, file), content);
  }
  await expect.poll(() => readFile('CFM26/100m/men.csv', b.dir), { timeout: 15_000 }).toBe(SAMPLE['CFM26/100m/men.csv']);
  for (const locked of [true, false]) {
    expect((await request.put(url(a, '/api/competitions/CFM26/lock'), { data: { locked } })).status()).toBe(200);
    await expect.poll(() => readFile('CFM26/competition.yaml', b.dir), { timeout: 15_000 }).toContain(`locked: ${locked}`);
  }
});

test('blocks the start of a finalist until their opponent is ready on the other computer', async ({ request }) => {
  const files = {
    'CFM26/200m/all.csv': 'bib;name\n1;Rider 1\n2;Rider 2\n',
    'CFM26/200m/CFM26-200m-results.csv': 'bib;name;start;finish;status\n1;Rider 1;2026-11-05T10:00:00Z;2026-11-05T10:00:11Z;OK\n2;Rider 2;2026-11-05T10:00:00Z;2026-11-05T10:00:12Z;OK\n',
    'CFM26/Finals/config.yaml': 'format: finals\nfinalsSource: 200m\n',
  };
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(a.dir, file)), { recursive: true });
    fs.writeFileSync(path.join(a.dir, file), content);
  }
  const finalsOn = async (computer: (typeof computers)[number]) => (await (await request.get(url(computer, '/api/competitions/CFM26/Finals/finals'))).json()).finals;
  await expect.poll(async () => (await finalsOn(b))?.finalists.length ?? 0, { timeout: 20_000 }).toBe(2);

  const line = '/api/lines/Line%201';
  const runOn = async (computer: (typeof computers)[number]) =>
    (await (await request.get(url(computer, '/api/lines'))).json()).lines.find((other: { line: string }) => other.line === 'Line 1').run;
  const ready = async (computer: (typeof computers)[number], bib: string) =>
    expect((await request.post(url(computer, `${line}/ready`), { data: { competition: 'CFM26', event: 'Finals', bib } })).ok()).toBe(true);
  await ready(a, '1');
  await cross(request, 'start', url(a, ''));
  expect(await runOn(a)).toMatchObject({ status: 'ready', waitingFor: { bib: '2', name: 'Rider 2' } });

  await ready(b, '2');
  await expect.poll(async () => (await runOn(a)).waitingFor).toBeUndefined();
  await expect.poll(async () => (await runOn(b)).waitingFor).toBeUndefined();
  // One is over before the other starts
  await cross(request, 'start', url(a, ''));
  await cross(request, 'finish', url(a, ''));
  await expect.poll(async () => (await finalsOn(b)).rounds[0].duels[0].sides[0].results.length, { timeout: 15_000 }).toBe(1);
  expect((await runOn(b)).waitingFor).toBeUndefined();
  await cross(request, 'start', url(b, ''));
  expect((await runOn(b)).status).toBe('running');
  await cross(request, 'finish', url(b, ''));
  // Both computers know who won
  for (const computer of computers) await expect.poll(async () => (await finalsOn(computer)).rounds[0].duels[0].sides.every((side: { results: unknown[] }) => side.results.length > 0), { timeout: 15_000 }).toBe(true);
});
