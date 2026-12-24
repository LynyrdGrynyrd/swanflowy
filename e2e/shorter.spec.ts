import { devices } from '@playwright/test';
import { bullet, expect, expectOutline, inMenu, part, synced, test, write } from './fixtures.ts';

test('the menu of a bullet shows what is used most, and the rest after More…', async ({ app, device }) => {
  const phone = await device(devices['Pixel 7']);
  await write(phone, 'Piranesi');
  const actions = phone.getByRole('button', { name: 'More', exact: true });
  await phone.locator('.text', { hasText: 'Piranesi' }).tap();
  await actions.tap();
  const lines = phone.locator('.menu .list span');
  await expect(lines).toHaveText(['Complete', 'To-do', 'Add note', 'Date or reminder…', 'Attach file…', 'Select several', 'Move to…', 'More…', 'Delete']);
  await inMenu(phone, 'More…').tap();
  await expect(inMenu(phone, 'More…')).toHaveCount(0);
  await expect(lines.last()).toHaveText('Delete');
  for (const name of ['Star', 'Duplicate', 'Copy link', 'History…', 'Heading 1']) await expect(inMenu(phone, name)).toBeVisible();
  // Each menu starts short again.
  await phone.keyboard.press('Escape');
  await actions.tap();
  await expect(lines).toHaveCount(9);
  await phone.keyboard.press('Escape');

  // With keys only: the last line but one, and on to what came after it.
  await synced(phone);
  await expectOutline(app, 'Piranesi');
  await bullet(app, 'Piranesi').locator('.bullet').first().click({ button: 'right' });
  for (let i = 0; i < 2; i++) await app.keyboard.press('ArrowUp');
  await expect(app.locator(':focus')).toContainText('Delete');
  await app.keyboard.press('ArrowUp');
  await app.keyboard.press('Enter');
  await expect(app.getByRole('menuitemradio', { name: 'To-do' })).toBeVisible();
  await app.getByRole('menuitemradio', { name: 'To-do' }).press('Enter');
  await expect(bullet(app, 'Piranesi').getByRole('checkbox')).toBeVisible();
});

test('settings: one line for each part, which says how it stands', async ({ app, server }) => {
  await app.goto(`${server.url}/#/settings`);
  await expect(app.locator('.part[open], .settings input')).toHaveCount(0);
  await expect(app.locator('.part', { hasText: 'Backups' }).locator('small')).toHaveText('On one disk');
  const look = app.locator('.part', { hasText: 'Appearance' });
  await part(app, 'Appearance');
  await app.getByRole('radio', { name: 'Dark' }).click();
  await expect(look.locator('small')).toHaveText('Dark');
  await part(app, 'Appearance');
  await expect(app.getByRole('radio')).toHaveCount(0);
  await app.route('**/api/backups', (r) => r.fulfill({ json: { made: null, second: null, problem: 'The nightly backup failed: disk full' } }));
  await app.reload();
  await expect(app.locator('.part', { hasText: 'Backups' }).locator('small')).toHaveText('Need attention');
  await part(app, 'Backups');
  await expect(app.getByRole('alert')).toContainText('disk full');
});

test('words that are spread over a list and what is in it', async ({ app }) => {
  await write(app, `
    Trip to Norway
      Book the cabin
      Packing
    Garden
  `);
  await app.locator('.search input').fill('norway cabin');
  await expectOutline(app, `
    Trip to Norway
      Book the cabin
  `);
});

test('after days without the server, the app says so', async ({ app }) => {
  await write(app, 'Milk');
  await synced(app);
  const notice = app.locator('.banner');
  const since = (days: number) => app.evaluate((ago) => localStorage.setItem('swanflowy.synced', String(Date.now() - ago)), days * 86_400_000);
  await app.route('**/api/**', (r) => r.abort());
  await since(1);
  await app.reload();
  await expect(app.locator('.sync')).toHaveClass(/offline/);
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /\(/);
  await expect(notice).toHaveCount(0);
  await since(3);
  await app.reload();
  await bullet(app, 'Milk').locator('.text').click();
  await app.keyboard.press('End');
  await app.keyboard.type(' and eggs');
  await expect(notice).toContainText(/Not synced since \w{3}, \w{3} \d+\. 1 edit is only on this device\. Is your server on/);
  await app.getByRole('button', { name: 'Hide until tomorrow' }).click();
  await expect(notice).toHaveCount(0);
  await app.reload();
  await expect(notice).toBeVisible();
  await app.unroute('**/api/**');
  await app.getByRole('button', { name: 'Try again' }).click();
  await synced(app);
  await expect(notice).toHaveCount(0);
});
