import type { Page } from '@playwright/test';
import { addDays, parseDate } from '@swanflowy/core';
import { CLIENT, person, type MadeUpGoogle } from '../server/test/made-up-google.ts';
import { caretIn, day, expect, outlineOf, part, synced, test as base, write } from './fixtures.ts';
import { withGoogle } from './made-up-google.ts';

const test = base.extend<{ google: { there: MadeUpGoogle } }>({
  google: async ({}, use) => use({} as { there: MadeUpGoogle }),
  server: async ({ google }, use) => withGoogle(async (server, there) => {
    google.there = there;
    await use(server);
  }),
});

// They answer in place of the server.
const withRoutes = test.extend({ webkitProfile: 'routes' });

const open = (page: Page, name: string) => page.evaluate((name) => { location.hash = `#/${name}`; }, name);
const appointments = (page: Page) => page.getByRole('list', { name: 'Appointments' }).getByRole('listitem');
const options = (page: Page) => page.getByRole('listbox', { name: 'Suggestions' }).getByRole('option');
const born = (n: number, year?: number) => {
  const date = addDays(new Date(), n);
  return { birthdays: [{ date: { ...(year && { year }), month: date.getMonth() + 1, day: date.getDate() } }] };
};
const reach = (phone: string, mail: string) => ({ phoneNumbers: [{ value: phone, formattedType: 'Mobile' }], emailAddresses: [{ value: mail }] });
const PEOPLE = [person('Ana Souza', { ...born(0), ...reach('+1 (330) 555-0142', 'ana@example.com') }), person('Conor O’Brien', { ...born(1), ...reach('330 555 0143', 'conor+home@example.com') }), person('Li Wei'), person('Li Na')];

/** All that this device has stored besides the outline. */
const stored = (page: Page) => page.evaluate(() => new Promise<string>((done) => {
  indexedDB.open('swanflowy').onsuccess = (e) => {
    const db = (e.target as IDBOpenDBRequest).result;
    db.transaction('meta').objectStore('meta').getAll().onsuccess = (e) => { db.close(); done(JSON.stringify((e.target as IDBRequest).result)); };
  };
}));

/** As the owner does it: with a click here, one at Google, and one to come back. */
async function connect(page: Page) {
  await open(page, 'today');
  await open(page, 'settings');
  await part(page, 'Google');
  await page.getByLabel('Client ID').fill(CLIENT.id);
  await page.getByLabel('Client secret').fill(CLIENT.secret);
  await page.getByRole('button', { name: 'Sign in with Google' }).click();
  await page.getByRole('link', { name: 'Allow' }).click();
  await expect(page.getByRole('heading', { name: 'Google is connected' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to Swanflowy' }).click();
  await part(page, 'Google');
  await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible();
}

test('after signing in with Google, people are found with @, and their number, mail and birthday are at hand', async ({ app, server, google }) => {
  google.there.people = PEOPLE;
  await open(app, 'settings');
  await part(app, 'Google');
  await expect(app.locator('.copy')).toContainText(`${server.url}/api/google/back`);
  await app.getByLabel('Client ID').fill(CLIENT.id);
  await app.getByLabel('Client secret').fill(CLIENT.secret);
  await app.getByRole('button', { name: 'Sign in with Google' }).click();
  // The owner thinks better of it, and then does it after all, without typing that again.
  await app.getByRole('link', { name: 'Cancel' }).click();
  await expect(app.getByRole('heading', { name: 'Google is not connected' })).toBeVisible();
  await app.getByRole('link', { name: 'Back to Swanflowy' }).click();
  await part(app, 'Google');
  await expect(app.getByLabel('Client ID')).toHaveValue('');
  await app.getByRole('button', { name: 'Sign in with Google' }).click();
  await app.getByRole('link', { name: 'Allow' }).click();
  await expect(app.locator('main')).toContainText('It has 4 contacts.');
  await app.getByRole('link', { name: 'Back to Swanflowy' }).click();
  await part(app, 'Google');
  await expect(app.locator('.part').filter({ hasText: 'Disconnect' }).last()).toContainText('4 contacts, read');

  await open(app, 'today');
  await expect(appointments(app)).toHaveText(['Ana Souza’s birthday']);
  await open(app, 'upcoming');
  await expect(appointments(app)).toHaveText(['Conor O’Brien’s birthday']);

  await open(app, '');
  await write(app, 'Call @so');
  await expect(options(app)).toHaveText([/^@Ana_Souza\s*ana@example\.com$/]);
  await app.keyboard.press('Enter');
  await app.keyboard.press('Enter');
  // Who is in the outline already comes first, and is there once. "o'b" finds O’Brien.
  await app.keyboard.type('Ask @an');
  await expect(options(app)).toHaveText([/^@Ana_Souza\s*1$/]);
  await app.keyboard.press('Escape');
  await app.keyboard.type(" and @conor o'b");
  await expect(options(app)).toHaveText([/^@Conor_OBrien/]);
  await app.keyboard.press('Tab');
  await app.keyboard.press('Enter');
  // A name that is there already is taken as it is, and Enter goes on to the next bullet.
  await app.keyboard.type('Thank @Ana_Souza');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Meet @Li');
  await expect(options(app)).toHaveText([/^@Li_Na/, /^@Li_Wei/]);
  await app.keyboard.press('Escape');
  await expect.poll(async () => (await outlineOf(app)).map((l) => l.trim())).toEqual(['Call @Ana_Souza', 'Ask @an and @Conor_OBrien', 'Thank @Ana_Souza', 'Meet @Li']);

  await app.locator('[data-tag="@Conor_OBrien"]').click();
  const conor = app.getByRole('region', { name: 'Conor O’Brien' });
  await expect(conor).toContainText(`Birthday ${parseDate(day(1)).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}`);
  await expect(conor.getByRole('link', { name: '330 555 0143' })).toHaveAttribute('href', 'tel:3305550143');
  await expect(conor.getByRole('link', { name: 'conor+home@example.com' })).toHaveAttribute('href', 'mailto:conor%2Bhome@example.com');
  await expect.poll(async () => (await outlineOf(app)).map((l) => l.trim())).toEqual(['Ask @an and @Conor_OBrien']);
  // A first name says who it is when only one has it.
  const search = app.getByRole('searchbox');
  await search.fill('@ana');
  await expect(app.getByRole('region', { name: 'Ana Souza' }).getByRole('link', { name: '+1 (330) 555-0142' })).toHaveAttribute('href', 'tel:+13305550142');
  for (const other of ['@li', '@ana call', 'ana', '@nobody']) {
    await search.fill(other);
    await expect(app.locator('main').getByRole('region')).toHaveCount(0);
  }
  expect(google.there.asked.filter((it) => it.includes('/connections'))).toHaveLength(1);
});

withRoutes('contacts are there without a connection, and forgotten when the owner signs out or disconnects Google', async ({ app, device, google }) => {
  google.there.people = PEOPLE;
  await connect(app);
  await open(app, '');
  await write(app, 'Call @so');
  await expect(options(app)).toHaveCount(1);
  await app.keyboard.press('Enter');
  await synced(app);
  await expect.poll(() => stored(app)).toContain('555-0142');
  const phone = await device();
  await phone.locator('[data-tag="@Ana_Souza"]').click();
  await expect(phone.getByRole('region', { name: 'Ana Souza' })).toContainText('555-0142');

  await app.route('**/api/**', (r) => r.abort());
  await app.reload();
  await app.locator('[data-tag="@Ana_Souza"]').click();
  await expect(app.getByRole('region', { name: 'Ana Souza' })).toContainText('ana@example.com');
  await app.unroute('**/api/**');
  // The same when the server just started and could not read them yet.
  let told = 0;
  await app.route('**/api/contacts', (r) => (told++, r.fulfill({ json: { read: null, contacts: [] } })));
  await app.reload();
  await app.locator('[data-tag="@Ana_Souza"]').click();
  await expect.poll(() => told).toBe(1);
  await synced(app);
  await app.reload();
  await app.locator('[data-tag="@Ana_Souza"]').click();
  await expect(app.getByRole('region', { name: 'Ana Souza' })).toContainText('ana@example.com');
  await app.unroute('**/api/contacts');

  // Another device gets to know of it the next time that it asks.
  await open(app, 'settings');
  await part(app, 'Google');
  await app.getByRole('button', { name: 'Disconnect' }).click();
  await expect(app.getByLabel('Client ID')).toBeVisible();
  await expect.poll(() => stored(app)).not.toMatch(/Souza|0142/);
  expect(google.there.lasting.size).toBe(0);
  expect(await stored(phone)).toContain('0142');
  await phone.reload();
  await expect.poll(() => stored(phone)).not.toMatch(/Souza|0142/);
  await expect(phone.getByRole('region')).toHaveCount(0);

  await connect(app);
  await open(app, '');
  await app.locator('[data-tag="@Ana_Souza"]').click();
  await expect(app.getByRole('region', { name: 'Ana Souza' })).toBeVisible();
  await expect.poll(() => stored(app)).toContain('0142');
  await open(app, 'settings');
  await part(app, 'Signed-in devices');
  await app.getByRole('button', { name: 'Sign out here' }).click();
  // The page is loaded again then, and the form is there a moment before that.
  const loaded = app.waitForEvent('load');
  await app.getByRole('button', { name: 'Cancel' }).locator('..').getByRole('button', { name: 'Sign out', exact: true }).click();
  await loaded;
  await expect(app.getByLabel('Password')).toBeVisible();
  expect(await stored(app)).not.toMatch(/Souza|0142/);
});

test('a birthday on February 29 is on the 28th in other years', async ({ app, google }) => {
  google.there.people = [person('Leap Day', { birthdays: [{ date: { year: 2000, month: 2, day: 29 } }] })];
  await connect(app);
  await app.clock.install({ time: new Date('2027-02-27T10:00:00') });
  await app.reload();
  await open(app, 'upcoming');
  await expect(app.locator('section', { has: appointments(app) })).toContainText('Leap Day’s birthday (27)');
  await expect(app.locator('section', { has: appointments(app) })).toContainText('Tomorrow');
  await app.clock.setFixedTime(new Date('2028-02-29T10:00:00'));
  await app.reload();
  await open(app, 'today');
  await expect(appointments(app)).toHaveText(['Leap Day’s birthday (28)']);
});

withRoutes('the settings say what Google said was wrong, and at which address it was connected', async ({ app, server, google }) => {
  google.there.people = PEOPLE;
  google.there.isOn = false;
  await connect(app);
  await expect(app.getByText('The People API is off for your project at Google')).toBeVisible();
  await expect(app.getByRole('link', { name: 'Turn it on' })).toHaveAttribute('href', /^https:\/\/console\.cloud\.google\.com\//);
  await expect(app.locator('.part > summary').filter({ hasText: 'Google' })).toContainText('Need attention');
  // Today says it too, and leads here.
  await open(app, 'today');
  await expect(app.getByText('Birthdays can’t be read, so there may be more.')).toBeVisible();
  await app.getByRole('button', { name: 'See why' }).click();
  google.there.isOn = true;
  await app.getByRole('button', { name: 'Sign in again' }).click();
  await app.getByRole('link', { name: 'Allow' }).click();
  await expect(app.locator('main')).toContainText('It has 4 contacts.');
  await app.getByRole('link', { name: 'Back to Swanflowy' }).click();
  await expect(app.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  // Google only sends the owner back to the address that they entered there.
  const other = { back: 'https://notes.example.com/api/google/back', connected: `${server.url}/api/google/back`, hasClient: true, count: 4, read: 1 };
  await app.route('**/api/google', (r) => r.fulfill({ json: other }));
  await app.reload();
  await part(app, 'Google');
  await expect(app.getByText(`You connected at ${server.url}. To sign in again, open Swanflowy there.`)).toBeVisible();
  await expect(app.getByRole('button', { name: 'Sign in again' })).toHaveCount(0);
  await app.route('**/api/google', (r) => r.fulfill({ json: { ...other, back: 'http://192.168.1.20:8420/api/google/back', connected: undefined } }));
  await app.reload();
  await part(app, 'Google');
  await expect(app.getByText('open Swanflowy at an address that begins with https')).toBeVisible();
  await expect(app.getByLabel('Client ID')).toHaveCount(0);
});

test('without Google nothing is asked of it, and nothing is loaded for it', async ({ app }) => {
  const asked: string[] = [];
  app.on('request', (r) => asked.push(r.url()));
  await write(app, 'Call @so');
  await app.keyboard.type('mebody ');
  await caretIn(app, 'Call');
  await app.getByRole('searchbox').fill('@somebody');
  await expect(app.locator('.outline .chips')).toBeVisible();
  await synced(app);
  expect(asked.filter((url) => /contacts|Person|google/i.test(url))).toEqual([]);
});
