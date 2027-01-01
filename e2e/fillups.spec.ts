import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { devices, type Page } from '@playwright/test';
import { addDays, formatDate } from '@swanflowy/core';
import { expect, outlineOf, part, synced, test } from './fixtures.ts';

const form = (page: Page) => page.getByRole('dialog', { name: 'Fill-up' });
const add = (page: Page, name = 'Add') => form(page).getByRole('button', { name, exact: true }).click();
async function fill(page: Page, odometer: string, gallons: string, price: string) {
  await form(page).getByLabel('Odometer').fill(odometer);
  await form(page).getByLabel('Gallons').fill(gallons);
  await form(page).getByLabel('Price paid').fill(price);
}
const inWords = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

test('at the pump, without a connection: the car of last time, and a question when the odometer went back', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  // Who has no car sees nothing of it, but for the page to add.
  await phone.getByRole('button', { name: 'Quick add' }).tap();
  await expect(phone.getByRole('radio')).toHaveText(['To-do', 'Note', 'Idea']);
  await expect(phone.getByRole('button', { name: 'Fill-up', exact: true })).toHaveCount(0);
  await phone.keyboard.press('Escape');
  await phone.getByRole('button', { name: 'Menu' }).tap();
  await phone.getByRole('button', { name: 'Add a page…' }).tap();
  await phone.getByRole('button', { name: /^Fill-ups/ }).tap();
  await form(phone).getByLabel('Name of the car').fill('Wagon');
  await fill(phone, '40,900.7', '10', '35');
  const before = addDays(new Date(), -9);
  await form(phone).getByLabel('Day').fill(formatDate(before));
  await add(phone);
  await expect(phone.locator('.title .text')).toHaveText('Wagon');
  await phone.evaluate(() => { location.hash = '#/'; });

  await phone.context().setOffline(true);
  await phone.getByRole('button', { name: 'Quick add' }).tap();
  await phone.getByRole('button', { name: 'Fill-up', exact: true }).tap();
  await expect(form(phone).getByLabel('Car')).toHaveValue(/./);
  await expect(form(phone).getByLabel('Odometer')).toBeFocused();
  await fill(phone, '4120', '11,347', '$38.5');
  await add(phone);
  await expect(form(phone).getByRole('alert')).toContainText(/40,900 mi \(.+\)\. Is 4,120 mi right\?/);
  await form(phone).getByLabel('Odometer').fill('41200');
  await expect(form(phone).getByRole('alert')).toHaveCount(0);
  await form(phone).getByLabel('Filled up').uncheck();
  await add(phone);
  await expect(phone.locator('.toast')).toContainText('Added to Wagon');
  await phone.getByRole('button', { name: 'Show' }).tap();
  const [last, first] = [`41,200 mi · 11.347 gal · $38.50 · not full · ${inWords(new Date())}`, `40,900 mi · 10 gal · $35.00 · ${inWords(before)}`];
  await expect.poll(() => outlineOf(phone)).toEqual([last, first]);

  // From the page of the car; and it is one step back.
  await phone.getByRole('button', { name: 'Add a fill-up' }).tap();
  await fill(phone, '100', '1', '3');
  await add(phone);
  await add(phone, 'Add anyway');
  await expect.poll(() => outlineOf(phone)).toEqual([`100 mi · 1 gal · $3.00 · ${inWords(new Date())}`, last, first]);
  await phone.evaluate(() => (document.activeElement as HTMLElement).blur());
  await phone.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => outlineOf(phone)).toEqual([last, first]);
  await phone.context().setOffline(false);
  await synced(phone);
});

test('at the pump nothing is misread or thrown away: a comma before the tenths, and a tap beside the box', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  const open = async () => {
    await phone.getByRole('button', { name: 'Add a page…' }).tap();
    await phone.getByRole('button', { name: /^Fill-ups/ }).tap();
  };
  const tapBeside = () => phone.locator('.veil', { has: form(phone) }).tap({ position: { x: 8, y: 8 } });
  await phone.getByRole('button', { name: 'Menu' }).tap();
  await open();
  await tapBeside();
  await expect(form(phone)).toHaveCount(0);

  await open();
  await form(phone).getByLabel('Name of the car').fill('Wagon');
  await fill(phone, '41200,7', '10', '35');
  await tapBeside();
  await add(phone);
  await expect(form(phone).getByLabel('Odometer')).toHaveValue('41200,7');
  expect(await form(phone).locator('input:invalid').evaluateAll((all) => all.map((i) => (i as HTMLInputElement).name))).toEqual(['odometer']);
  await form(phone).getByLabel('Odometer').fill('41,200.7');
  await add(phone);
  await expect.poll(() => outlineOf(phone)).toEqual([`41,200 mi · 10 gal · $35.00 · ${inWords(new Date())}`]);
});

test('LubeLogger gets the fill-ups of a car that is connected, and the app never gets the key', async ({ app, server }) => {
  const records: { odometer: number }[] = [];
  const there = createServer((req, res) => {
    const says = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (req.headers['x-api-key'] !== 'made-up') return res.writeHead(401).end();
    if (req.url === '/api/vehicles') return says(200, [{ id: 7, year: 2019, make: 'Example', model: 'Wagon' }]);
    if (req.method === 'GET') return says(200, []);
    let body = '';
    req.on('data', (d) => { body += d; }).on('end', () => {
      if (body === '{}') return says(400, { success: false, message: 'Input object invalid' });
      records.push(JSON.parse(body));
      says(200, { success: true, message: 'Gas Record Added' });
    });
  });
  await new Promise<void>((done) => there.listen(0, '127.0.0.1', done));
  const host = `127.0.0.1:${(there.address() as AddressInfo).port}`;
  try {
    await app.goto(`${server.url}/#/settings`);
    await part(app, 'LubeLogger');
    const settings = app.locator('.part .part').filter({ hasText: 'LubeLogger' });
    await settings.getByLabel('Address').fill(`http://${host}`);
    await settings.getByLabel('Key').fill('wrong');
    await settings.getByRole('button', { name: 'Connect' }).click();
    await expect(settings.getByRole('alert')).toContainText(`${host} does not accept the key`);
    await settings.getByLabel('Key').fill('made-up');
    const [answer] = await Promise.all([app.waitForResponse('**/api/services'), settings.getByRole('button', { name: 'Connect' }).click()]);
    expect(await answer.text()).not.toContain('made-up');
    await settings.getByLabel('2019 Example Wagon').selectOption('A new list…');
    await expect(settings.getByLabel('2019 Example Wagon').locator('option:checked')).toHaveText('2019 Example Wagon');

    await app.keyboard.press('ControlOrMeta+j');
    await app.getByRole('button', { name: 'Fill-up', exact: true }).click();
    await fill(app, '41200', '11.3', '38');
    await add(app);
    await app.getByRole('button', { name: 'Show' }).click();
    await expect.poll(() => outlineOf(app), { timeout: 20_000 }).toEqual([`41,200 mi · 11.3 gal · $38.00 · ${inWords(new Date())} | In LubeLogger`]);
    expect(records).toEqual([expect.objectContaining({ date: formatDate(new Date()), odometer: 41_200, fuelConsumed: 11.3, cost: 38, isFillToFull: true })]);
    await expect(app.locator('.title .note .link')).toHaveAttribute('data-href', `http://${host}/Vehicle/Index?vehicleId=7`);
  } finally {
    there.closeAllConnections();
    there.close();
  }
});
