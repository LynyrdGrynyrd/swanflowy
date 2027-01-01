import type { Page } from '@playwright/test';
import { addTo, INBOX, NOTES, Outline, remove } from '@swanflowy/core';
import { bullet, choose, exchange, expect, menu, part, synced, test, type TestServer } from './fixtures.ts';

test('an empty destination picker draws a short list and distinguishes a personal Notes list', async ({ app, server }) => {
  const copy = new Outline();
  copy.run(addTo(copy, NOTES, Array.from({ length: 350 }, (_, i) => ({ text: i ? 'List ' + i : 'Notes', children: [] }))).drafts);
  await exchange(copy, app, server);
  await app.reload();
  await expect(bullet(app, 'List 1')).toBeVisible();
  await app.keyboard.press('ControlOrMeta+j');
  const box = app.getByRole('dialog', { name: 'Quick add' });
  await box.locator('.place').click();
  const picker = app.getByRole('listbox');
  await expect(picker.getByRole('option', { name: 'List 1', exact: true })).toBeVisible();
  expect(await picker.getByRole('option').count()).toBeLessThan(150);
  await expect(picker.getByRole('option', { name: 'Notes', exact: true })).toHaveCount(1);
  await expect(picker.getByRole('option', { name: 'Notes in Notes' })).toBeVisible();
  await picker.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(picker.getByRole('option', { name: 'List 125', exact: true })).toBeAttached();
  await app.getByRole('combobox').fill('List 349');
  await picker.getByRole('option', { name: 'List 349', exact: true }).click();
  await expect(box.locator('.place')).toHaveText('Goes to List 349');
});

test('Go to finds the current title of Notes as well as its original name', async ({ app, server }) => {
  const copy = new Outline();
  copy.run(addTo(copy, NOTES, [{ text: 'Tuesday', children: [] }]).drafts);
  copy.run([{ t: 'text', id: NOTES, f: 'text', base: 'Notes', v: 'Fieldbook' }]);
  await exchange(copy, app, server);
  await app.reload();
  await expect(app.locator('.title .text')).toHaveText('Fieldbook');
  await app.keyboard.press('ControlOrMeta+k');
  const box = app.getByRole('combobox');
  await box.fill('Notes');
  await expect(app.getByRole('option', { name: 'Notes', exact: true })).toHaveCount(1);
  await box.fill('Fieldbook');
  await expect(app.getByRole('option', { name: 'Fieldbook', exact: true })).toHaveCount(1);
});

test('a stale mirror picker cannot bring Notes back from Trash', async ({ app, server }) => {
  const copy = new Outline();
  copy.run(addTo(copy, INBOX, [{ text: 'Lamp', children: [] }]).drafts);
  copy.run(addTo(copy, NOTES, [{ text: 'Kitchen', children: [] }]).drafts);
  await exchange(copy, app, server);
  await app.goto(server.url + '/#/inbox');
  await expect(bullet(app, 'Lamp')).toBeVisible();
  await menu(app, 'Lamp', 'Mirror to');
  const notes = app.getByRole('option', { name: 'Notes', exact: true });
  await expect(notes).toBeVisible();
  copy.run(remove(copy, [NOTES]));
  copy.run(addTo(copy, INBOX, [{ text: 'Clock', children: [] }]).drafts);
  await exchange(copy, app, server);
  await expect(bullet(app, 'Clock')).toBeVisible();
  await notes.click();
  await expect(app.locator('.toast')).toContainText('The list changed');
  await synced(app);
  await exchange(copy, app, server);
  expect(copy.isDeleted(NOTES)).toBe(true);
  expect(copy.children(NOTES)).toHaveLength(1);
});

/** Another device has deleted Notes, including a list with the name of the car. */
async function deletedNotes(app: Page, server: TestServer) {
  const other = new Outline();
  other.run(addTo(other, INBOX, [{ text: 'Lamp', children: [] }]).drafts);
  other.run(addTo(other, NOTES, [{ text: 'Wagon', children: [] }]).drafts);
  other.run(remove(other, [NOTES]));
  await exchange(other, app, server);
  await app.reload();
  await expect(app.getByRole('button', { name: 'Restore Notes' })).toBeVisible();
  return async () => {
    await synced(app);
    await exchange(other, app, server);
    expect(other.isDeleted(NOTES)).toBe(true);
    expect([...other.walk(NOTES)].map((n) => [n.text, n.note])).toEqual([['Wagon', '']]);
  };
}

test('keeping a search cannot restore Notes and leaves the chosen name in the box', async ({ app, server }) => {
  const unchanged = await deletedNotes(app, server);
  await app.getByRole('searchbox').fill('Lamp');
  await app.getByRole('button', { name: 'Keep this search' }).click();
  const name = app.getByLabel('Name of this search');
  await name.fill('Lighting');
  await name.press('Enter');
  await expect(app.locator('.toast')).toContainText('Restore Notes');
  await expect(name).toHaveValue('Lighting');
  await unchanged();
});

test('a file import cannot restore Notes', async ({ app, server }) => {
  const unchanged = await deletedNotes(app, server);
  await app.goto(server.url + '/#/settings');
  await part(app, 'Import and restore');
  await app.getByText('From WorkFlowy').click();
  const load = () => app.getByRole('button', { name: 'Import OPML or text' }).click();
  await choose(app, load, { name: 'shopping.txt', mimeType: 'text/plain', buffer: Buffer.from('Tea') });
  await expect(app.locator('.toast')).toContainText('Restore Notes');
  await unchanged();
});

test('a fill-up stays in its form when the matching car is inside deleted Notes', async ({ app, server }) => {
  const unchanged = await deletedNotes(app, server);
  await app.getByRole('button', { name: 'Add a page…' }).click();
  await app.getByRole('button', { name: /^Fill-ups/ }).click();
  const box = app.getByRole('dialog', { name: 'Fill-up' });
  await box.getByLabel('Name of the car').fill('Wagon');
  await box.getByLabel('Odometer').fill('41200');
  await box.getByLabel('Gallons').fill('10');
  await box.getByLabel('Price paid').fill('35');
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(app.locator('.toast')).toContainText('Restore Notes');
  await expect(box.getByLabel('Odometer')).toHaveValue('41200');
  await unchanged();
});

test('LubeLogger cannot connect a list inside deleted Notes', async ({ app, server }) => {
  // Make the browser ask for the mocked vehicle list itself after reloading Notes.
  await app.addInitScript(() => Reflect.deleteProperty(Navigator.prototype, 'serviceWorker'));
  await app.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.unregister());
  const unchanged = await deletedNotes(app, server);
  await app.route('**/api/services', (r) => r.fulfill({ json: {
    lubelogger: { url: 'http://cars.example', hasKey: true, vehicles: [{ id: 7, name: 'Wagon' }] },
  } }));
  await app.goto(server.url + '/#/settings');
  await part(app, 'LubeLogger');
  const car = app.getByLabel('Wagon');
  await car.selectOption('A new list…');
  await expect(app.locator('.toast')).toContainText('Restore Notes');
  await expect(car).toHaveValue('');
  await unchanged();
});
