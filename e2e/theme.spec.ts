import { expect, test, type Page } from '@playwright/test';
import { readFile, resetServer, resetWorkDir, SAMPLE } from './helpers';

test.beforeEach(async ({ request }) => {
  resetWorkDir({ ...SAMPLE, 'CFM27/Slalom/all.csv': 'bib;name\n1;Ann\n' });
  await resetServer(request);
});

/** The accent colour of the page, and its mode. */
const accent = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
/** The icon of the app, in the browser tab and in the menu button. */
const icons = (page: Page) =>
  page.evaluate(() => [document.querySelector('link[rel="icon"]')!.getAttribute('href'), document.querySelector('.menu-button img')!.getAttribute('src')]);
const mode = (page: Page) => page.evaluate(() => document.documentElement.dataset.mode ?? 'auto');

test('changes the general theme on the configuration page: every page takes it', async ({ page }) => {
  await page.goto('/config/theme');
  const editor = page.getByTestId('theme-editor');
  await editor.getByTestId('preset-ocean').click();
  await expect(page.getByRole('tab', { name: 'Theme' })).toHaveAttribute('data-state', 'saved');
  await expect.poll(() => accent(page)).toBe('#0b6bcb');
  // The icon in its main colour
  const [tab, menu] = await icons(page);
  expect(decodeURIComponent(tab!)).toContain('fill="#0b6bcb"');
  // On its blue title bar, the blue would not stand out: in the colour of its text
  expect(decodeURIComponent(menu!)).toContain('fill="#ffffff"');
  await page.locator('.menu-button').screenshot({ path: test.info().outputPath('icon.png') });
  await editor.getByTestId('theme-mode-dark').check();
  await expect.poll(() => mode(page)).toBe('dark');
  expect(readFile('theme.yaml')).toContain("primary: '#0b6bcb'");
  // Not a colour: kept in its field, in red, and not saved
  const tabDot = page.getByRole('tab', { name: 'Theme' });
  await editor.getByTestId('theme-primary-text').fill('nope');
  await expect(tabDot).toHaveAttribute('data-state', 'unsaved');
  await editor.getByTestId('theme-primary-text').press('Enter');
  await expect(tabDot).toHaveAttribute('data-state', 'wrong');
  await expect(editor.locator('.refused')).toHaveCount(1);
  await expect(editor.getByTestId('theme-primary-text')).toHaveValue('nope');
  await expect(editor.getByRole('alert')).toHaveText('A colour is written like #7a1fd1.');
  // Too light for text: darker on a light page
  await editor.getByTestId('theme-mode-light').check();
  await editor.getByTestId('theme-primary-text').fill('#ffee00');
  await editor.getByTestId('theme-primary-text').press('Enter');
  await expect(editor.getByTestId('theme-adjusted')).toBeVisible();
  await expect.poll(() => accent(page)).not.toBe('#ffee00');
  await page.screenshot({ path: test.info().outputPath('general.png'), fullPage: true });

  // Red is kept for the risky actions: a red main colour leaves the buttons to the second colour
  await editor.getByTestId('theme-primary-text').fill('#c62828');
  await editor.getByTestId('theme-primary-text').press('Enter');
  await expect(editor.getByTestId('theme-red')).toBeVisible();
  await expect.poll(() => accent(page)).not.toBe('#c62828');
  await expect(page.locator('nav.themed')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('red.png'), fullPage: true });

  await page.goto('/');
  await expect.poll(() => mode(page)).toBe('light');
  await page.goto('/CFM26/100m/live');
  await expect(page.locator('nav.themed')).toBeVisible();

  // Back to the default one: no band under the title bar
  await page.goto('/config/theme');
  await page.getByTestId('theme-reset').click();
  await expect.poll(() => accent(page)).toBe('#7a1fd1');
  await expect(page.locator('nav.themed')).toHaveCount(0);
  expect(await icons(page)).toEqual(['/favicon.svg', '/favicon.svg']);
});

test('gives a competition its own theme on the pages of its events, then the general one again', async ({ page, request }) => {
  await request.put('/api/theme', { data: { primary: '#1f7a3d', secondary: '#c9a227', mode: 'auto' } });
  await page.goto('/CFM26/100m/config/theme');
  const editor = page.getByTestId('theme-editor');
  await expect(editor.getByTestId('theme-source')).toContainText('uses the general theme');
  await expect.poll(() => accent(page)).toBe('#1f7a3d');
  // The colours of the CFM: its red for the title bar, the buttons in charcoal on the light pages (its pink darkened
  // would turn red), in pink on the dark pages
  await editor.getByTestId('preset-cfm').click();
  await expect(editor.getByTestId('theme-source')).toContainText('CFM26 has its own theme.');
  await editor.getByTestId('theme-mode-light').check();
  await expect.poll(() => accent(page)).toBe('#3f3f46');
  await expect(editor.getByTestId('theme-red')).toContainText('charcoal');
  await page.screenshot({ path: test.info().outputPath('cfm-light.png'), fullPage: true });
  await editor.getByTestId('theme-mode-dark').check();
  await expect.poll(() => mode(page)).toBe('dark');
  await expect.poll(() => accent(page)).toBe('#f5aeb0');
  await expect(editor.getByTestId('theme-red')).toContainText('take the second colour');
  await page.screenshot({ path: test.info().outputPath('competition.png'), fullPage: true });

  // Its live page, open elsewhere, follows a change at once
  const live = await page.context().newPage();
  await live.goto('/CFM26/100m/live');
  await expect.poll(() => mode(live)).toBe('dark');
  await live.screenshot({ path: test.info().outputPath('live.png') });
  await editor.getByTestId('theme-mode-light').check();
  await expect.poll(() => mode(live)).toBe('light');

  // The other competition and the home page keep the general theme
  await live.goto('/CFM27/Slalom/live');
  await expect.poll(() => accent(live)).toBe('#1f7a3d');
  await live.goto('/');
  await expect.poll(() => accent(live)).toBe('#1f7a3d');

  await editor.getByTestId('theme-general').click();
  await expect(editor.getByTestId('theme-source')).toContainText('uses the general theme');
  await expect.poll(() => accent(page)).toBe('#1f7a3d');
  expect(readFile('CFM26/theme.yaml')).not.toContain('primary:');
});

test('colours the background, the text and the title bar of the light and the dark pages, the menus of the bar as the page', async ({ page }) => {
  await page.goto('/config/theme');
  const editor = page.getByTestId('theme-editor');
  const background = (selector: string) => page.locator(selector).first().evaluate((element) => getComputedStyle(element).backgroundColor);
  // The title of the preview: that of a competition
  await expect(editor.getByTestId('theme-preview-title')).toHaveText('CFM26 · 100m');

  // A preset: its mode, its title bar and its background, those of the dark pages
  await editor.getByTestId('preset-night').click();
  await expect.poll(() => mode(page)).toBe('dark');
  await expect.poll(() => background('body')).toBe('rgb(15, 23, 42)');
  await expect.poll(() => background('nav')).toBe('rgb(2, 6, 23)');
  await page.screenshot({ path: test.info().outputPath('night-dark.png'), fullPage: true });
  // Those of the light pages
  await editor.getByTestId('theme-mode-light').check();
  await expect.poll(() => background('body')).toBe('rgb(241, 245, 249)');
  await expect.poll(() => background('nav')).toBe('rgb(30, 41, 59)');
  await page.screenshot({ path: test.info().outputPath('night-light.png'), fullPage: true });

  // A background of the light pages typed, that of the dark pages proposed from it
  await editor.getByTestId('theme-background-auto').check();
  await expect(editor.getByTestId('theme-background-light-text')).toHaveCount(0);
  await editor.getByTestId('theme-background-auto').uncheck();
  await editor.getByTestId('theme-background-light-text').fill('#fff8e7');
  await editor.getByTestId('theme-background-light-text').press('Enter');
  await expect.poll(() => background('body')).toBe('rgb(255, 248, 231)');
  await editor.getByTestId('theme-background-dark-propose').click();
  await expect(editor.getByTestId('theme-background-dark-text')).not.toHaveValue('#16171d');
  await editor.getByTestId('theme-mode-dark').check();
  // Dark, of the same hue
  await expect.poll(async () => (await background('body')).match(/\d+/g)!.map(Number).every((value) => value < 50)).toBe(true);
  expect(readFile('theme.yaml')).toContain("background:\n  light: '#fff8e7'");
  await page.screenshot({ path: test.info().outputPath('proposed-dark.png'), fullPage: true });

  // A light title bar typed: its text in black
  await editor.getByTestId('theme-titleBar-dark-text').fill('#ffe066');
  await editor.getByTestId('theme-titleBar-dark-text').press('Enter');
  await expect.poll(() => background('nav')).toBe('rgb(255, 224, 102)');
  await expect.poll(() => page.locator('nav.nav').evaluate((element) => getComputedStyle(element).color)).toBe('rgb(8, 6, 13)');

  await editor.getByTestId('preset-ocean').click();
  await editor.getByTestId('theme-mode-light').check();
  // Saved, before leaving the page
  await expect.poll(() => readFile('theme.yaml')).toContain('mode: light');
  for (const name of ['live', 'race', 'results']) {
    await page.goto(`/CFM26/100m/${name}`);
    await expect.poll(() => background('nav')).toBe('rgb(10, 61, 110)');
    await page.screenshot({ path: test.info().outputPath(`ocean-${name}.png`), fullPage: true });
  }
  // The menu of the bar keeps the colours of the page
  await page.locator('.menu-button').click();
  await expect.poll(() => background('[role="menu"]')).toBe('rgb(243, 248, 253)');
  await page.screenshot({ path: test.info().outputPath('ocean-menu.png') });
  // The settings of an event show its title in the preview
  await page.goto('/CFM27/Slalom/config/theme');
  await expect(page.getByTestId('theme-preview-title')).toHaveText('CFM27 · Slalom');
});

test('colours the text of the title bar and the highlights: a colour of the theme or one of each mode', async ({ page }) => {
  await page.goto('/config/theme');
  const editor = page.getByTestId('theme-editor');
  await editor.getByTestId('theme-mode-light').check();
  const style = (selector: string, property: 'color' | 'backgroundColor' | 'boxShadow') =>
    page.locator(selector).first().evaluate((element, name) => getComputedStyle(element)[name], property);

  // The text of the title bar, on the bar of the mode: a dark blue, readable
  await editor.getByTestId('theme-titleBarText-auto').uncheck();
  await editor.getByTestId('theme-titleBarText-light-text').fill('#0a3d6e');
  await editor.getByTestId('theme-titleBarText-light-text').press('Enter');
  await expect.poll(() => style('nav.nav', 'color')).toBe('rgb(10, 61, 110)');
  await expect.poll(() => readFile('theme.yaml')).toContain("titleBarText:\n  light: '#0a3d6e'");

  // The highlights: the second colour by default, then the main one, then one chosen
  const highlight = '[data-testid="theme-preview-highlight"]';
  await expect.poll(() => style(highlight, 'boxShadow')).toContain('rgb(232, 89, 12)');
  await editor.getByTestId('theme-highlight-primary').check();
  await expect.poll(() => style(highlight, 'boxShadow')).toContain('rgb(122, 31, 209)');
  await editor.getByTestId('theme-highlight-custom').check();
  await editor.getByTestId('theme-highlight-light-text').fill('#15803d');
  await editor.getByTestId('theme-highlight-light-text').press('Enter');
  await expect.poll(() => style(highlight, 'boxShadow')).toContain('rgb(21, 128, 61)');
  await editor.getByTestId('theme-highlight-dark-propose').click();
  await expect.poll(() => readFile('theme.yaml')).toContain("highlight:\n  light: '#15803d'");
  await page.screenshot({ path: test.info().outputPath('highlight.png'), fullPage: true });

  // Back to a colour of the theme
  await editor.getByTestId('theme-highlight-secondary').check();
  await expect.poll(() => style(highlight, 'boxShadow')).toContain('rgb(232, 89, 12)');
  await expect.poll(() => readFile('theme.yaml')).toContain('highlight: secondary');
});
