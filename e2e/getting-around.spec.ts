import { addTo, fromText, Outline, PRIVATE } from '@swanflowy/core';
import { expect, test, write, synced, bullet, caretIn, exchange, expectOutline, menu } from './fixtures.ts';

test('with no recent destinations Go to offers pages without showing private text', async ({ app, server }) => {
  const copy = new Outline();
  copy.run(addTo(copy, PRIVATE, fromText('Birthday surprise')).drafts);
  copy.run(addTo(copy, '2025-10-01', fromText('Diary entry')).drafts);
  await exchange(copy, app, server);
  await app.reload();
  await expect(app.locator('aside').getByRole('link', { name: 'Private' })).toBeVisible();
  await app.keyboard.press('ControlOrMeta+k');
  const options = app.getByRole('option');
  await expect(options.first()).toBeVisible();
  await expect(options.filter({ hasText: /Birthday surprise|Diary entry|Notes/ })).toHaveCount(0);
  await app.getByRole('combobox', { name: 'Go to…' }).fill('birthday');
  await expect(options.first()).toContainText('Birthday surprise');
});

test('Go to keeps the words and updates yesterday when the year changes', async ({ app }) => {
  await app.clock.install({ time: new Date('2025-12-31T23:58:30') });
  await app.reload();
  await expect(app.locator('.outline')).toBeVisible();
  await app.keyboard.press('ControlOrMeta+k');
  await app.getByRole('combobox', { name: 'Go to…' }).fill('yesterday');
  const first = app.getByRole('option').first();
  await expect(first).toContainText('December 30');
  await app.clock.fastForward('01:00');
  await app.clock.fastForward('01:00');
  await expect(first).toContainText('December 31');
  await app.keyboard.press('Enter');
  await expect(app).toHaveURL(/#\/2025-12-31$/);
});

test('a date search still offers to show completed matches next to the journal day', async ({ app }) => {
  await write(app, 'Postcards @2025-12-24');
  await menu(app, 'Postcards', 'Complete');
  await app.locator('.title .more').click();
  await app.getByRole('menuitem', { name: 'Hide completed' }).click();
  await expect(bullet(app, 'Postcards')).toHaveCount(0);
  await app.locator('.search input').fill('2025-12-24');
  await expect(app.locator('.chips').getByRole('link', { name: /Journal/ })).toBeVisible();
  await app.getByRole('button', { name: 'Show them' }).click({ timeout: 5000 });
  await expect(bullet(app, 'Postcards')).toBeVisible();
});

test('Go to remembers the last places on this device, excluding searches and the current page', async ({ app, device }) => {
  await write(app, 'Garden\n  Plants\nHouse\n  Books');
  const open = async (name: string) => {
    await bullet(app, name).locator('.bullet').click();
    await expect(app.locator('.title .text')).toHaveText(name);
    await app.locator('aside').getByRole('link', { name: 'Notes', exact: true }).click();
  };
  await open('Garden');
  await open('House');
  await open('Garden');
  await synced(app);
  await app.reload();
  await expect(bullet(app, 'Garden')).toBeVisible();
  await app.keyboard.press('ControlOrMeta+k');
  const options = app.getByRole('option');
  await expect(options.first()).toContainText('Garden');
  await expect(options.nth(1)).toContainText('House');
  await expect(options.filter({ hasText: 'Garden' })).toHaveCount(1);
  await app.keyboard.press('Enter');
  await expect(app.locator('.title .text')).toHaveText('Garden');
  const recent = await app.evaluate(() => localStorage.getItem('swanflowy.recent'));
  expect(recent).toBeTruthy();
  expect(recent).not.toMatch(/Garden|House/);
  expect(await (await device()).evaluate(() => localStorage.getItem('swanflowy.recent'))).not.toEqual(recent);
});

test('Go to and search offer the journal day while keeping words and dated bullets', async ({ app }) => {
  await write(app, 'Friday book club\nDelivery @2025-12-05\nParcel @2025-12-24\nGym @2025-12-03');
  await app.clock.setFixedTime(new Date('2025-12-04T12:00:00'));
  for (const [words, day, note] of [
    ['yesterday', '2025-12-03', 'Gym'], ['friday', '2025-12-05', 'Delivery'], ['dec 24', '2025-12-24', 'Parcel'],
  ] as const) {
    await app.keyboard.press('ControlOrMeta+k');
    await app.getByRole('combobox', { name: 'Go to…' }).fill(words);
    await expect(app.getByRole('option').first()).toContainText('Journal');
    await app.keyboard.press('Enter');
    await expect(app).toHaveURL(new RegExp('#/' + day + '$'));
    await app.locator('.search input').fill(words);
    await expect(bullet(app, note)).toBeVisible();
    if (words === 'friday') await expect(bullet(app, 'Friday book club')).toBeVisible();
    await app.locator('.chips').getByRole('link', { name: /Journal/ }).click();
    await expect(app).toHaveURL(new RegExp('#/' + day + '$'));
  }
  await app.locator('.search input').fill('"friday"');
  await expectOutline(app, 'Friday book club');
  await expect(app.locator('.chips').getByRole('link', { name: /Journal/ })).toHaveCount(0);
});

test('Undo on a different page explains the edit and offers to show it', async ({ app }) => {
  await write(app, 'Garden\n  Flowers');
  await bullet(app, 'Garden').locator('.bullet').click();
  await caretIn(app, 'Flowers');
  await app.keyboard.press('End');
  await app.keyboard.type(' for bees');
  await expectOutline(app, 'Flowers for bees');
  await app.locator('aside').getByRole('link', { name: 'Today', exact: true }).click();
  await expect(app.locator('h1')).toHaveText('Today');
  await app.keyboard.press('ControlOrMeta+z');
  const message = app.locator('.toast');
  await expect(message).toContainText(/Undid.*text.*Garden/);
  await expect(app.locator('h1')).toHaveText('Today');
  await message.getByRole('button', { name: 'Show' }).click();
  await expectOutline(app, 'Flowers');
  await expect(app.locator('.title .text')).toHaveText('Garden');
  await app.locator('aside').getByRole('link', { name: 'Today', exact: true }).click();
  await app.keyboard.press('ControlOrMeta+Shift+z');
  await expect(message).toContainText('Redid');
  await app.keyboard.press('ControlOrMeta+j');
  await expect(app.getByRole('dialog', { name: 'Quick add' })).toBeVisible();
  await expect(message.getByRole('button', { name: 'Show' })).toBeHidden({ timeout: 1500 });
});

test('recent places are bounded and a search never stores the words', async ({ app }) => {
  for (let i = 1; i <= 10; i++) {
    const day = '2025-10-' + String(i).padStart(2, '0');
    await app.evaluate((id) => { location.hash = '#/' + id; }, day);
    await expect.poll(() => app.evaluate(() => JSON.parse(localStorage.getItem('swanflowy.recent') ?? '[]')[0])).toBe(day);
  }
  await app.locator('.search input').fill('sailboat');
  const places = await app.evaluate(() => JSON.parse(localStorage.getItem('swanflowy.recent')!) as string[]);
  expect(places).toEqual(Array.from({ length: 8 }, (_, i) => '2025-10-' + String(10 - i).padStart(2, '0')));
  await app.keyboard.press('ControlOrMeta+k');
  await expect(app.getByRole('option').first()).toContainText('October 10');
});
