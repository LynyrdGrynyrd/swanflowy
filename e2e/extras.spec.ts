import { bullet, caretIn, expect, expectOutline, focusedText, menu, outlineOf, part, PASSWORD, PNG, test, write } from './fixtures.ts';

test('boards: columns, cards, dragging', async ({ app }) => {
  await write(app, `
    Project
      To do
        Write text
        Draw
      Doing
        Research
      Done
  `);
  await menu(app, 'Project', 'Show as board');
  const column = (name: string) => app.locator('.column').filter({ has: app.locator('.column-title .text', { hasText: name }) });
  const cards = (name: string) => column(name).locator('.card .text').allTextContents();
  await expect(app.locator('.column')).toHaveCount(3);
  expect(await cards('To do')).toEqual(['Write text', 'Draw']);
  await column('Doing').getByRole('button', { name: 'Card' }).click();
  await app.keyboard.type('Call');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Mail');
  expect(await cards('Doing')).toEqual(['Research', 'Call', 'Mail']);

  const from = (await column('To do').locator('.card').first().locator('.bullet').boundingBox())!;
  const to = (await column('Doing').locator('.card').nth(1).boundingBox())!;
  await app.mouse.move(from.x + 9, from.y + 12);
  await app.mouse.down();
  await app.mouse.move(from.x + 40, from.y + 30, { steps: 3 });
  await app.mouse.move(to.x + 60, to.y + 4, { steps: 8 });
  await expect(app.locator('.drop-line')).toBeVisible();
  await app.mouse.up();
  await expect.poll(() => cards('Doing')).toEqual(['Research', 'Write text', 'Call', 'Mail']);
  expect(await cards('To do')).toEqual(['Draw']);

  await menu(app, 'Project', 'Show as list');
  await expectOutline(app, `
    Project
      To do
        Draw
      Doing
        Research
        Write text
        Call
        Mail
      Done
  `);
});

test('dates: type, pick, find', async ({ app }) => {
  await write(app, 'Dentist');
  await app.keyboard.type(' @tomorrow 9:30');
  await app.keyboard.press('Enter');
  await expect.poll(async () => (await outlineOf(app))[0]).toMatch(/^Dentist @\d{4}-\d\d-\d\d 09:30\s*$/);
  await app.keyboard.press('Escape');
  await app.keyboard.press('Escape');
  const date = bullet(app, 'Dentist').locator('.date');
  expect(await date.getAttribute('data-label')).toMatch(/^Tomorrow/);
  await date.click();
  await app.getByLabel('Type a date').fill('3 jan 2030');
  await app.keyboard.press('Enter');
  await expect.poll(async () => (await outlineOf(app))[0]?.trim()).toBe('Dentist @2030-01-03');
  await app.locator('aside').getByText('Upcoming').click();
  await expect(app.locator('.page')).toContainText('Dentist');
  await app.locator('.what', { hasText: 'Dentist' }).click();
  await app.getByRole('button', { name: 'Show in Home' }).click();
  await expect.poll(() => focusedText(app)).toMatch(/^Dentist\| @2030-01-03\s*$/);
  await app.getByLabel('Search', { exact: true }).fill('after:2029-12-31');
  await expect.poll(async () => (await outlineOf(app)).length).toBe(1);
  await app.getByLabel('Search', { exact: true }).fill('before:2029-12-31');
  await expect(app.locator('.empty')).toBeVisible();
});

test('attach a picture and a file; another device sees them', async ({ app, device }) => {
  await write(app, 'Photos');
  const attach = async (name: string, mimeType: string, buffer: Buffer) => {
    const row = bullet(app, 'Photos');
    await row.hover();
    await row.locator('.more').click();
    const [chooser] = await Promise.all([app.waitForEvent('filechooser'), app.getByRole('menuitem', { name: 'Attach' }).click()]);
    await chooser.setFiles([{ name, mimeType, buffer }]);
  };
  await attach('red.png', 'image/png', PNG);
  await expect(app.locator('.picture img')).toBeVisible();
  await attach('notes.txt', 'text/plain', Buffer.from('hello'));
  await expect(app.locator('.attachment')).toContainText('notes.txt');

  const other = await device();
  await expect(other.locator('.picture img')).toBeVisible();
  expect(await other.locator('.picture img').evaluate((i: HTMLImageElement) => i.decode().then(() => i.naturalWidth))).toBe(10);
  const [saved] = await Promise.all([other.waitForEvent('download'), other.locator('.attachment button').first().click()]);
  expect(saved.suggestedFilename()).toBe('notes.txt');
  await other.locator('.picture').hover();
  await other.getByRole('button', { name: 'Remove red.png' }).click();
  await expect(app.locator('.picture')).toHaveCount(0);
});

test('export and import', async ({ app }) => {
  await write(app, `
    Trip
      Pack <boots> & "socks"
      Book train #travel
  `);
  await caretIn(app, 'Book');
  await app.keyboard.press('Shift+Enter');
  await app.keyboard.type('window seat');
  await app.locator('aside').getByText('Settings').click();
  await part(app, 'Copy and export');
  const [saved] = await Promise.all([app.waitForEvent('download'), app.getByRole('button', { name: 'Export OPML' }).first().click()]);
  const path = await saved.path();
  await part(app, 'Bring things over');
  await app.getByText('From WorkFlowy').click();
  const [chooser] = await Promise.all([app.waitForEvent('filechooser'), app.getByRole('button', { name: 'Import OPML' }).first().click()]);
  await chooser.setFiles({ name: 'w.opml', mimeType: 'text/xml', buffer: (await import('node:fs')).readFileSync(path) });
  await expect(app.locator('.toast')).toBeVisible();
  await app.locator('aside').getByText('Home').click();
  await expect.poll(async () => (await outlineOf(app)).filter((l) => /Trip|Pack|Book/.test(l)).map((l) => l.trim())).toEqual([
    'Trip', 'Pack <boots> & "socks"', 'Book train #travel | window seat', 'Trip', 'Pack <boots> & "socks"', 'Book train #travel | window seat',
  ]);
});

test('light or dark with one tap, and back to what the device has', async ({ app }) => {
  if (await app.locator('aside[inert]').count()) await app.getByRole('button', { name: 'Menu' }).click();
  await app.getByRole('button', { name: 'Dark mode' }).click();
  await expect(app.locator('html')).toHaveAttribute('data-theme', 'dark');
  await app.getByRole('button', { name: 'Light mode' }).click();
  await expect(app.locator('html')).not.toHaveAttribute('data-theme', 'dark');
  await app.emulateMedia({ colorScheme: 'dark' });
  await expect(app.getByRole('button', { name: 'Light mode' })).toBeVisible();
});

test('settings: theme and password', async ({ app }) => {
  await app.locator('aside').getByText('Settings').click();
  await expect(app.locator('.versions')).toHaveText(/^Swanflowy (\d+\.\d+\.\d+), on a server with \1$/);
  await part(app, 'Appearance');
  await app.getByRole('radio', { name: 'Dark' }).click();
  await expect(app.locator('html')).toHaveAttribute('data-theme', 'dark');
  await app.reload();
  await expect(app.locator('html')).toHaveAttribute('data-theme', 'dark');
  await part(app, 'Signing in');
  await app.getByRole('button', { name: 'Change password' }).click();
  await app.getByLabel('Current password').fill(PASSWORD);
  await app.getByLabel('New password').fill('something else entirely');
  await expect(app.getByLabel('Disconnect all agents too')).toBeChecked();
  await app.getByRole('button', { name: 'Change password' }).click();
  await expect(app.locator('.toast')).toHaveText(/Other devices and agents have to connect again/);
});

test('Enter after a complete tag starts a new bullet; Enter in an unfinished one completes it', async ({ app }) => {
  await write(app, `
    a #home
    b #homework
    c
  `);
  await caretIn(app, 'c');
  await app.keyboard.type(' #home');
  await expect(app.getByRole('option')).toHaveText(/#homework/);
  await app.keyboard.press('Enter');
  await app.keyboard.type('d #homew');
  await app.keyboard.press('Enter');
  await app.keyboard.type('x');
  await expectOutline(app, `
    a #home
    b #homework
    c #home
    d #homework x
  `);
});

test('changing the date of a bullet does not add a second one', async ({ app }) => {
  await write(app, 'Pay rent @2030-01-03 to Jo');
  await menu(app, 'Pay rent', 'Date or reminder');
  await app.getByLabel('Type a date').fill('5 feb 2030 8:00');
  await app.keyboard.press('Enter');
  await expect.poll(() => outlineOf(app)).toEqual(['Pay rent @2030-02-05 08:00 to Jo']);
});
