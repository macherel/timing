import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile, resetServer, resetWorkDir, writeFiles, SAMPLE } from './helpers';

const logo = (colour: string, width = 200) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="64"><rect width="${width}" height="64" fill="${colour}"/></svg>`;

test.beforeEach(async ({ request }) => {
  resetWorkDir();
  await resetServer(request);
});

test('shows the sponsors of the working directory, the competition and the event at their places, on the live and results pages', async ({ page }) => {
  writeFiles({
    ...SAMPLE,
    'sponsors/bank.svg': logo('red'),
    'sponsors/shop.svg': logo('orange'),
    'sponsors/sponsors.yaml': 'images:\n  shop.svg: top-left\n',
    'CFM26/sponsors/club.svg': logo('green'),
    'CFM26/sponsors/sponsors.yaml': 'images:\n  club.svg: left\n',
    'CFM26/100m/sponsors/town.svg': logo('blue'),
    'CFM26/100m/sponsors/radio.svg': logo('purple'),
    'CFM26/100m/sponsors/sponsors.yaml': 'images:\n  town.svg: right\n  radio.svg: top-right\n',
  });
  await page.goto('/CFM26/100m/live');
  const names = (testId: string) =>
    page.getByTestId(testId).getByRole('img').evaluateAll((images) => images.map((image) => image.getAttribute('alt')));
  await expect(page.getByTestId('sponsors-bottom').getByRole('img')).toHaveCount(1);
  expect(await names('sponsors-bottom')).toEqual(['bank']);
  expect(await names('sponsors-top-left')).toEqual(['shop']);
  expect(await names('sponsors-top-right')).toEqual(['radio']);
  expect(await names('sponsors-left')).toEqual(['club']);
  expect(await names('sponsors-right')).toEqual(['town']);
  // They fit: no scrolling
  await expect(page.getByTestId('sponsors-bottom')).not.toHaveClass(/scrolling/);
  // The sponsors folder is not a competition, nor an event
  await page.goto('/');
  await expect(page.getByText('sponsors', { exact: true })).toHaveCount(0);

  await page.goto('/CFM26/100m/results');
  await expect(page.getByTestId('sponsors-bottom').getByRole('img')).toHaveCount(1);
  // Not on the race page
  await page.goto('/CFM26/100m/race');
  await expect(page.locator('.page')).toBeVisible();
  await expect(page.locator('.sponsor-strip')).toHaveCount(0);
});

test('scrolls the sponsors continuously when they do not fit, in a row or a column', async ({ page }) => {
  const many = Object.fromEntries(Array.from({ length: 10 }, (_, n) => [`sponsors/logo-${n}.svg`, logo('purple')]));
  const side = Object.fromEntries(Array.from({ length: 10 }, (_, n) => [`CFM26/sponsors/side-${n}.svg`, logo('teal', 120)]));
  writeFiles({ ...SAMPLE, ...many, ...side, 'CFM26/sponsors/sponsors.yaml': `images:\n${Object.keys(side).map((file) => `  ${file.split('/').pop()}: left`).join('\n')}\n` });
  await page.goto('/CFM26/100m/live');
  const band = page.getByTestId('sponsors-bottom');
  await expect(band).toHaveClass(/scrolling/);
  // A second copy of the images follows the first one, hidden from screen readers
  await expect(band.getByRole('img')).toHaveCount(10);
  await expect(band.locator('img')).toHaveCount(20);
  await expect(band.locator('.track')).toHaveCSS('animation-name', /^sponsors-scroll-x/);
  await expect(page.getByTestId('sponsors-left')).toHaveClass(/scrolling/);
  await expect(page.getByTestId('sponsors-left').locator('.track')).toHaveCSS('animation-name', /^sponsors-scroll-y/);
  await expect(band.locator('.track')).toHaveCSS('animation-direction', 'normal');
  // A column from top to bottom
  await expect(page.getByTestId('sponsors-left').locator('.track')).toHaveCSS('animation-direction', 'reverse');

  // The scrolling of a zone: backward, or none (the images that do not fit are cut)
  writeFiles({ 'CFM26/100m/sponsors/sponsors.yaml': 'zones:\n  bottom:\n    direction: backward\n  left:\n    speed: 0\n' });
  await page.reload();
  await expect(band.locator('.track')).toHaveCSS('animation-direction', 'reverse');
  await expect(page.getByTestId('sponsors-left')).toHaveClass(/overflowing/);
  await expect(page.getByTestId('sponsors-left')).not.toHaveClass(/scrolling/);
  await expect(page.getByTestId('sponsors-left').locator('img')).toHaveCount(10);
});

/** Drops a file of the computer on an element, as the browser does. */
async function dropFile(page: Page, target: Locator, name: string, content: string, type: string): Promise<void> {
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

/** Drags an element onto another with the mouse, in small steps, as a person does. */
async function drag(page: Page, source: Locator, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await source.scrollIntoViewIfNeeded();
  const from = (await source.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  const to = (await target.boundingBox())!;
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
}

test('adds, moves, renames, sizes and deletes the images of the competition and the event in their zones, shown at once on the live page', async ({ page }) => {
  const live = await page.context().newPage();
  await live.goto('/CFM26/100m/live');
  // The zones of a folder and the place dragged to on the screen at once: the mouse of the test does not scroll the page
  await page.setViewportSize({ width: 1280, height: 1600 });
  await page.goto('/CFM26/100m/config/sponsors');
  const competition = page.getByTestId('sponsor-editor-competition');
  const eventEditor = page.getByTestId('sponsor-editor-event');
  const zone = (scope: string, placement: string) => page.getByTestId(`sponsor-zone-${scope}-${placement}`);
  await expect(zone('competition', 'bottom')).toContainText('Drop images here');

  // The button adds to the zone chosen: at the bottom at first
  await page.getByTestId('sponsor-add-competition').setInputFiles([
    { name: 'club.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(logo('green')) },
    { name: 'bank.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(logo('red')) },
  ]);
  await expect(zone('competition', 'bottom').getByRole('img')).toHaveCount(2);
  await expect(live.getByTestId('sponsors-bottom').getByRole('img')).toHaveCount(2);
  expect(readFile('CFM26/sponsors/club.svg')).not.toBeNull();

  // Dropped on a zone: added there
  await dropFile(page, zone('event', 'top-right'), 'radio.svg', logo('purple'), 'image/svg+xml');
  await expect(zone('event', 'top-right').getByRole('img', { name: 'radio' })).toBeVisible();
  await expect(live.getByTestId('sponsors-top-right').getByRole('img', { name: 'radio' })).toBeVisible();
  // Not an image: refused
  await dropFile(page, zone('event', 'bottom'), 'fake.png', 'not a png', 'image/png');
  await expect(eventEditor.getByRole('alert')).toContainText('fake.png is not a png image.');

  // Dragged to another zone
  await drag(page, zone('competition', 'bottom').getByRole('button', { name: 'bank', exact: true }), zone('competition', 'left'));
  await expect(zone('competition', 'left').getByRole('img', { name: 'bank' })).toBeVisible();
  await expect(live.getByTestId('sponsors-left').getByRole('img', { name: 'bank' })).toBeVisible();
  // Its zone changed in the centre
  await zone('competition', 'bottom').getByRole('button', { name: 'club', exact: true }).click();
  await competition.getByLabel('Zone of club.svg').selectOption('right');
  await expect(zone('competition', 'right').getByRole('img', { name: 'club' })).toBeVisible();
  await expect(live.getByTestId('sponsors-right').getByRole('img', { name: 'club' })).toBeVisible();
  await expect(live.getByTestId('sponsors-bottom')).toHaveCount(0);

  // The size of the images of its zone
  await expect(competition.getByText('Zone: On the right')).toBeVisible();
  await competition.getByLabel('Size of the images of the zone On the right').fill('200');
  await competition.getByLabel('Size of the images of the zone On the right').press('Enter');
  await expect(live.getByTestId('sponsors-right').getByRole('img', { name: 'club' })).toHaveCSS('width', '200px');
  expect(readFile('CFM26/sponsors/sponsors.yaml')).toContain('zones:\n  right:\n    size: 200\n');
  await competition.getByLabel('Size of the images of the zone On the right').fill('1000');
  await competition.getByLabel('Size of the images of the zone On the right').press('Enter');
  await expect(competition.getByRole('alert')).toContainText('The value is a whole number from 40 to 400.');
  // Its scrolling
  await competition.getByLabel('Speed of the scrolling of the zone On the right').fill('0');
  await competition.getByLabel('Speed of the scrolling of the zone On the right').press('Enter');
  await competition.getByLabel('Direction of the scrolling of the zone On the right').selectOption('backward');
  await expect.poll(() => readFile('CFM26/sponsors/sponsors.yaml')).toContain('  right:\n    size: 200\n    speed: 0\n    direction: backward\n');
  // The event shows the images of the competition, greyed and not changed there, and inherits its sizes
  await expect(zone('event', 'right').locator('.inherited').getByRole('img', { name: 'club' })).toBeVisible();
  await expect(zone('event', 'right').getByRole('button')).toHaveCount(0);
  await zone('event', 'right').click();
  await expect(eventEditor.getByLabel('Size of the images of the zone On the right')).toHaveAttribute('placeholder', '200');
  await expect(eventEditor.getByLabel('Direction of the scrolling of the zone On the right').locator('option').first()).toHaveText('Inherited: From top to bottom');

  await zone('competition', 'left').getByRole('button', { name: 'bank', exact: true }).click();
  await competition.getByLabel('Name of bank.svg').fill('a bank');
  await competition.getByLabel('Name of bank.svg').press('Enter');
  await expect(competition.getByLabel('Name of a bank.svg')).toBeVisible();
  await expect(live.getByTestId('sponsors-left').getByRole('img', { name: 'a bank' })).toBeVisible();

  // Deleted with the cross on the image
  page.once('dialog', (dialog) => dialog.accept());
  await competition.getByRole('button', { name: 'Delete a bank.svg' }).click();
  await expect(zone('competition', 'left').getByRole('img')).toHaveCount(0);
  await expect(live.getByTestId('sponsors-left')).toHaveCount(0);
  expect(readFile('CFM26/sponsors/a bank.svg')).toBeNull();

  // The images of every competition, in the configuration
  await page.goto('/config/sponsors');
  await dropFile(page, page.getByTestId('sponsor-zone-all-top-left'), 'shop.svg', logo('blue'), 'image/svg+xml');
  await expect(live.getByTestId('sponsors-top-left').getByRole('img', { name: 'shop' })).toBeVisible();
});
