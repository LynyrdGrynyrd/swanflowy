import type { Page } from '@playwright/test';
import { addDays, parseDate } from '@swanflowy/core';
import { CLIENT, OTHER, person, type MadeUpGoogle } from '../server/test/made-up-google.ts';
import { bullet, caretIn, day, expect, menu, outlineOf, part, PASSWORD, synced, test as base, write } from './fixtures.ts';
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
const googlePanel = (page: Page) => page.locator('.part .part', { has: page.getByRole('heading', { name: 'Google', exact: true }) });
const disconnectDialog = (page: Page) => page.getByRole('dialog', { name: 'Disconnect Google?' });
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

/** A request in the name of this device. */
const ask = (page: Page, path: string, method = 'GET') => page.evaluate(async ([path, method]) => (await fetch(path!, { method, headers: { 'x-swanflowy': '1' } })).json(), [path, method]);

async function enterClient(page: Page, client = CLIENT) {
  await page.getByLabel('Client ID').fill(client.id);
  await page.getByLabel('Client secret').fill(client.secret);
  await page.getByRole('button', { name: 'Sign in with Google' }).click();
}

/** As the owner does it, through the settings and back from Google. */
async function connect(page: Page, ticked = 'Allow') {
  // With clicks: after Back, WebKit does not follow a new address that a script gives it.
  await page.getByRole('link', { name: 'Today', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await part(page, 'Google');
  await enterClient(page);
  await page.getByRole('link', { name: ticked }).click();
  await expect(page.getByRole('heading', { name: 'Google is connected' })).toBeVisible();
  // In WebKit a click can leave this link focused on the confirmation page. The sign-in test below also uses the mouse.
  const back = page.getByRole('link', { name: 'Back to Swanflowy' });
  await expect(back).toBeVisible();
  // WebKit can receive the reply before Playwright sees the navigation back to the app.
  if (test.info().project.use.browserName === 'webkit') {
    await page.route(new URL('/', page.url()).href, (route) => route.continue(), { times: 1 });
  }
  await back.press('Enter');
  await expect(page).toHaveURL(/\/#\/settings$/);
  await part(page, 'Google');
  await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible();
  // The rest of the app hears of it with the next answer about the appointments, which can take a moment.
  await expect.poll(() => stored(page)).toContain('"adds"');
}

async function disconnect(page: Page) {
  await googlePanel(page).getByRole('button', { name: 'Disconnect', exact: true }).click();
  await disconnectDialog(page).getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(page.getByLabel('Client ID')).toBeVisible();
}

test('Google setup fits a narrow page even with large text and long labels', async ({ device }) => {
  const app = await device({ viewport: { width: 320, height: 720 } });
  await open(app, 'settings');
  await part(app, 'Google');
  const signIn = app.getByRole('button', { name: 'Sign in with Google' });
  const fits = () => app.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  await expect(signIn).toBeVisible();
  expect(await fits()).toBe(true);
  await app.evaluate(() => document.documentElement.style.setProperty('--size', '32px'));
  expect(await fits()).toBe(true);
  await signIn.evaluate((el) => el.textContent += ' to connect your account');
  await app.getByLabel('Client ID').focus();
  for (const control of [app.getByLabel('Client ID'), app.getByLabel('Client secret'), signIn]) {
    await expect(control).toBeFocused();
    await control.scrollIntoViewIfNeeded();
    await expect(control).toBeInViewport({ ratio: 0.99 });
    await expect(control).toHaveCSS('outline-style', 'solid');
    expect(await control.evaluate((el) => {
      const bounds = el.getBoundingClientRect();
      return bounds.left >= 4 && bounds.right <= innerWidth - 4;
    })).toBe(true);
    await app.keyboard.press('Tab');
  }
  expect(await fits()).toBe(true);
});

test('after signing in with Google, people are found with @, and their number, mail and birthday are at hand', async ({ app, server, google }) => {
  google.there.people = PEOPLE;
  await open(app, 'settings');
  await part(app, 'Google');
  const settings = googlePanel(app);
  await expect(settings.locator('.copy')).toContainText(`${server.url}/api/google/back`);
  await expect(settings.getByRole('button', { name: 'Copy Redirect URI' })).toBeVisible();
  await expect(settings.getByRole('link', { name: 'Create a client at Google' })).toHaveAttribute('href', 'https://console.cloud.google.com/auth/overview/personal');
  await expect(settings.getByRole('link', { name: 'People API' })).toHaveAttribute('href', /\/people\.googleapis\.com$/);
  await expect(settings.getByRole('link', { name: 'Google Calendar API' })).toHaveAttribute('href', /\/calendar-json\.googleapis\.com$/);
  await expect(settings).toContainText('edit and delete events');
  await enterClient(app);
  // The owner thinks better of it, and then does it after all, without typing that again.
  await app.getByRole('link', { name: 'Cancel' }).click();
  await expect(app.getByRole('heading', { name: 'Google is not connected' })).toBeVisible();
  await expect(app.locator('main')).toContainText('choose Sign in again');
  await app.getByRole('link', { name: 'Back to Swanflowy' }).click();
  // Use the keyboard from the heading. In WebKit a click can leave Tab starting inside the heading text.
  await part(app, 'Other services');
  await settings.locator('summary').press('Enter');
  const again = settings.getByRole('button', { name: 'Sign in again' });
  await expect(again).toBeVisible();
  await expect(settings.getByLabel('Client ID')).toHaveCount(0);
  await expect(settings.getByLabel('Client secret')).toHaveCount(0);
  await expect(settings.locator('summary')).toBeFocused();
  await app.keyboard.press('Tab');
  await expect(again).toBeFocused();
  const retry = app.waitForRequest('**/api/google');
  await app.keyboard.press('Enter');
  expect((await retry).postDataJSON()).toEqual({});
  await app.getByRole('link', { name: 'Allow' }).click();
  await expect(app.locator('main')).toContainText('It has 4 contacts.');
  await app.getByRole('link', { name: 'Back to Swanflowy' }).click();
  await part(app, 'Google');
  await expect(settings.getByRole('heading', { name: 'Contacts' })).toBeVisible();
  await expect(settings.getByText(/4 contacts, read .*\d/)).toBeVisible();
  await expect(settings.getByRole('heading', { name: 'Calendar events' })).toBeVisible();
  await expect(settings).toContainText('Permission granted.');

  await open(app, 'today');
  await expect(appointments(app)).toHaveText(['Ana Souza’s birthday']);
  await open(app, 'upcoming');
  await expect(appointments(app)).toHaveText(['Ana Souza’s birthday', 'Conor O’Brien’s birthday']);

  await open(app, '');
  await write(app, 'Call @so');
  await expect(options(app)).toHaveText([/^@Ana_Souza\s*ana@example\.com$/]);
  await app.keyboard.press('Enter');
  await app.keyboard.press('Enter');
  // Who is in the outline already comes first, and is there once. "o'b" finds O’Brien.
  await app.keyboard.type('Ask @an');
  await expect(options(app)).toHaveText([/^@Ana_Souza\s*1$/]);
  await app.keyboard.press('Escape');
  await app.keyboard.type(" and @conor_o'b");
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

withRoutes('contacts are there without a connection and forgotten on both devices after disconnecting Google', async ({ app, device, google }) => {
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
  await expect.poll(() => told).toBeGreaterThan(0);
  await synced(app);
  await app.reload();
  await app.locator('[data-tag="@Ana_Souza"]').click();
  await expect(app.getByRole('region', { name: 'Ana Souza' })).toContainText('ana@example.com');
  await app.unroute('**/api/contacts');

  // Another device gets to know of it the next time that it asks.
  await phone.clock.install();
  await phone.reload();
  await open(phone, '');
  await caretIn(phone, 'Call');
  await phone.keyboard.type(' @co');
  await expect(options(phone)).toHaveText([/^@Conor_OBrien/]);
  await open(app, 'settings');
  await part(app, 'Google');
  await disconnect(app);
  await expect.poll(() => stored(app)).not.toMatch(/Souza|555-?0142/);
  expect(google.there.lasting.size).toBe(0);
  expect(await stored(phone)).toContain('555-0142');
  await phone.clock.runFor(6 * 60_000);
  await expect(options(phone)).toHaveCount(0);
  await expect.poll(() => stored(phone)).not.toMatch(/Souza|555-?0142/);
  await phone.getByRole('searchbox').fill('@Ana_Souza');
  await expect(phone.locator('.outline .chips')).toBeVisible();
  await expect(phone.locator('main').getByRole('region')).toHaveCount(0);
});

withRoutes('signing out clears contacts after disconnecting and reconnecting Google', async ({ app, google }) => {
  google.there.people = PEOPLE;
  await connect(app);
  await open(app, '');
  await write(app, 'Call @Ana_Souza');
  await synced(app);
  await expect.poll(() => stored(app)).toContain('555-0142');
  await open(app, 'settings');
  await part(app, 'Google');
  const remove = googlePanel(app).getByRole('button', { name: 'Disconnect', exact: true });
  await remove.press('Enter');
  await expect(disconnectDialog(app)).toContainText('the same project');
  await expect(disconnectDialog(app).getByRole('button', { name: 'Cancel' })).toBeFocused();
  await app.keyboard.press('Escape');
  await expect(remove).toBeFocused();
  expect(google.there.lasting.size).toBe(1);
  await disconnect(app);
  await expect.poll(() => stored(app)).not.toMatch(/Souza|555-?0142/);

  await connect(app);
  await open(app, '');
  await app.locator('[data-tag="@Ana_Souza"]').click();
  await expect(app.getByRole('region', { name: 'Ana Souza' })).toBeVisible();
  await expect.poll(() => stored(app)).toContain('555-0142');
  await open(app, 'settings');
  await part(app, 'Signed-in devices');
  await app.getByRole('button', { name: 'Sign out here' }).click();
  // The page is loaded again then, and the form is there a moment before that.
  const loaded = app.waitForEvent('load');
  await app.getByRole('button', { name: 'Cancel' }).locator('..').getByRole('button', { name: 'Sign out', exact: true }).click();
  await loaded;
  await expect(app.getByLabel('Password')).toBeVisible();
  expect(await stored(app)).not.toMatch(/Souza|555-?0142/);
});

test('what is written after a mention, or around it, stays as it is', async ({ app, google }) => {
  google.there.people = [...PEOPLE, person('Al Green'), person('Al Green Work')];
  await connect(app);
  await open(app, '');
  await write(app, 'Call @so');
  await expect(options(app)).toHaveCount(1);
  await app.keyboard.press('Escape');
  for (const typed of ['Bring @Al green', 'Bring @Al_Green', 'Thanks (@Ana_Souza)', 'Thanks @Ana_Souza']) {
    await app.keyboard.press('Enter');
    await app.keyboard.type(typed);
  }
  await app.keyboard.press('Shift+Enter');
  await app.keyboard.type('Called @Li');
  await app.keyboard.press('Escape');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Na');
  await app.keyboard.press('Enter');
  await app.keyboard.type('today');
  expect(await outlineOf(app)).toEqual(['Call @so', 'Bring @Al green', 'Bring @Al_Green', 'Thanks (@Ana_Souza)', 'Thanks @Ana_Souza | Called @Li\nNa\ntoday']);
});

withRoutes('people that come a moment later leave the choice where it is, and there are always five to choose from', async ({ app, google }) => {
  google.there.people = [...PEOPLE, ...['A', 'B', 'C', 'D', 'E', 'F'].map((name) => person(`Jo ${name}`))];
  await connect(app);
  await open(app, '');
  let answer: (() => void) | undefined;
  await app.route('**/api/contacts', async (r) => {
    await new Promise<void>((done) => { answer = done; });
    await r.continue();
  });
  await write(app, 'With @Andy and @Anne and @Jo_A @Jo_B @Jo_C @Jo_D @Jo_E');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Ask @an');
  await expect(options(app)).toHaveText([/^@Andy/, /^@Anne/]);
  await app.keyboard.press('ArrowDown');
  await expect.poll(() => !!answer).toBe(true);
  answer!();
  await expect(options(app)).toHaveText([/^@Andy/, /^@Anne/, /^@Ana_Souza/]);
  await expect(app.getByRole('option', { selected: true })).toHaveText(/^@Anne/);
  await app.keyboard.press('Enter');
  await app.keyboard.type('and @jo');
  await expect(options(app).last()).toHaveText('@Jo_F');

  // A name that turns out to be whole is not to become a longer one.
  await app.reload();
  await caretIn(app, 'Ask');
  await app.keyboard.press('Enter');
  await app.keyboard.type('With @Jo_F_Kennedy');
  await app.keyboard.press('Enter');
  await app.evaluate(() => new Promise<void>((done) => {
    indexedDB.open('swanflowy').onsuccess = (e) => {
      const tx = (e.target as IDBOpenDBRequest).result.transaction('meta', 'readwrite');
      tx.objectStore('meta').delete('contacts');
      tx.oncomplete = () => done();
    };
  }));
  await synced(app);
  answer = undefined;
  await app.reload();
  await caretIn(app, 'With @Jo_F_Kennedy');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Ask @Jo_F');
  await expect(options(app)).toHaveText([/^@Jo_F_Kennedy/]);
  await expect(app.getByRole('option', { selected: true })).toHaveCount(1);
  await expect.poll(() => !!answer).toBe(true);
  answer!();
  await expect(app.getByRole('option', { selected: true })).toHaveCount(0);
  await app.keyboard.press('Enter');
  await app.keyboard.type('Done');
  expect((await outlineOf(app)).slice(-3)).toEqual(['Ask @Jo_F', 'Done', '']);
});

withRoutes('a list that was closed stays closed, whoever was looked for before', async ({ app, google }) => {
  google.there.people = PEOPLE;
  await connect(app);
  await open(app, '');
  let answer: (() => void) | undefined;
  await app.route('**/api/contacts', async (r) => {
    await new Promise<void>((done) => { answer = done; });
    await r.continue();
  });
  await write(app, 'Plan #roadmap');
  await app.keyboard.press('Enter');
  await app.keyboard.type('See @Qz');
  await expect.poll(() => !!answer).toBe(true);
  for (let i = 0; i < 3; i++) await app.keyboard.press('Backspace');
  await app.keyboard.type('#ro');
  await expect(options(app)).toHaveText([/^#roadmap/]);
  await app.keyboard.press('Escape');
  // The same words as before, once more, and closed again.
  await app.keyboard.press('Enter');
  await app.keyboard.type('With @Qzar');
  await app.keyboard.press('Enter');
  await caretIn(app, 'See');
  for (let i = 0; i < 3; i++) await app.keyboard.press('Backspace');
  await app.keyboard.type('@Qz');
  await expect(options(app)).toHaveText([/^@Qzar/]);
  await app.keyboard.press('Escape');
  await expect(options(app)).toHaveCount(0);
  answer!();
  await app.waitForTimeout(300);
  await expect(options(app)).toHaveCount(0);
});

withRoutes('what is chosen in the list stays chosen when people come a moment later, also the first', async ({ app, device, google }) => {
  google.there.people = [...PEOPLE, person('Ann')];
  await connect(app);
  await open(app, '');
  let answers: (() => void)[] = [];
  await app.route('**/api/contacts', async (r) => {
    await new Promise<void>((done) => { answers.push(done); });
    await r.continue();
  });
  await write(app, 'See @Ann\nCall @Ann\nTell @Ann\nAsk @Anna');
  await caretIn(app, 'Ask');
  await app.keyboard.press('Enter');
  // A whole name: at first, none is chosen.
  await app.keyboard.type('Meet @Ann');
  await expect(options(app)).toHaveText([/^@Anna/]);
  await expect(app.getByRole('option', { selected: true })).toHaveCount(0);
  await app.keyboard.press('ArrowDown');
  await expect.poll(() => answers.length).toBe(1);
  answers.pop()!();
  await app.waitForTimeout(300);
  await expect(app.getByRole('option', { selected: true })).toHaveText(/^@Anna/);
  await app.keyboard.press('Enter');
  await app.keyboard.press('Enter');
  await synced(app);
  expect((await outlineOf(app)).at(-2)!.trim()).toBe('Meet @Anna');

  // Another name comes to the top meanwhile.
  const phone = await device();
  await app.evaluate(() => new Promise<void>((done) => {
    indexedDB.open('swanflowy').onsuccess = (e) => {
      const tx = (e.target as IDBOpenDBRequest).result.transaction('meta', 'readwrite');
      tx.objectStore('meta').delete('contacts');
      tx.oncomplete = () => done();
    };
  }));
  answers = [];
  await app.reload();
  await caretIn(app, 'Meet');
  await app.keyboard.press('Enter');
  await app.keyboard.type('With @An');
  await expect(options(app)).toHaveText([/^@Ann\d/, /^@Anna/]);
  await app.keyboard.press('ArrowDown');
  await app.keyboard.press('ArrowUp');
  await caretIn(phone, 'Meet');
  await phone.keyboard.press('Enter');
  await phone.keyboard.type('Then @Anna, ');
  await phone.keyboard.press('Enter');
  await phone.keyboard.type('Also @Anna, ');
  await synced(phone);
  await expect(app.locator('main')).toContainText('Also @Anna');
  await expect.poll(() => answers.length).toBeGreaterThan(0);
  for (const answer of answers) answer();
  await expect(options(app)).toHaveText([/^@Ann\d/, /^@Anna/, /^@Ana_Souza/]);
  await expect(app.getByRole('option', { selected: true })).toHaveText(/^@Ann\d/);
});

test('Enter is for the bullet with the caret, and not for the one with the list', async ({ app }) => {
  await write(app, '#al\nxyz\nPlan #alpha');
  await caretIn(app, '#al');
  await app.keyboard.press('Shift+Enter');
  await app.keyboard.type('uvw');
  // The caret goes to the same place in another bullet, and in the note.
  for (const other of ['xyz', 'uvw'] as const) {
    await caretIn(app, '#al');
    await app.keyboard.press('Backspace');
    await app.keyboard.type('l');
    await expect(options(app)).toHaveText([/^#alpha/]);
    if (other === 'xyz') await caretIn(app, 'xyz');
    else await caretIn(app, '#al', undefined, 'note');
    await expect(options(app)).toHaveCount(0);
  }
  await caretIn(app, 'xyz');
  await app.keyboard.press('Enter');
  await app.keyboard.type('new');
  expect(await outlineOf(app)).toEqual(['#al | uvw', 'xyz', 'new', 'Plan #alpha']);
});

test('forgetting the contacts closes a list with people in it, and no other', async ({ app, google }) => {
  google.there.people = PEOPLE;
  await connect(app);
  await open(app, '');
  // What another tab does.
  const forget = () => app.evaluate(() => dispatchEvent(new StorageEvent('storage', { key: 'swanflowy.forgotten' })));
  await write(app, 'Call @so');
  await expect(options(app)).toHaveText([/^@Ana_Souza/]);
  await app.keyboard.press('Escape');
  await app.keyboard.type(' [[invoice');
  await expect(options(app)).toHaveText([/^New page/]);
  await forget();
  await app.waitForTimeout(100);
  await expect(options(app)).toHaveCount(1);
  await app.reload();
  await caretIn(app, 'Call');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Ask @so');
  await expect(options(app)).toHaveText([/^@Ana_Souza/]);
  await forget();
  await expect(options(app)).toHaveCount(0);
});

withRoutes('nobody is offered any more once the server says that Google was disconnected', async ({ app, google }) => {
  google.there.people = PEOPLE;
  await connect(app);
  await open(app, '');
  await write(app, 'Call @so');
  await expect(options(app)).toHaveCount(1);
  await app.keyboard.press('Escape');
  await ask(app, '/api/google', 'DELETE');
  // What it says about the birthdays comes later.
  await app.route('**/api/appointments?*', (r) => r.abort());
  let answer: (() => void) | undefined;
  await app.route('**/api/contacts', async (r) => {
    await new Promise<void>((done) => { answer = done; });
    await r.continue();
  });
  await app.clock.install({ time: Date.now() + 6 * 60_000 });
  await app.keyboard.press('Backspace');
  await app.keyboard.type('o');
  await expect(options(app)).toHaveText([/^@Ana_Souza/]);
  await expect.poll(() => !!answer).toBe(true);
  answer!();
  await expect(options(app)).toHaveCount(0);
  await expect.poll(() => stored(app)).not.toMatch(/Souza|555-?0142/);
  await open(app, 'today');
  await expect(app.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(app.getByText('Ana Souza’s birthday')).toHaveCount(0);
});

withRoutes('nothing of the contacts is left on a device that was signed out from another one', async ({ app, device, google }) => {
  google.there.people = PEOPLE;
  await connect(app);
  await open(app, '');
  await write(app, 'Call @Ana_Souza');
  await synced(app);
  const phone = await device();
  await phone.locator('[data-tag="@Ana_Souza"]').click();
  await expect.poll(() => stored(phone)).toContain('555-0142');
  await open(phone, '');
  await caretIn(phone, 'Call');
  await phone.keyboard.type(' @co');
  await expect(options(phone)).toHaveText([/^@Conor_OBrien/]);
  for (const { id, current } of await ask(app, '/api/sessions')) if (!current) await ask(app, `/api/sessions/${id}`, 'DELETE');
  await phone.evaluate(() => dispatchEvent(new Event('online')));
  await expect(phone.getByText('This device is signed out.')).toBeVisible();
  await expect(options(phone)).toHaveCount(0);
  await expect.poll(() => stored(phone)).not.toMatch(/Souza|555-?0142/);
  await phone.locator('[data-tag="@Ana_Souza"]').click();
  await expect(phone.getByRole('searchbox')).toHaveValue('@Ana_Souza ');
  await expect(phone.locator('main').getByRole('region')).toHaveCount(0);
  await open(phone, 'today');
  await expect(phone.getByText('Ana Souza’s birthday')).toHaveCount(0);
  // Signed in again, all of it is there at once.
  await phone.getByLabel('Password').fill(PASSWORD);
  await phone.keyboard.press('Enter');
  await expect(phone.getByText('Ana Souza’s birthday')).toBeVisible();
});

withRoutes('an answer that comes after signing out in another tab is not kept', async ({ app, google }) => {
  google.there.people = PEOPLE;
  await connect(app);
  await open(app, '');
  let answer: (() => void) | undefined;
  await app.route('**/api/contacts', async (r) => {
    const response = await r.fetch();
    await new Promise<void>((done) => { answer = done; });
    await r.fulfill({ response });
  });
  // It would load itself again half a second later, and what counts is what is there until then.
  await app.evaluate(() => { const wait = window.setTimeout; window.setTimeout = ((fn: () => void, ms: number) => (ms === 500 ? 0 : wait(fn, ms))) as typeof setTimeout; });
  await app.getByRole('searchbox').fill('@ana');
  const tab = await app.context().newPage();
  await tab.goto(app.url().replace(/#.*/, '#/settings'));
  await part(tab, 'Signed-in devices');
  await tab.getByRole('button', { name: 'Sign out here' }).click();
  const loaded = tab.waitForEvent('load');
  await tab.getByRole('button', { name: 'Cancel' }).locator('..').getByRole('button', { name: 'Sign out', exact: true }).click();
  await loaded;
  await expect.poll(() => !!answer).toBe(true);
  answer!();
  await app.waitForTimeout(300);
  expect(await stored(tab)).not.toContain('Souza');
});

/** Shows Ana's card while the answers about contacts and appointments are still on their way. The next ones never come. */
async function withLateAnswers(app: Page) {
  await open(app, '');
  await write(app, 'Call @Ana_Souza');
  await app.locator('[data-tag="@Ana_Souza"]').click({ modifiers: ['ControlOrMeta'] });
  await expect.poll(() => stored(app)).toContain('555-0142');
  const late: (() => void)[] = [];
  for (const path of ['**/api/appointments?*', '**/api/contacts']) {
    let isFirst = true;
    await app.route(path, async (r) => {
      if (!isFirst) return r.abort();
      isFirst = false;
      const response = await r.fetch();
      await new Promise<void>((done) => late.push(done));
      await r.fulfill({ response });
    });
  }
  await app.clock.install();
  await app.reload();
  await app.locator('[data-tag="@Ana_Souza"]').click({ modifiers: ['ControlOrMeta'] });
  await expect(app.getByRole('region', { name: 'Ana Souza' })).toBeVisible();
  await expect.poll(() => late.length).toBe(2);
  return late;
}

withRoutes('disconnecting counts in every tab at once, whatever else is still under way', async ({ app, google }) => {
  google.there.people = PEOPLE;
  await connect(app);
  const late = await withLateAnswers(app);
  const tab = await app.context().newPage();
  await tab.goto(app.url().replace(/#.*/, '#/settings'));
  await part(tab, 'Google');
  await disconnect(tab);
  await expect.poll(() => stored(tab)).not.toMatch(/Souza|555-?0142/);
  // This one shows them no longer either, without an answer of the server.
  await expect(app.getByRole('region', { name: 'Ana Souza' })).toHaveCount(0);
  await open(app, 'today');
  await expect(app.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(app.getByText('Ana Souza’s birthday')).toHaveCount(0);
  for (const answer of late) answer();
  await app.waitForTimeout(300);
  expect(await stored(tab)).not.toMatch(/Souza|555-?0142/);
});

withRoutes('disconnecting counts here at once, whatever else is still under way', async ({ app, google }) => {
  google.there.people = PEOPLE;
  await connect(app);
  const late = await withLateAnswers(app);
  await open(app, 'settings');
  await part(app, 'Google');
  await disconnect(app);
  await expect.poll(() => stored(app)).not.toMatch(/Souza|555-?0142/);
  for (const answer of late) answer();
  await app.waitForTimeout(300);
  expect(await stored(app)).not.toMatch(/Souza|555-?0142/);
  await open(app, 'today');
  await expect(app.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(app.getByText('Ana Souza’s birthday')).toHaveCount(0);
});

withRoutes('with another address book, nobody from the one before is offered', async ({ app, device, google }) => {
  google.there.people = PEOPLE;
  await connect(app);
  await open(app, '');
  await write(app, 'Call @so');
  await expect(options(app)).toHaveCount(1);
  await app.keyboard.press('Escape');
  await open(app, 'settings');
  await part(app, 'Google');
  await disconnect(app);
  google.there.people = [person('Sol Marin')];
  await connect(await device());
  await app.evaluate(() => dispatchEvent(new Event('online')));
  await open(app, 'today');
  await app.clock.install({ time: Date.now() + 6 * 60_000 });
  await open(app, '');
  await app.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(async () => (await stored(app))).toContain('birthdays');
  await caretIn(app, 'Call');
  await app.keyboard.type('l');
  await app.keyboard.press('Backspace');
  await expect(options(app)).toHaveText(['@Sol_Marin']);
});

withRoutes('an older version that ran next to this one leaves no contacts behind', async ({ app, google }) => {
  google.there.people = PEOPLE;
  await connect(app);
  await open(app, '');
  await write(app, 'Call @so');
  await expect.poll(() => stored(app)).toContain('555-0142');
  // It takes over that there are no birthdays any more, and knows nothing of contacts.
  await ask(app, '/api/google', 'DELETE');
  await app.evaluate(() => new Promise<void>((done) => {
    indexedDB.open('swanflowy').onsuccess = (e) => {
      const tx = (e.target as IDBOpenDBRequest).result.transaction('meta', 'readwrite');
      tx.objectStore('meta').put({ calendars: [], appointments: [] }, 'appointments');
      tx.oncomplete = () => done();
    };
  }));
  await app.reload();
  await expect.poll(() => stored(app)).not.toMatch(/Souza|555-?0142/);
});

withRoutes('what is above a search is always about who is searched for now', async ({ app, google }) => {
  google.there.people = [...PEOPLE, person('Ext Ension', { phoneNumbers: [{ value: '+1 (330) 555-0142 ext. 12' }, { value: '330 555 0177 (x34)' }, { value: '+44 20 ٧٩٤٦' }, { value: '1-800-FLOWERS' }, { value: '330 555 0188 ext 12٣' }] })];
  await connect(app);
  await open(app, '');
  const search = app.getByRole('searchbox');
  const cards = app.locator('main').getByRole('region');
  let answer: (() => void) | undefined;
  let number = '';
  await app.route('**/api/contacts', async (r) => {
    const response = await r.fetch();
    if (!number) await new Promise<void>((done) => { answer = done; });
    await r.fulfill({ body: (await response.text()).replaceAll('555-0142', number || '555-0142'), headers: response.headers() });
  });
  await write(app, 'Call @Ana_Souza and @Conor_OBrien, or @Ana @Souza');
  await search.fill('@ana');
  await expect.poll(() => !!answer).toBe(true);
  // The disk is busy with something else for a while.
  await app.evaluate(() => {
    indexedDB.open('swanflowy').onsuccess = (e) => {
      const store = (e.target as IDBOpenDBRequest).result.transaction('meta', 'readwrite').objectStore('meta');
      const go = () => { if (!('goOn' in window)) store.get('x').onsuccess = go; };
      go();
    };
  });
  answer!();
  await app.waitForTimeout(200);
  await search.fill('@conor');
  await expect(cards).toContainText(['Conor O’Brien']);
  await app.evaluate(() => { Object.assign(window, { goOn: true }); });
  await app.waitForTimeout(300);
  await expect(cards).toContainText(['Conor O’Brien']);
  // Two mentions are not one name.
  for (const other of ['@Ana @Souza', '@A/na']) {
    await search.fill(other);
    await app.waitForTimeout(100);
    await expect(cards).toHaveCount(0);
  }
  // What is new shows without searching again.
  number = '555-0199';
  await app.clock.install({ time: Date.now() + 6 * 60_000 });
  await search.fill('@Ana_Souza');
  await expect(cards.getByRole('link', { name: '555-0199' })).toHaveAttribute('href', 'tel:+13305550199');
  await search.fill('@Ext_Ension');
  await expect(cards.getByRole('link', { name: 'ext. 12' })).toHaveAttribute('href', 'tel:+13305550199,12');
  await expect(cards.getByRole('link', { name: '(x34)' })).toHaveAttribute('href', 'tel:3305550177,34');
  for (const other of ['1-800-FLOWERS', '+44 20 ٧٩٤٦', 'ext 12٣']) await expect(cards.getByText(other)).not.toHaveAttribute('href');
});

withRoutes('Google setup can be tried again when the server is back', async ({ app, google }) => {
  await app.route('**/api/google', (r) => r.abort(), { times: 1 });
  await open(app, 'settings');
  await part(app, 'Google');
  const settings = googlePanel(app);
  await expect(settings.getByRole('alert')).toContainText('server');
  await expect(settings.getByLabel('Client ID')).toHaveCount(0);
  await settings.getByRole('button', { name: 'Try again' }).click();
  await expect(settings.getByLabel('Client ID')).toBeVisible();
  await expect(settings.getByRole('alert')).toHaveCount(0);
  expect(google.there.asked).toEqual([]);
});

test('what was entered can be removed again, and a sign-in that was called off takes nothing away', async ({ app, google }) => {
  google.there.people = PEOPLE;
  await open(app, 'settings');
  await part(app, 'Google');
  await expect(app.getByRole('button', { name: 'Remove what is saved' })).toHaveCount(0);
  await enterClient(app, { id: 'mistyped', secret: 'mistyped' });
  await expect(app.getByText('invalid_client')).toBeVisible();
  await app.goBack();
  await part(app, 'Google');
  const settings = googlePanel(app);
  const change = settings.getByRole('button', { name: 'Change client' });
  await change.press('Enter');
  await expect(settings.getByLabel('Client ID')).toHaveValue('');
  await expect(settings.getByLabel('Client secret')).toHaveValue('');
  await settings.getByLabel('Client ID').fill(CLIENT.id);
  await settings.getByLabel('Client secret').fill(CLIENT.secret);
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await expect(settings.getByLabel('Client secret')).toHaveCount(0);
  await expect(change).toBeFocused();
  await change.click();
  await expect(settings.getByLabel('Client ID')).toHaveValue('');
  await expect(settings.getByLabel('Client secret')).toHaveValue('');
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await app.getByRole('button', { name: 'Remove what is saved' }).click();
  await expect(app.getByRole('button', { name: 'Remove what is saved' })).toHaveCount(0);
  await expect(app.getByLabel('Client secret')).toHaveAttribute('required');
  await connect(app);
  await app.getByRole('button', { name: 'Sign in again' }).click();
  await app.getByRole('link', { name: 'Cancel' }).click();
  await expect(app.getByRole('heading')).toHaveText('Google is connected as before');
  await app.getByRole('link', { name: 'Back to Swanflowy' }).click();
  await part(app, 'Google');
  await expect(settings).toContainText('4 contacts, read');
  await change.click();
  await enterClient(app, OTHER);
  await expect(app.getByRole('link', { name: 'Allow' })).toBeVisible();
  expect(new URL(app.url()).searchParams.get('client_id')).toBe(OTHER.id);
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
  const settings = googlePanel(app);
  await expect(settings).toContainText('Access granted. No contacts read since the server started.');
  await expect(settings).not.toContainText('0 contacts, read');
  await expect(settings).toContainText('Permission granted.');
  await expect(settings.getByRole('alert')).toContainText('The People API is off for your project at Google');
  await expect(settings.getByRole('alert')).toContainText('wait a few minutes and sign in again');
  await expect(settings.getByRole('link', { name: 'Turn it on' })).toHaveAttribute('href', /^https:\/\/console\.cloud\.google\.com\/.*people\.googleapis\.com$/);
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
  const other = { back: 'https://notes.example.com/api/google/back', connected: `${server.url}/api/google/back`, hasClient: true, count: 4, read: 1, may: ['contacts', 'events'] };
  await app.route('**/api/google', (r) => r.fulfill({ json: other }));
  await app.reload();
  await part(app, 'Google');
  await expect(app.getByText(`You connected at ${server.url}. To sign in again, open Swanflowy there.`)).toBeVisible();
  await expect(app.getByRole('button', { name: 'Sign in again' })).toHaveCount(0);
  await expect(settings.getByRole('button', { name: 'Change client' })).toHaveCount(0);
  await expect(settings.getByLabel('Client secret')).toHaveCount(0);
  const insecure = { back: 'http://192.168.1.20:8420/api/google/back', hasClient: true, count: 0, read: null, may: [] };
  await app.route('**/api/google', (r) => r.fulfill({ json: insecure }));
  await app.reload();
  await part(app, 'Google');
  await expect(app.getByText('open Swanflowy at an address that begins with https')).toBeVisible();
  await expect(app.getByLabel('Client ID')).toHaveCount(0);
  await expect(settings.getByRole('button', { name: /Sign in again|Change client/ })).toHaveCount(0);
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

const ADD = 'Add to Google Calendar…';
const adding = (page: Page) => page.getByRole('dialog', { name: 'Add to Google Calendar' });
const at = (time: string, n = 1) => new Date(`${day(n)}T${time}`).toISOString();

test('a bullet becomes an event in the calendar, and is on Today and in To-dos at once', async ({ app, google }) => {
  await connect(app);
  await open(app, '');
  await write(app, `
    **Dentist** #health @${day(1)} 14:30 every year
    Buy a tent
  `);
  await menu(app, 'Dentist', ADD);
  const dialog = adding(app);
  await expect(dialog.getByLabel('Title')).toHaveValue('Dentist #health');
  await expect(dialog.getByLabel('Day', { exact: true })).toHaveValue(day(1));
  await expect(dialog.getByLabel('All day')).not.toBeChecked();
  await expect(dialog.getByLabel('From')).toHaveValue('14:30');
  await expect(dialog.getByLabel('To')).toHaveValue('15:30');
  await dialog.getByLabel('Title').fill('Dentist');
  // The end follows, until it is chosen.
  await dialog.getByLabel('From').fill('23:15');
  await expect(dialog.getByLabel('To')).toHaveValue('23:59');
  await dialog.getByLabel('From').fill('09:15');
  await expect(dialog.getByLabel('To')).toHaveValue('10:15');
  await dialog.getByLabel('To').fill('09:45');
  await dialog.getByLabel('From').fill('09:00');
  await expect(dialog.getByLabel('To')).toHaveValue('09:45');
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect(app.locator('.toast')).toContainText('Added to Google Calendar');
  await expect(dialog).toHaveCount(0);

  // Without a date it is for today, and without a time for all of it.
  await menu(app, 'Buy a tent', ADD);
  await expect(dialog.getByLabel('Day', { exact: true })).toHaveValue(day());
  await expect(dialog.getByLabel('All day')).toBeChecked();
  await expect(dialog.getByLabel('From')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect(dialog).toHaveCount(0);

  expect([...google.there.events.values()]).toMatchObject([
    { summary: 'Dentist', start: { dateTime: at('09:00') }, end: { dateTime: at('09:45') } }, { summary: 'Buy a tent', start: { date: day() }, end: { date: day(1) } },
  ]);
  // The bullet stays as it was.
  expect((await outlineOf(app)).length).toBe(2);
  await open(app, 'today');
  await expect(appointments(app)).toHaveText(['Buy a tent']);
  await open(app, 'upcoming');
  await expect(appointments(app)).toHaveText(['Buy a tent', /9:00.*Dentist/]);
});

withRoutes('an event is added once when the answer got lost, also after closing the box', async ({ app, google }) => {
  await connect(app);
  await open(app, '');
  await write(app, 'Dentist');
  const dialog = adding(app);
  let isLost = true;
  await app.route('**/api/google/events', async (r) => {
    if (!isLost) return r.continue();
    await r.fetch();
    await r.abort();
  });
  await menu(app, 'Dentist', ADD);
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Can’t reach the server');
  expect(google.there.events.size).toBe(1);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  isLost = false;
  await menu(app, 'Dentist', ADD);
  await dialog.getByLabel('Title').fill('Dentist, upstairs');
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect(dialog).toHaveCount(0);
  expect([...google.there.events.values()].map((it) => it.summary)).toEqual(['Dentist, upstairs']);
  // After that, it is another one.
  await menu(app, 'Dentist', ADD);
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect(dialog).toHaveCount(0);
  expect(google.there.events.size).toBe(2);
});

withRoutes('an event survives a lost reply and a restart without a duplicate', async ({ app, google }) => {
  await connect(app);
  await open(app, '');
  await write(app, 'Optician');
  const dialog = adding(app);
  await app.route('**/api/google/events', async (r) => {
    await r.fetch();
    await r.abort();
  }, { times: 1 });
  const add = async () => {
    await menu(app, 'Optician', ADD);
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  };
  await add();
  await expect(dialog.getByRole('alert')).toContainText('Can’t reach the server');
  expect(google.there.events.size).toBe(1);
  await app.reload();
  await add();
  await expect(dialog).toHaveCount(0);
  expect(google.there.events.size).toBe(1);
  await app.reload();
  await add();
  await expect(dialog).toHaveCount(0);
  expect(google.there.events.size).toBe(2);
});

withRoutes('a separate event can be requested after an unconfirmed one', async ({ app, google }) => {
  await connect(app);
  await open(app, '');
  await write(app, 'Lunch');
  const dialog = adding(app);
  await app.route('**/api/google/events', async (r) => {
    await r.fetch();
    await r.abort();
  }, { times: 1 });
  await menu(app, 'Lunch', ADD);
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Can’t reach the server');
  await app.reload();
  await menu(app, 'Lunch', ADD);
  const separate = dialog.getByRole('button', { name: 'Start a separate event' });
  await separate.click();
  await expect(separate).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(google.there.events.size).toBe(2);
});

withRoutes('two tabs share one Calendar retry and an old dialog cannot add it again', async ({ app, google }) => {
  await connect(app);
  await open(app, '');
  await write(app, 'Ferry');
  await synced(app);
  const other = await app.context().newPage();
  await other.goto(app.url());
  await app.route('**/api/google/events', async (route) => {
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  const add = (page: Page) => adding(page).getByRole('button', { name: 'Add', exact: true }).click();
  await menu(app, 'Ferry', ADD);
  await add(app);
  await expect(adding(app).getByRole('alert')).toContainText('Can’t reach the server');
  await menu(other, 'Ferry', ADD);
  await expect(adding(other).getByText('Start a separate event')).toBeVisible();
  await add(other);
  await expect(adding(other)).toHaveCount(0);
  await add(app);
  await expect(adding(app).getByRole('alert')).toContainText('another tab');
  expect(google.there.events.size).toBe(1);
});

test('nothing goes to Calendar if the device cannot remember the request', async ({ app, google }) => {
  await connect(app);
  await open(app, '');
  await write(app, 'Interview');
  await menu(app, 'Interview', ADD);
  await app.evaluate(() => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'meta' && String(args[1]).startsWith('calendarAttempt.')) {
        IDBObjectStore.prototype.put = put;
        throw new DOMException('The disk is full', 'QuotaExceededError');
      }
      return put.apply(this, args);
    };
  });
  const dialog = adding(app);
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  expect(google.there.events.size).toBe(0);
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(google.there.events.size).toBe(1);
});

withRoutes('an answer that comes late closes no box that was opened since', async ({ app, google }) => {
  await connect(app);
  await open(app, '');
  await write(app, 'Flight');
  const dialog = adding(app);
  let answer = () => {};
  const isTime = new Promise<void>((done) => { answer = done; });
  await app.route('**/api/google/events', async (r) => {
    const response = await r.fetch();
    await isTime;
    await r.fulfill({ response });
  });
  await menu(app, 'Flight', ADD);
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect.poll(() => google.there.events.size).toBe(1);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await menu(app, 'Flight', ADD);
  await dialog.getByLabel('Title').fill('Flight back');
  // The app asks for the appointments once it has dealt with the answer.
  const isDone = app.waitForRequest('**/api/appointments*');
  answer();
  await isDone;
  await expect(dialog.getByLabel('Title')).toHaveValue('Flight back');
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect(dialog).toHaveCount(0);
  expect([...google.there.events.values()].map((it) => it.summary)).toEqual(['Flight', 'Flight back']);
});

withRoutes('what was corrected while the first try was under way is the one event there is', async ({ app, google }) => {
  await connect(app);
  await open(app, '');
  await write(app, 'Dentist');
  const dialog = adding(app);
  let go = () => {};
  const isTime = new Promise<void>((done) => { go = done; });
  let count = 0;
  // The first one is slow to arrive, and the answer to the second gets lost.
  await app.route('**/api/google/events', async (r) => {
    const nth = ++count;
    if (nth === 1) await isTime;
    const response = await r.fetch();
    if (nth === 2) await r.abort();
    else await r.fulfill({ response });
  });
  await menu(app, 'Dentist', ADD);
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect.poll(() => count).toBe(1);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await menu(app, 'Dentist', ADD);
  await dialog.getByLabel('Title').fill('Dentist, upstairs');
  await dialog.getByRole('button', { name: 'Add' }).click();
  // Time enough for one that does not wait.
  await app.waitForTimeout(500);
  const isDone = app.waitForRequest('**/api/appointments*');
  go();
  await isDone;
  await expect(dialog.getByRole('alert')).toContainText('Can’t reach the server');
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect(dialog).toHaveCount(0);
  expect([...google.there.events.values()].map((it) => it.summary)).toEqual(['Dentist, upstairs']);
});

withRoutes('what was typed stays when the calendar is turned off on another device', async ({ app }) => {
  await connect(app);
  await open(app, '');
  await write(app, 'Dentist');
  const dialog = adding(app);
  await menu(app, 'Dentist', ADD);
  await dialog.getByLabel('Title').fill('Dentist, upstairs');
  await app.route('**/api/appointments*', async (r) => r.fulfill({ json: { ...(await (await r.fetch()).json()), adds: false } }));
  const isDone = app.waitForResponse('**/api/appointments*');
  await app.clock.install({ time: Date.now() + 6 * 60_000 });
  await app.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await isDone;
  await app.clock.runFor(1000);
  await expect(dialog.getByLabel('Title')).toHaveValue('Dentist, upstairs');
});

test('who left the calendar out at Google keeps the contacts, and is told how to turn it on', async ({ app, google }) => {
  google.there.people = PEOPLE;
  await connect(app, 'Only contacts');
  const settings = googlePanel(app);
  await expect(settings).toContainText('4 contacts, read');
  await expect(settings).toContainText('Adding to your calendar is off.');
  await expect(settings).not.toContainText('Your contacts are off');
  await open(app, '');
  await write(app, 'Call @so');
  await expect(options(app)).toHaveText([/^@Ana_Souza/]);
  await app.keyboard.press('Escape');
  await menu(app, 'Call', ADD);
  await expect(adding(app)).toContainText('sign in with Google once more');
  await adding(app).getByRole('button', { name: 'Open the settings' }).click();
  await app.getByRole('button', { name: 'Sign in again' }).click();
  await app.getByRole('link', { name: 'Allow' }).click();
  await app.getByRole('link', { name: 'Back to Swanflowy' }).click();
  await part(app, 'Google');
  await expect(settings).toContainText('Permission granted.');
  await expect(settings).not.toContainText('Adding to your calendar is off.');
  expect(google.there.asked.filter((it) => it.includes('/calendar/'))).toEqual([]);
  await open(app, '');
  await menu(app, 'Call', ADD);
  await adding(app).getByRole('button', { name: 'Add' }).click();
  await expect.poll(() => google.there.events.size).toBe(1);
});

test('who left the contacts out at Google can add to the calendar', async ({ app, google }) => {
  google.there.people = PEOPLE;
  await connect(app, 'Only events');
  const settings = googlePanel(app);
  await expect(settings).toContainText('Your contacts are off.');
  await expect(settings).toContainText('Permission granted.');
  await expect(settings).not.toContainText('contacts, read');
  await open(app, '');
  await write(app, 'Call @so');
  google.there.isCalendarOn = false;
  await menu(app, 'Call', ADD);
  await adding(app).getByRole('button', { name: 'Add' }).click();
  await expect(adding(app).getByRole('alert')).toContainText('The Google Calendar API is off for your project at Google. Turn it on there, and wait a few minutes');
  await expect(adding(app).getByRole('link', { name: 'Open it at Google' })).toHaveAttribute('href', /calendar-json\.googleapis\.com$/);
  google.there.isCalendarOn = true;
  await adding(app).getByRole('button', { name: 'Add' }).click();
  await expect(adding(app)).toHaveCount(0);
  await app.reload();
  await open(app, 'today');
  await expect(appointments(app)).toHaveText(['Call @so']);
  expect(google.there.asked.filter((it) => it.includes('/people/'))).toEqual([]);

  // Without Google there is no such command, on any device.
  await open(app, 'settings');
  await part(app, 'Google');
  await disconnect(app);
  await open(app, 'today');
  await expect(appointments(app)).toHaveCount(0);
  await open(app, '');
  await bullet(app, 'Call').locator('> .line').hover();
  await bullet(app, 'Call').locator('> .line .more').click();
  await expect(app.getByRole('menuitem', { name: 'Complete' })).toBeVisible();
  await expect(app.getByRole('menuitem', { name: ADD })).toHaveCount(0);
});

withRoutes('a server that only knows the contacts is not asked for more', async ({ app }) => {
  await connect(app);
  const settings = googlePanel(app);
  await expect(settings).toContainText(ADD);
  // As version 0.22 answers.
  await app.route('**/api/google', async (r) => {
    const { may: _, ...rest } = await (await r.fetch()).json();
    await r.fulfill({ json: rest });
  });
  await app.route('**/api/appointments?*', async (r) => {
    const { adds: _, ...rest } = await (await r.fetch()).json();
    await r.fulfill({ json: rest });
  });
  const answered = app.waitForResponse('**/api/appointments?*');
  await app.reload();
  await answered;
  await part(app, 'Google');
  await expect(settings).toContainText('0 contacts, read');
  await expect(settings).toContainText('Mention somebody');
  await expect(settings).not.toContainText(/calendar|events/i);
  await settings.getByRole('button', { name: 'Change client' }).click();
  await expect(settings.getByRole('link', { name: 'People API' })).toBeVisible();
  await expect(settings).not.toContainText(/calendar|events/i);
  await open(app, '');
  await write(app, 'Dentist');
  await bullet(app, 'Dentist').locator('> .line').hover();
  await bullet(app, 'Dentist').locator('> .line .more').click();
  await expect(app.getByRole('menuitem', { name: 'Complete' })).toBeVisible();
  await expect(app.getByRole('menuitem', { name: ADD })).toHaveCount(0);
});
