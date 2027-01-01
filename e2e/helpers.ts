import fs from 'node:fs';
import path from 'node:path';
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { WORK_DIR } from './env';

/** The sample competition most tests use: CFM26, event 100m, three participants in two categories. */
export const SAMPLE = {
  'CFM26/100m/men.csv': 'bib;name\n7;Hugo Guérin\n21;Jean-Luc Martin\n',
  'CFM26/100m/women.csv': 'bib;name\n12;Léa Martin\n',
};

/** Replaces the whole working directory of the server with these files (paths relative to it). */
export function resetWorkDir(files: Record<string, string> = SAMPLE, dir = WORK_DIR): void {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  writeFiles(files, dir);
}

export function writeFiles(files: Record<string, string>, dir = WORK_DIR): void {
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(dir, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

export function readFile(relative: string, dir = WORK_DIR): string | null {
  try {
    return fs.readFileSync(path.join(dir, relative), 'utf8');
  } catch {
    return null;
  }
}

/**
 * Fires a crossing of the simulated start or finish gate of a line: the first one by default. Without lines in
 * config.yaml, the server has two simulated lines, "Line 1" and "Line 2".
 */
export async function cross(request: APIRequestContext, gate: 'start' | 'finish', baseURL?: string, line?: string): Promise<void> {
  const response = await request.post(`${baseURL ?? ''}/api/simulate/crossing`, { data: { gate, line } });
  expect(response.ok()).toBe(true);
}

/**
 * Starts the server over: reads config.yaml of the working directory again (none: the simulated lines), no run in
 * progress and no last result, so a test does not see what the previous one did. Call it after resetWorkDir.
 */
export async function resetServer(request: APIRequestContext): Promise<void> {
  expect((await request.post('/api/simulate/reset')).ok()).toBe(true);
}

/** The participant search field of the race page. */
export const participantInput = (page: Page) => page.getByPlaceholder('Bib number or name');

/** Picks a participant on the race page by typing in the search field. */
export async function pickParticipant(page: Page, search: string, label: string): Promise<void> {
  const input = participantInput(page);
  await input.fill(search);
  await page.getByRole('option', { name: label }).click();
  await expect(input).toHaveValue(label.replace(/^(\d+) /, '$1 · '));
}

/** Gets the selected participant ready, and waits until the server is waiting for the start crossing. */
export async function getReady(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Ready to start' }).click();
  await expect(page.getByText('Waiting for the start…')).toBeVisible();
}

/** Starts a run of the selected participant with the simulated start gate, and waits for its clock. */
export async function startRun(page: Page, request: APIRequestContext): Promise<void> {
  await getReady(page);
  await cross(request, 'start');
  await expect(page.getByRole('timer')).toBeVisible();
}

/** Chooses a line on the race page, which asks for one each time it is opened. */
export async function chooseLine(page: Page, line = 'Line 1'): Promise<void> {
  await page.getByTestId('line-choice').getByRole('button', { name: new RegExp(`^${line}`) }).click();
}

/** Drops a file of the computer on an element, as the browser does. */
export async function dropFile(page: Page, target: Locator, name: string, content: string, type: string): Promise<void> {
  const dataTransfer = await page.evaluateHandle(
    ({ name, content, type }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([content], name, { type }));
      return transfer;
    },
    { name, content, type },
  );
  await target.dispatchEvent('dragover', { dataTransfer });
  await target.dispatchEvent('drop', { dataTransfer });
}

/** Waits until what was changed on a settings page is saved, as the dots of its tabs tell: each change is, a moment later. */
export async function saved(page: Page): Promise<void> {
  await expect(page.locator('[role="tab"][data-state="saved"]')).not.toHaveCount(0);
  await expect(page.locator('[role="tab"]:is([data-state="unsaved"], [data-state="wrong"])')).toHaveCount(0);
}

/** Waits until what was changed on a settings page is known to be wrong: the dot of its tab is red. */
export async function notSaved(page: Page): Promise<void> {
  await expect(page.locator('[role="tab"][data-state="wrong"]')).toHaveCount(1);
}

/** Once the event settings are saved, goes back to the page of the event with the gear. */
export async function closeSettings(page: Page): Promise<void> {
  await saved(page);
  await page.getByRole('link', { name: 'Event settings' }).click();
  await expect(page).not.toHaveURL(/\/config/);
}
