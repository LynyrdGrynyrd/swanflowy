import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { devices, type Page } from '@playwright/test';
import { addDays, formatDate } from '@swanflowy/core';
import { expect, part, synced, test } from './fixtures.ts';

const open = (page: Page, name: string) => page.evaluate((name) => { location.hash = `#/${name}`; }, name);
const appointments = (page: Page) => page.getByRole('list', { name: 'Appointments' });
/** Today at one, wherever the test runs. */
const NOON = `${formatDate(new Date())} 13:00`;

let feed: Server;
test.beforeAll(async () => {
  const day = (n: number) => formatDate(addDays(new Date(NOON), n)).replaceAll('-', '');
  const event = (title: string, start: string, end: string, more = '') => `BEGIN:VEVENT\r\nUID:${title}\r\nSUMMARY:${title}\r\n${more}DTSTART:${start}\r\nDTEND:${end}\r\nEND:VEVENT\r\n`;
  const calendar = `BEGIN:VCALENDAR\r\n${[
    event('Lunch', `${day(0)}T150000`, `${day(0)}T160000`, 'LOCATION:Harbor Café\\, Pier 5\r\n'), event('Standup', `${day(-7)}T093000`, `${day(-7)}T094500`, 'RRULE:FREQ=WEEKLY;COUNT=3\r\nLOCATION:https://example.com/room\r\n'),
    event('Dentist', `${day(1)}T101500`, `${day(1)}T110000`), event('Vacation', day(2), day(6)), event('Breakfast', `${day(0)}T080000`, `${day(0)}T083000`),
  ].join('')}END:VCALENDAR\r\n`;
  feed = createServer((req, res) => (req.url === '/secret.ics' ? res.end(calendar) : res.writeHead(404).end())).listen(0, '127.0.0.1');
  await new Promise((r) => feed.once('listening', r));
});
test.afterAll(() => { feed.close(); });

test('appointments are on Today and in To-dos, also without a connection', async ({ app }) => {
  const address = `http://127.0.0.1:${(feed.address() as AddressInfo).port}`;
  await app.clock.install({ time: new Date(NOON) });
  await open(app, 'settings');
  await part(app, 'Calendars');
  await app.getByLabel('Name', { exact: true }).fill('Work');
  await app.getByLabel('Private address').fill(`${address}/old.ics`);
  await app.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(app.getByRole('alert')).toContainText('has no calendar at this address');
  await app.getByLabel('Private address').fill(`${address}/secret.ics`);
  await app.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(app.getByRole('button', { name: 'Remove Work' })).toBeVisible();

  await open(app, 'today');
  await expect(appointments(app).getByRole('listitem')).toHaveText(['3:00 PMLunchHarbor Café, Pier 5']);
  await app.getByRole('button', { name: '2 earlier' }).click();
  await expect(appointments(app).getByRole('listitem')).toHaveText(['8:00 AMBreakfast', '9:30 AMStandup', '3:00 PMLunchHarbor Café, Pier 5']);
  await expect(appointments(app).locator('.over')).toHaveText(['8:00 AMBreakfast', '9:30 AMStandup']);
  await expect(appointments(app).getByRole('link', { name: 'Open the page of Standup' })).toHaveAttribute('href', 'https://example.com/room');
  await expect(app.getByText('Nothing else for today.')).toBeVisible();
  await app.getByRole('button', { name: 'Close the day…' }).click();
  await expect(app.getByRole('dialog', { name: 'Close the day' })).toContainText('In your calendar: Dentist 10:15 AM.');
  await app.getByRole('button', { name: 'Stop here' }).click();
  await open(app, 'upcoming');
  await expect(app.locator('.page h2')).toHaveText(['Today', 'Later']);
  await expect(appointments(app).getByRole('listitem')).toHaveText([
    '8:00 AMBreakfast', '9:30 AMStandup', '3:00 PMLunchHarbor Café, Pier 5',
    '10:15 AMDentist', /^Vacationuntil /, '9:30 AMStandup',
  ]);
  await expect(app.locator('section', { hasText: 'Dentist' }).getByRole('heading')).toHaveText(/Tomorrow/);

  await app.route('**/api/**', (r) => r.abort());
  await app.reload();
  await open(app, 'today');
  await expect(app.getByRole('button', { name: '2 earlier' })).toBeVisible();
  await expect(appointments(app).getByRole('listitem')).toHaveCount(1);
  await app.unroute('**/api/**');

  await open(app, 'settings');
  await part(app, 'Calendars');
  await app.getByRole('button', { name: 'Remove Work' }).click();
  await expect(app.locator('.toast')).toContainText('Removed');
  await open(app, 'today');
  await expect(app.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(appointments(app)).toHaveCount(0);
});

test('Today says when a calendar could not be read for long, and then something may be missing', async ({ app }) => {
  const calendars = (hours: number) => ({ calendars: [{ id: 'a', name: 'Work', host: 'example.com', read: Date.now() - hours * 3_600_000, problem: 'The server can’t reach example.com' }], appointments: [] });
  await app.route('**/api/appointments?*', (r) => r.fulfill({ json: calendars(2) }));
  const answered = app.waitForResponse('**/api/appointments?*');
  await app.reload();
  await answered;
  await open(app, 'today');
  await expect(app.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(app.getByText('can’t be read')).toHaveCount(0);
  await app.route('**/api/appointments?*', (r) => r.fulfill({ json: calendars(30) }));
  await app.reload();
  await expect(app.getByText('Work can’t be read, so there may be more.')).toBeVisible();
  await app.getByRole('button', { name: 'See why' }).click();
  await expect(app).toHaveURL(/#\/settings/);
});

test('a server that knows nothing of calendars, Google and passkeys has no place for them', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  const asked: string[] = [];
  for (const path of ['calendars', 'google', 'appointments?*']) await phone.route(`**/api/${path}`, (r) => (asked.push(r.request().url()), r.fulfill({ status: 404, json: { error: 'Not found' } })));
  await phone.route('**/api/passkeys', (r) => r.fulfill({ status: 404, json: { error: 'Not found' } }));
  await phone.reload();
  await open(phone, 'settings');
  await part(phone, 'Voice notes');
  await part(phone, 'Signing in');
  await expect(phone.getByRole('button', { name: 'Change password' })).toBeVisible();
  await expect(phone.getByText('passkey')).toHaveCount(0);
  await synced(phone);
  await expect.poll(() => asked.length).toBeGreaterThan(2);
  for (const name of ['Calendars', 'Google']) await expect(phone.getByRole('heading', { name })).toHaveCount(0);
  // The next time it knows, also before the server has answered.
  await phone.route('**/api/calendars', () => {});
  await phone.reload();
  await part(phone, 'Voice notes');
  await expect(phone.getByRole('heading', { name: 'Calendars' })).toHaveCount(0);
  await open(phone, 'today');
  await expect(phone.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(appointments(phone)).toHaveCount(0);
  await expect(phone.locator('.toast')).toHaveCount(0);
});
