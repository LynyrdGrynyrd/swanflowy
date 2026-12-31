import type { Page } from '@playwright/test';
import { bullet, expect, synced, test, write } from './fixtures.ts';

async function addPerson(page: Page, name: string) {
  await page.getByRole('button', { name: 'Add a page…' }).click();
  await page.getByLabel('Moments').fill(name);
  await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('.title .text')).toHaveText(name);
}

test('a page of moments shows the bullets with that tag, without changing them or sharing the page', async ({ app, server }) => {
  await write(app, 'Ask @Ana about the trip\nAsk @Ana_Liu about the car\nAsk @Anabel about the train');
  await synced(app);
  const { token } = await (await app.request.post(`${server.url}/api/agents`, { data: { name: 'Reader', access: 'read' }, headers: { 'x-swanflowy': '1' } })).json();
  const search = async () => (await app.request.post(`${server.url}/api/v1/search`, { data: { query: 'Ana' }, headers: { authorization: `Bearer ${token}` } })).json();
  const before = await search();
  expect(before.total).toBe(3);

  await addPerson(app, 'Ana');
  const results = app.locator('.linked .results');
  await expect(results.getByRole('button')).toHaveText(['Ask @Ana about the trip']);
  await results.getByRole('button').click();
  await expect(bullet(app, 'Ask @Ana about the trip').locator('[data-tag="@Ana"]')).toBeVisible();
  await synced(app);
  expect(await search()).toEqual(before);
});

test.extend({ webkitProfile: 'routes' })('a page of moments shows the phone and birthday only for a matching contact', async ({ app }) => {
  const contacts = [
    { name: 'Li Wei', first: 'Li', phones: [{ value: '330 555 0143', type: 'Mobile' }], mails: [], birthday: { month: 4, day: 23 } },
    { name: 'Li Na', first: 'Li', phones: [{ value: '330 555 0142', type: '' }], mails: [] },
  ];
  await app.route('**/api/appointments?*', (r) => r.fulfill({ json: { calendars: [{ id: 'birthdays', name: 'Birthdays', host: 'google.com', read: 1 }], appointments: [] } }));
  await app.route('**/api/contacts', (r) => r.fulfill({ json: { read: 1, contacts } }));
  const loaded = app.waitForResponse('**/api/appointments?*');
  await app.reload();
  await loaded;
  await write(app, 'Meet @Li_Wei\nCall @Li_Na\nThank @Li');
  await addPerson(app, 'Li Wei');
  const wei = app.getByRole('region', { name: 'Li Wei' });
  await expect(wei.getByRole('link', { name: /330 555 0143/ })).toHaveAttribute('href', 'tel:3305550143');
  await expect(wei).toContainText('Birthday April 23');
  await expect(app.locator('.linked .results button')).toHaveText(['Meet @Li_Wei']);
  await addPerson(app, 'Li');
  await expect(app.locator('.linked .results button')).toHaveText(['Thank @Li']);
  await expect(app.locator('a[href^="tel:"]')).toHaveCount(0);
});
