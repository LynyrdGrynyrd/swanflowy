import { devices, type Page } from '@playwright/test';
import { addTo, fromText, hiddenFrom, isWithin, JOURNAL, NOTES, Outline, remove, setDone } from '@swanflowy/core';
import { day, exchange, expect, expectOutline, synced, test } from './fixtures.ts';

const go = (page: Page, id: string) => page.evaluate((id) => { location.hash = '#/' + id; }, id);

test('day links cross a year without creating empty days or restoring a deleted day', async ({ app, server }) => {
  const other = new Outline();
  other.run(addTo(other, '2024-12-31', fromText('Last walk')).drafts);
  other.run(remove(other, ['2024-12-31']));
  await exchange(other, app, server);
  await app.goto(server.url + '/#/2025-01-01');
  await app.reload();
  const before = app.getByRole('link', { name: 'Day before' });
  const after = app.getByRole('link', { name: 'Day after' });
  await expect(before).toHaveAttribute('href', '#/2024-12-31');
  await after.click();
  await expect(app.locator('.title .text')).toHaveText('Thursday, January 2, 2025');
  await before.click();
  await expect(app.locator('.title .text')).toHaveText('Wednesday, January 1, 2025');
  // A second click in the same place would be treated as a double click.
  await before.press('Enter');
  await expect(app).toHaveURL(/2024-12-31$/);
  await expect(app.locator('.title .text')).toHaveText('Tuesday, December 31, 2024');
  await expect(app.locator('.written')).toHaveText('Last walk');
  await synced(app);
  await exchange(other, app, server);
  expect(other.isDeleted('2024-12-31')).toBe(true);
  expect(other.get('2025-01-01')).toBeUndefined();
  expect(other.get('2025-01-02')).toBeUndefined();
});

test('a trashed day is read-only until restored, even offline', async ({ app, server }) => {
  const other = new Outline();
  other.run(addTo(other, day(), fromText('First walk')).drafts);
  other.run(remove(other, [day()]));
  await exchange(other, app, server);
  await go(app, 'trash');
  await expect(app.getByRole('button', { name: /^Restore:/ })).toBeVisible();
  await go(app, day(-1));
  await app.getByRole('link', { name: 'Day after' }).click();
  await expect(app.locator('.written')).toHaveText('First walk');
  const restore = app.getByRole('button', { name: 'Restore day' });
  await expect(app.locator('.outline [contenteditable=plaintext-only]')).toHaveCount(0);
  await expect(app.getByRole('button', { name: 'Add bullet' })).toHaveCount(0);
  await expect(restore).toBeVisible();
  await app.getByRole('link', { name: 'Day before' }).click();
  await expect(app).toHaveURL(new RegExp(day(-1) + '$'));
  await app.getByRole('link', { name: 'Day after' }).press('Enter');
  await synced(app);
  await exchange(other, app, server);
  expect(other.isDeleted(day())).toBe(true);

  await app.context().setOffline(true);
  await restore.click();
  const add = app.getByRole('button', { name: 'Add bullet' });
  await expect(add).toBeVisible();
  await app.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(restore).toBeVisible();
  await restore.press('Enter');
  await add.click();
  await app.keyboard.type('[] Second walk');
  await go(app, 'today');
  await expect(app.getByRole('checkbox', { name: 'Complete Second walk' })).toBeVisible();
  await app.context().setOffline(false);
  await synced(app);
  await exchange(other, app, server);
  expect(other.isDeleted(day())).toBe(false);
  expect(other.children(day()).map((id) => other.get(id)?.text)).toEqual(['First walk', 'Second walk']);
});

test('an empty date leaves a deleted Journal in the trash', async ({ app, server }) => {
  const other = new Outline();
  other.run(addTo(other, day(-1), fromText('Yesterday')).drafts);
  other.run(remove(other, [JOURNAL]));
  await exchange(other, app, server);
  await go(app, 'trash');
  await expect(app.getByRole('button', { name: 'Restore: Journal' })).toBeVisible();
  await go(app, day());
  const restore = app.getByRole('button', { name: 'Restore Journal' });
  await expect(restore).toBeVisible();
  await synced(app);
  await exchange(other, app, server);
  expect(other.isDeleted(JOURNAL)).toBe(true);
  expect(other.get(day())).toBeUndefined();
  await restore.click();
  await expect(app.getByRole('button', { name: 'Start writing' })).toBeVisible();
  await app.getByRole('link', { name: 'Day before' }).click();
  await expectOutline(app, 'Yesterday');
});

test('a day shows its dates and only its recorded completions, including the last repeat', async ({ app, server }) => {
  const o = new Outline();
  const then = new Date(day(-2) + 'T12:00:00');
  const added = addTo(o, NOTES, fromText(`- [ ] Call @${day(-2)} 14:00\n- [ ] Wash @${day(-2)} every day\n- [ ] Pack\n- [ ] Late`));
  o.run(added.drafts);
  o.run(setDone(o, added.ids.slice(1, 3), true, then));
  o.run(setDone(o, added.ids.slice(3), true));
  await exchange(o, app, server);
  await app.goto(server.url + '/#/' + day(-2));
  await app.reload();
  const list = app.getByRole('region', { name: 'On this day' });
  await expect(list.getByRole('checkbox', { name: 'Complete Call' })).toBeVisible();
  await expect(list).toContainText('2:00 PM');
  const done = list.locator('details');
  await expect(done.locator('summary')).toHaveText('Done (2)');
  await expect(done).not.toHaveAttribute('open');
  await done.locator('summary').click();
  await expect(done).toContainText('Wash');
  await expect(done).toContainText('Pack');
  await expect(done).not.toContainText('Late');
  await list.getByRole('checkbox', { name: 'Complete Call' }).click();
  await synced(app);
  await exchange(o, app, server);
  expect(o.get(added.ids[0]!)!.done).not.toBeNull();
  await expect(list.getByRole('checkbox')).toHaveCount(0);
  await app.getByRole('link', { name: 'Day before' }).click();
  await expect(app).toHaveURL(new RegExp(day(-3) + '$'));
  await expect(list).toHaveCount(0);
});

test('an undated to-do in today’s journal counts once, and is never overdue', async ({ app, server }) => {
  await go(app, day());
  await app.getByRole('button', { name: 'Start writing' }).click();
  await app.keyboard.type('[] Fix the gate');
  await expect(app.locator('.rows').getByRole('checkbox')).toBeVisible();
  await synced(app);
  await go(app, 'today');
  const check = app.getByRole('checkbox', { name: 'Complete Fix the gate' });
  await expect(check).toBeVisible();
  await expect(app.locator('.written')).toHaveCount(0);
  await expect(app.locator('aside a[href="#/today"] small')).toHaveText('1');
  await go(app, 'upcoming');
  await expect(app.locator('section', { hasText: 'Today' }).getByRole('checkbox')).toHaveCount(1);
  await expect(app.getByText(/Without a date/)).toHaveCount(0);
  const o = new Outline();
  await exchange(o, app, server);
  expect(o.get(o.children(day())[0]!)!.text).toBe('Fix the gate');
  await app.clock.setFixedTime(new Date(day(1) + 'T10:00:00'));
  await app.reload();
  await expect(app.locator('details').getByRole('checkbox')).toHaveCount(1);
  await expect(app.getByRole('heading', { name: 'Overdue' })).toHaveCount(0);
});

test('a phone can write about an appointment in the journal without losing a draft', async ({ device, server }) => {
  const phone = await device({ ...devices['Pixel 7'], viewport: { width: 320, height: 568 } });
  await phone.addInitScript(() => Reflect.deleteProperty(Navigator.prototype, 'serviceWorker'));
  await phone.evaluate(async () => (await navigator.serviceWorker.ready).unregister());
  const tomorrow = day(1);
  await phone.route('**/api/appointments?*', (r) => r.fulfill({ json: { calendars: [], appointments: [
    { calendar: 'work', title: 'Dentist', start: tomorrow + ' 10:15', end: tomorrow + ' 10:45', place: 'https://example.com' },
    { calendar: 'work', title: 'Holiday', start: tomorrow, end: day(2) },
  ] } }));
  await phone.reload();
  await go(phone, tomorrow);
  await expect(phone.locator('.title .text')).toBeVisible();
  await phone.keyboard.press('ControlOrMeta+j');
  const box = phone.getByRole('dialog', { name: 'Quick add' });
  const field = box.getByRole('textbox');
  await field.fill('Keep this');
  await phone.keyboard.press('Escape');
  await go(phone, 'upcoming');
  const event = phone.getByRole('button', { name: /Dentist/ });
  await expect(event).toBeVisible();
  await expect(phone.getByRole('link', { name: 'Open the page of Dentist' })).toHaveAttribute('href', 'https://example.com');
  await event.tap();
  await expect(field).toHaveValue('10:15 AM Dentist');
  await expect(box).toContainText('Tomorrow');
  await field.fill('10:15 AM Dentist went well');
  await expect(box).toContainText('Draft saved on this device.');
  await box.getByRole('button', { name: 'Add', exact: true }).tap();
  await expect(box).toHaveCount(0);
  await synced(phone);
  const other = new Outline();
  await exchange(other, phone, server);
  expect(other.get(tomorrow)?.parent).toBe(JOURNAL);
  const entry = other.children(tomorrow)[0]!;
  expect(other.get(entry)?.text).toBe('10:15 AM Dentist went well');
  expect(isWithin(other, entry, hiddenFrom({ journal: false }))).toBe(true);
  await phone.getByRole('button', { name: /Holiday/ }).tap();
  await expect(field).toHaveValue('Holiday');
  await phone.keyboard.press('Escape');
  await go(phone, tomorrow);
  await expectOutline(phone, '10:15 AM Dentist went well');
  await phone.keyboard.press('ControlOrMeta+j');
  await expect(field).toHaveValue('Keep this');
});

test('opening a date on the journal calendar leaves its deleted entry in Trash', async ({ app, server }) => {
  const other = new Outline();
  other.run(addTo(other, day(-1), fromText('At the station')).drafts);
  other.run(addTo(other, day(), fromText('Morning train')).drafts);
  other.run(remove(other, [day()]));
  await exchange(other, app, server);
  await go(app, 'journal');
  await app.locator(`[data-day="${day()}"]`).click();
  await expect(app.locator('.title .text')).toBeVisible();
  await expect(app.getByRole('button', { name: 'Restore day' })).toBeVisible();
  await synced(app);
  await exchange(other, app, server);
  expect(other.isDeleted(day())).toBe(true);
});
