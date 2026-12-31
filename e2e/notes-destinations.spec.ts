import type { Page } from '@playwright/test';
import { addTo, INBOX, NOTES, Outline, remove } from '@swanflowy/core';
import { choose, exchange, expect, part, synced, test, type TestServer } from './fixtures.ts';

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
