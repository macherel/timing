import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { cross, readFile, resetWorkDir, SAMPLE } from './helpers';

/**
 * The app served below a path (--base-path): a computer below /timing, which publishes on a mirror below /public/mirror,
 * and is synced with a computer at the root.
 */
const KEY = `e2e-${crypto.randomUUID()}`;
const dir = (name: string) => path.join(os.tmpdir(), `timing-e2e-base-${name}`);
const app = { port: 3974, basePath: '/timing', dir: dir('app'), args: [] as string[] };
const mirror = { port: 3976, basePath: '/public/mirror', dir: dir('mirror'), args: ['--mirror'] };
const peer = { port: 3978, basePath: '', dir: dir('peer'), args: [] as string[] };
const servers = [app, mirror, peer];
const url = (server: (typeof servers)[number], urlPath: string) => `http://127.0.0.1:${server.port}${server.basePath}${urlPath}`;
const processes: ChildProcess[] = [];

const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="64"><rect width="200" height="64" fill="teal"/></svg>';

test.beforeAll(() => {
  const sync = (name: string) => `sync:\n  key: ${KEY}\n  name: ${name}\ndevices: []\n`;
  resetWorkDir(
    {
      ...SAMPLE,
      'CFM26/competition.yaml': 'published: true\n',
      'sponsors/bank.svg': LOGO,
      'config.yaml': `mirror:\n  url: ${url(mirror, '')}\n  key: ${KEY}\n${sync('Below')}`,
    },
    app.dir,
  );
  resetWorkDir({}, mirror.dir);
  resetWorkDir({ 'config.yaml': sync('Root') }, peer.dir);
  for (const server of servers) {
    const args = ['--work-dir', server.dir, '--port', String(server.port), '--base-path', server.basePath, ...server.args];
    const env = { ...process.env, TIMING_SIMULATE_GATES: '1', HTTPS_PORT: 'off', TIMING_MIRROR_KEY: KEY };
    processes.push(spawn(process.execPath, ['backend/dist/server.js', ...args], { env, stdio: 'ignore' }));
  }
});

test.afterAll(() => {
  for (const child of processes) child.kill();
  for (const server of servers) fs.rmSync(server.dir, { recursive: true, force: true });
});

test('serves the pages, the API and the WebSocket below a path, for the sync and the mirror too', async ({ page, request }) => {
  const state = async () => (await request.get(url(app, '/api/mirror')).catch(() => null))?.json();
  await expect.poll(state, { timeout: 20_000 }).toMatchObject({ connected: true, upToDate: true });
  // What the pages ask for outside of the path
  const outside: string[] = [];
  page.context().on('request', (asked) => {
    const asks = new URL(asked.url());
    const server = servers.find(({ port }) => String(port) === asks.port);
    if (server && !asks.pathname.startsWith(`${server.basePath}/`)) outside.push(asked.url());
  });

  // The choice, a page of an event, then the same after a reload
  await page.goto(url(app, '/'));
  await expect(page).toHaveTitle(/Timing/);
  await page.goto(url(app, '/CFM26/100m/race'));
  await expect(page.getByTestId('line-choice')).toContainText('Line 1');
  await page.reload();
  await expect(page).toHaveURL(url(app, '/CFM26/100m/race'));
  await expect(page.getByTestId('line-choice')).toContainText('Line 1');

  // The live pages (with the sponsors) of the computer and of the mirror
  await page.goto(url(app, '/CFM26/100m/live'));
  const live = await page.context().newPage();
  await live.goto(url(mirror, '/CFM26/100m/live'));
  for (const shown of [page, live]) {
    const logo = shown.getByTestId('sponsors-bottom').getByRole('img', { name: 'bank' }).first();
    await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(200);
  }

  // A run, followed over the WebSocket of the mirror, and given to the computer at the root
  const ready = await request.post(url(app, '/api/lines/Line%201/ready'), { data: { competition: 'CFM26', event: '100m', bib: '7' } });
  expect(ready.ok()).toBe(true);
  await cross(request, 'start', url(app, ''));
  await expect(live.locator('.lane').getByRole('timer')).toBeVisible();
  await cross(request, 'finish', url(app, ''));
  await expect(live.locator('.ranking')).toContainText('Hugo Guérin');
  await expect.poll(() => readFile('CFM26/100m/CFM26-100m-results.csv', peer.dir), { timeout: 20_000 }).toMatch(/\n7;Hugo Guérin;.+;OK;/);
  // And the other way: the computer below the path hears of the files of the other one
  fs.writeFileSync(path.join(peer.dir, 'CFM26/100m/others.csv'), 'bib;name\n30;Zoé Petit\n');
  await expect.poll(() => readFile('CFM26/100m/others.csv', app.dir), { timeout: 20_000 }).toContain('Zoé Petit');
  expect(outside).toEqual([]);
});
