import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { devices, type Page } from '@playwright/test';
import { addTo, blankNode, checkIn, GOALS, IDEAS, INBOX, insertTrees, KINDS, MOMENTS, NOTES, Outline, PRIVATE, ROOT, SYNC_VERSION, VALUES, type Node } from '@swanflowy/core';
import { makeZip } from '../app/test/make-zip.ts';
import { CLIENT, person } from '../server/test/made-up-google.ts';
import { attach, bullet, caretIn, choose, confirmCopy, day, exchange, expect, expectOutline, HERE, menu, outlineOf, part, PASSWORD, PNG, synced, test as base, TestServer, write } from './fixtures.ts';
import { withGoogle } from './made-up-google.ts';

// Phones keep their app until they are updated, and one that was offline for weeks still has edits from then.

/** The folders of the older versions. One worker is enough, so that nothing is built twice. */
const test = base.extend<{ age: number }, { older: string[] }>({
  older: [async ({}, use) => {
    let folders: string[] = [];
    try {
      folders = execFileSync(fileURLToPath(new URL('../scripts/older.sh', import.meta.url)), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim().split('\n');
    } catch (error) {
      // On GitHub nobody would notice that it was not checked.
      if (process.env.CI) throw error;
      console.warn('NOT CHECKED: whether older versions get along with this one. They could not be built; is there a network?');
    }
    await use(folders);
  }, { scope: 'worker', timeout: 300_000 }],
  age: [0, { option: true }],
  server: async ({ older, age }, use, info) => {
    info.skip(!older.length, 'The older versions could not be built');
    const server = new TestServer();
    server.builtIn = { server: older[age]!, app: older[age]! };
    await server.start();
    await use(server);
    await server.dispose();
  },
});
test.describe.configure({ mode: 'default' });

/** The rows, pending edits or files that are on this device. */
const stored = <K extends 'nodes' | 'ops' | 'blobs'>(page: Page, what: K) => page.evaluate((what) => new Promise<K extends 'nodes' ? Node[] : unknown[]>((done) => {
  indexedDB.open('swanflowy').onsuccess = (e) => {
    const db = (e.target as IDBOpenDBRequest).result;
    db.transaction(what).objectStore(what).getAll().onsuccess = (e) => { db.close(); done((e.target as IDBRequest).result); };
  };
}), what);

/** Which build of the app a page runs. */
const app = (page: Page) => page.locator('script[src]').getAttribute('src');

test.describe('ZIP restore with an older server', () => {
  test.use({ age: 1 });
  test('the whole restore waits through a restart and syncs into Trash after the server upgrade', async ({ device, server }) => {
    await server.stop();
    server.builtIn.app = HERE;
    await server.start();
    const phone = await device();
    const update = () => expect(phone.locator('.sync')).toHaveAttribute('aria-label', /server still runs version/);
    await update();
    await phone.goto(server.url + '/#/settings');
    await part(phone, 'Import and restore');
    await phone.getByText('Restore from a Swanflowy ZIP').click();
    const nodes = [
      blankNode('trip', ROOT, 'a0', { text: 'Old trip', deleted: Date.now() }),
      blankNode('train', 'trip', 'a0', { text: 'Train times' }),
    ];
    const buffer = makeZip({ 'swanflowy.json': JSON.stringify({ app: 'swanflowy', copy: 1, nodes }) });
    await choose(phone, () => phone.getByRole('button', { name: 'Choose the copy' }).click(), { name: 'trip.zip', mimeType: 'application/zip', buffer });
    await confirmCopy(phone);
    await expect.poll(async () => (await stored(phone, 'ops')).length).toBe(2);
    await phone.reload();
    await update();
    await expect(phone.locator('.entry')).toContainText('Old trip');
    expect(await stored(phone, 'ops')).toHaveLength(2);

    await server.stop();
    server.builtIn.server = HERE;
    await server.start();
    await phone.reload();
    await synced(phone);
    await expect.poll(async () => (await stored(phone, 'ops')).length).toBe(0);
    const reader = new Outline();
    await exchange(reader, await device(), server);
    expect(reader.children(ROOT)).toEqual([]);
    expect(reader.trash().map((n) => n.id)).toEqual(['trip']);
    expect(reader.get('train')).toMatchObject({ parent: 'trip', text: 'Train times', deleted: null });
  });
});

// Keep testing migration after versions with Notes have shipped.
const home = test.extend({ age: 3 });

home('an offline phone can keep writing through the move from Home to Notes', async ({ server, device }) => {
  const phone = await device();
  await write(phone, 'Trip\n  Passport\nTickets');
  await attach(phone, 'Tickets', { name: 'train.txt', mimeType: 'text/plain', buffer: Buffer.from('Seat 8') });
  await expect(bullet(phone, 'Tickets').locator('.attachment')).toContainText('train.txt');
  await synced(phone);
  const copy = new Outline();
  await exchange(copy, phone, server);
  const ids = [...copy.children(ROOT)];
  const passport = copy.children(ids[0]!)[0]!;
  const ticket = copy.get(ids[1]!)!;
  expect(ticket.files).toHaveLength(1);
  await phone.context().setOffline(true);
  await caretIn(phone, 'Passport');
  await phone.keyboard.type(' and visa');
  await phone.getByRole('button', { name: 'Add bullet' }).click();
  await phone.keyboard.type('Late from the phone');
  await server.stop();
  server.builtIn = { server: HERE, app: HERE };
  await server.start();
  const laptop = await device();
  await laptop.getByRole('button', { name: 'Move to Notes' }).click();
  await synced(laptop);
  await exchange(copy, laptop, server);
  expect(copy.children(NOTES)).toEqual(ids);
  await phone.context().setOffline(false);
  await synced(phone);
  await expect(bullet(laptop, 'Passport and visa')).toBeVisible();
  await expect(bullet(laptop, 'Late from the phone')).toBeVisible();
  await expect(bullet(laptop, 'Tickets').locator('.attachment')).toContainText('train.txt');
  await phone.evaluate(() => { location.hash = '#/notes'; });
  await expect(bullet(phone, 'Passport and visa')).toBeVisible();
  await exchange(copy, laptop, server);
  expect(copy.get(passport)?.text).toBe('Passport and visa');
  expect(copy.get(ticket.id)?.files).toEqual(ticket.files);
  expect(copy.children(NOTES)).toEqual(ids);
  await laptop.getByRole('button', { name: 'Move to Notes' }).click();
  await synced(laptop);
  await exchange(copy, laptop, server);
  expect(copy.children(NOTES).map((id) => copy.get(id)?.text)).toEqual(['Trip', 'Tickets', 'Late from the phone']);
});

test('an update keeps an offline edit, its file and a draft that belongs only to this device', async ({ server, device, older }) => {
  const phone = await device();
  const previous = await app(phone);
  const hadHome = older[0] === older[3];
  if (hadHome) {
    await phone.getByRole('link', { name: 'Settings' }).click();
    await phone.getByRole('heading', { name: 'Draft recovery' }).click();
    await phone.getByRole('button', { name: 'Keep drafts on this device' }).click();
    await expect(phone.getByRole('button', { name: 'Turn off draft recovery' })).toBeVisible();
    await phone.getByRole('link', { name: 'Home' }).click();
  }
  await synced(phone);
  await phone.context().setOffline(true);
  await server.stop();
  await write(phone, 'Ferry');
  await attach(phone, 'Ferry', { name: 'ticket.txt', mimeType: 'text/plain', buffer: Buffer.from('Seat 17') });
  await expect(phone.locator('.attachment')).toContainText('ticket.txt');
  await phone.keyboard.press('ControlOrMeta+j');
  const dialog = phone.getByRole('dialog', { name: 'Quick add' });
  await dialog.getByRole('textbox').fill('Just on this phone');
  await expect(dialog).toContainText('Draft saved on this device');
  await expect.poll(async () => (await stored(phone, 'ops')).length).toBeGreaterThan(0);

  // Replace the app and server. Let the new app load, with no access to the data on the server.
  await phone.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.unregister());
  await phone.goto('about:blank');
  // Install the new bundle directly, as on Android. A service worker can make requests outside page.route.
  await phone.addInitScript(() => Reflect.deleteProperty(Navigator.prototype, 'serviceWorker'));
  let disconnected = true;
  await phone.route('**/api/**', (route) => disconnected ? route.abort() : route.continue());
  server.builtIn = { server: HERE, app: HERE };
  await server.start();
  await phone.context().setOffline(false);
  await phone.goto(`${server.url}/#/`);
  await expect(bullet(phone, 'Ferry').locator('.attachment')).toContainText('ticket.txt');
  console.log('Updated', previous, 'to', await app(phone));
  await phone.keyboard.press('ControlOrMeta+j');
  await dialog.getByRole('button', { name: 'Continue draft' }).click();
  await expect(dialog.getByRole('textbox')).toHaveValue('Just on this phone');
  const laptop = await device();
  expect(await app(phone)).toBe(await app(laptop));
  await synced(laptop);
  expect(await outlineOf(laptop)).toEqual([]);

  disconnected = false;
  await phone.reload();
  await synced(phone);
  await expect.poll(async () => (await stored(phone, 'ops')).length).toBe(0);
  await expect.poll(() => outlineOf(laptop)).toEqual(['Ferry']);
  await expect(laptop.locator('.attachment')).toContainText('ticket.txt');
  const copy = new Outline();
  await exchange(copy, laptop, server);
  expect(JSON.stringify(copy.all())).not.toContain('Just on this phone');
  const rows = [...copy.walk(hadHome ? ROOT : NOTES)];
  expect(rows.map((row) => row.text)).toEqual(['Ferry']);
  expect(rows[0]!.files).toHaveLength(1);
  const url = `${server.url}/api/files/${rows[0]!.files[0]!.hash}`;
  await expect.poll(async () => (await laptop.request.get(url)).text()).toBe('Seat 17');
  await laptop.keyboard.press('ControlOrMeta+j');
  await expect(laptop.getByRole('dialog', { name: 'Quick add' }).getByRole('textbox')).toHaveValue('');
  await expect(laptop.getByRole('button', { name: 'Continue draft' })).toHaveCount(0);
  await phone.keyboard.press('ControlOrMeta+j');
  await dialog.getByRole('button', { name: 'Continue draft' }).click();
  await expect(dialog.getByRole('textbox')).toHaveValue('Just on this phone');
});

test.describe('Google', () => {
  test.use({ age: 2 });

  test('with a server from before it, the settings have no place for it', async ({ server, device }) => {
    await server.stop();
    server.builtIn.app = HERE;
    await server.start();
    const laptop = await device();
    const asked = laptop.waitForResponse('**/api/google');
    await laptop.goto(server.url + '/#/settings');
    await part(laptop, 'Calendars');
    expect((await asked).status()).toBe(404);
    await expect(laptop.getByRole('heading', { name: 'Google' })).toHaveCount(0);
  });

  const withOldApp = test.extend({
    server: async ({ older }, use, info) => {
      info.skip(!older.length, 'The older versions could not be built');
      const today = new Date();
      await withGoogle(async (server, there) => {
        there.people = [person('Ana Souza', { birthdays: [{ date: { month: today.getMonth() + 1, day: today.getDate() } }] })];
        await use(server);
      }, older[2]);
    },
  });
  withOldApp('an app from before it shows the birthdays among the appointments, and what was just added to the calendar', async ({ device }) => {
    const phone = await device();
    await phone.evaluate(async (client) => {
      const headers = { 'x-swanflowy': '1', 'content-type': 'application/json' };
      const { address } = await (await fetch('/api/google', { method: 'POST', headers, body: JSON.stringify(client) })).json();
      location.href = address;
    }, CLIENT);
    await phone.getByRole('link', { name: 'Allow' }).click();
    await phone.getByRole('link', { name: 'Back to Swanflowy' }).click();
    await expect(phone.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await expect(phone.getByRole('heading', { name: 'Google' })).toHaveCount(0);
    // As a newer app does it on another device.
    const status = await phone.evaluate(async (at) => (await fetch('/api/google/events', {
      method: 'POST', headers: { 'x-swanflowy': '1', 'content-type': 'application/json' }, body: JSON.stringify({ id: 'a1'.repeat(16), title: 'Dentist', start: at, end: at + 60_000, zone: 'UTC' }),
    })).status, Date.now());
    expect(status).toBe(200);
    await phone.reload();
    await phone.evaluate(() => { location.hash = '#/today'; });
    await expect(phone.getByRole('list', { name: 'Appointments' })).toContainText('Ana Souza’s birthday');
    await expect(phone.getByRole('list', { name: 'Appointments' })).toContainText('Dentist');
  });
});

test.describe('tables', () => {
  test.use({ age: 2 });

  test('a deleted table and photo survive cancel, offline restore and an older server', async ({ browser, device, server }) => {
    // Make the ZIP with the app. Nothing else from the source server reaches the phone.
    const child = 'Pack a lunch @' + day(1) + ' 09:15';
    const source = new TestServer();
    const writer = await browser.newPage();
    let buffer: Buffer;
    try {
      await source.start();
      const setup = await writer.request.post(source.url + '/api/setup', {
        headers: { 'x-swanflowy': '1' }, data: { code: source.code, password: PASSWORD, device: 'Writer' },
      });
      expect(setup.ok()).toBe(true);
      await writer.goto(source.url + '/#/');
      await write(writer, 'Trip\n  ' + child + '\n  Supplies\n    Item\n      Count\n    Apples\n      9');
      await menu(writer, 'Supplies', 'Show as table');
      await menu(writer, 'Pack a lunch', 'To-do');
      await attach(writer, 'Pack a lunch', { name: 'park.png', mimeType: 'image/png', buffer: PNG });
      await expect(bullet(writer, 'Pack a lunch').locator('img')).toHaveJSProperty('naturalWidth', 10);
      await synced(writer);
      await menu(writer, 'Trip', 'Delete');
      await expectOutline(writer, '');
      await synced(writer);
      await writer.goto(source.url + '/#/settings');
      await part(writer, 'Copy and export');
      const [save] = await Promise.all([
        writer.waitForEvent('download'), writer.getByRole('button', { name: 'Save a copy' }).click(),
      ]);
      buffer = readFileSync(await save.path());
    } finally {
      await writer.close();
      await source.dispose();
    }

    await server.stop();
    server.builtIn.app = HERE;
    await server.start();
    const phone = await device(devices['Pixel 7']);
    const warning = () => expect(phone.locator('.sync')).toHaveAttribute('aria-label', /server still runs version/);
    await warning();
    await phone.goto(server.url + '/#/settings');
    await part(phone, 'Import and restore');
    await phone.getByText('Restore from a Swanflowy ZIP').click();
    await phone.context().setOffline(true);
    const dialog = phone.getByRole('dialog', { name: 'Restore this ZIP?' });
    const button = phone.getByRole('button', { name: 'Choose the copy' });
    const review = async () => {
      await choose(phone, () => button.click(), { name: 'trip.zip', mimeType: 'application/zip', buffer });
      await expect(dialog).toContainText('8 new bullets. 7 will go to Trash. 1 file in the ZIP.');
    };
    await review();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(button).toBeFocused();
    for (const store of ['nodes', 'ops', 'blobs'] as const) expect(await stored(phone, store)).toHaveLength(0);
    await review();
    await confirmCopy(phone);
    await expect(phone.locator('.toast')).toContainText('7 in Trash');
    // Pasting into the empty outline can also leave a deleted blank bullet.
    await expect.poll(async () => (await stored(phone, 'ops')).length).toBeGreaterThanOrEqual(8);
    const pending = await stored(phone, 'ops');
    await phone.context().setOffline(false);
    await phone.evaluate(() => dispatchEvent(new Event('online')));
    await warning();
    await phone.reload();
    await warning();
    expect(await stored(phone, 'ops')).toEqual(pending);
    expect(await stored(phone, 'blobs')).toHaveLength(1);

    await server.stop();
    server.builtIn.server = HERE;
    await server.start();
    await phone.reload();
    await synced(phone);
    await expect.poll(async () => (await stored(phone, 'ops')).length).toBe(0);
    const reader = await device();
    await synced(reader);
    await expectOutline(reader, '');
    await reader.goto(server.url + '/#/trash');
    await expect(reader.locator('.entry')).toHaveCount(1);
    await reader.getByRole('button', { name: 'Restore: Trip' }).click();
    await expect(reader.locator('.entry')).toHaveCount(0);
    await synced(reader);
    await reader.goto(server.url + '/#/');
    await expect(reader.locator('.cell .text')).toHaveText(['Item', 'Count', 'Apples', '9']);
    await expect(bullet(reader, 'Pack a lunch').locator('img')).toHaveJSProperty('naturalWidth', 10);
    const copy = new Outline();
    await exchange(copy, reader, server);
    const tasks = copy.all().filter((n) => n.text === child);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.kind).toBe('todo');
    expect(tasks[0]!.files).toHaveLength(1);
    const photo = await reader.request.get(server.url + '/api/files/' + tasks[0]!.files[0]!.hash);
    expect(await photo.body()).toEqual(PNG);
  });

  test('a table waits for a server that knows it, and is still there when the owner goes back to a version without tables', async ({ server, device, older }) => {
    const update = async (what: Partial<typeof server.builtIn>) => {
      await server.stop();
      Object.assign(server.builtIn, what);
      await server.start();
    };
    await update({ app: HERE });
    const laptop = await device();
    await write(laptop, 'Prices');
    await laptop.keyboard.type(' /table');
    await laptop.keyboard.press('Enter');
    await laptop.keyboard.type('Bread');
    await expect(laptop.locator('.sync')).toHaveAttribute('aria-label', /server still runs version/);
    await update({ server: HERE });
    await laptop.reload();
    await synced(laptop);
    await expect(laptop.locator('.cell .text').first()).toHaveText('Bread');

    const command = (folder: string, ...what: string[]) =>
      execFileSync(process.execPath, [join(folder, 'server/dist/server.js'), ...what], { encoding: 'utf8', env: { ...process.env, DATA_DIR: server.dir } });
    const backup = command(HERE, 'backup').match(/Wrote (.+)/)![1]!;
    expect(command(older[2]!, 'check-backup', backup)).toContain('All passed');
    await update({ server: older[2]!, app: older[2]! });
    const phone = await device();
    await phone.evaluate(() => { location.hash = '#/notes'; });
    await expect.poll(() => outlineOf(phone)).toEqual(expect.arrayContaining(['Prices', '  Bread']));
    await caretIn(phone, 'Bread');
    await phone.keyboard.type(' and milk');
    await synced(phone);
    await update({ server: HERE, app: HERE });
    await expect(async () => {
      await laptop.reload();
      await expect(laptop.locator('.cell .text').first()).toHaveText('Bread and milk', { timeout: 3000 });
    }).toPass();
  });
});

for (const [age, name] of ['the last version that is out', 'a much older version'].entries()) {
  test.describe(name, () => {
    test.use({ age });

    test('a phone and a server that are updated weeks later lose nothing', async ({ server, device }) => {
      test.slow();
      const update = async (what: Partial<typeof server.builtIn>) => {
        await server.stop();
        Object.assign(server.builtIn, what);
        await server.start();
      };
      const phone = await device();
      await write(phone, `
        Trip
          Tickets
          Passport
        Work
          Call Ana
        Old list
      `);
      await synced(phone);
      await phone.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
      await phone.context().setOffline(true);
      await caretIn(phone, 'Passport');
      await phone.keyboard.type(' and visa');
      await phone.keyboard.press('Enter');
      await phone.keyboard.type('From the phone, offline');

      // The app on the laptop is updated before the server. It syncs, or it keeps what is written until the server can take it.
      await update({ app: HERE });
      const laptop = await device();
      await laptop.getByRole('button', { name: /^(Add bullet|Start writing)$/ }).click();
      await laptop.keyboard.type('From the laptop');
      await expect(laptop.locator('.sync')).toHaveAttribute('aria-label', /^Everything is synced$|Your server still runs version/);

      // Another device puts everything there that this version knows, as soon as the app would send it.
      const o = new Outline();
      const send = () => exchange(o, laptop, server);
      const addEverything = async () => {
        await send();
        o.run(insertTrees(o, KINDS.map((kind) => ({ text: `A ${kind}`, kind, children: [] })), ROOT, o.children(ROOT).at(-1)!).drafts);
        o.run(insertTrees(o, [{ text: 'Prices', view: 'table', children: [{ text: 'Bread', children: [{ text: 'Three', children: [] }] }] }], ROOT, o.children(ROOT).at(-1)!).drafts);
        for (const list of [INBOX, IDEAS, NOTES, GOALS, VALUES, MOMENTS, PRIVATE]) o.run(addTo(o, list, [{ text: `In ${list}`, note: 'and a note', children: [] }]).drafts);
        o.run(checkIn(o, '2026-12-01', { key: 'mood', kind: 'count' }, 4));
        const [ana, passport] = ['Call Ana', 'Passport'].map((text) => [...o.walk()].find((n) => n.text === text)!.id) as [string, string];
        o.run([{ t: 'set', id: ana, f: 'priority', v: 1 }, { t: 'set', id: ana, f: 'lastDone', v: 5 }, { t: 'text', id: passport, f: 'text', base: 'Passport', v: 'New Passport' }]);
        await send();
      };
      const early = (await (await laptop.request.get(`${server.url}/api/status`)).json()).sync >= SYNC_VERSION;
      if (early) await addEverything();
      await update({ server: HERE });
      await synced(laptop);
      if (!early) await addEverything();
      o.retryRefused();
      await send();

      // The phone comes back, still with its old app, and goes on.
      await phone.reload();
      await phone.context().setOffline(false);
      await synced(phone);
      await caretIn(phone, 'Call Ana');
      await phone.keyboard.type(' again');
      await caretIn(phone, 'A quote');
      await phone.keyboard.type(', read on the phone');
      // For an old version a table is a list. It stays a table.
      await caretIn(phone, 'Three');
      await phone.keyboard.type(' euros');
      if (age) expect(await outlineOf(phone)).toEqual(expect.arrayContaining(['Prices', '  Bread', '    Three euros']));
      await synced(phone);
      const expected = [
        'Trip', '  Tickets', '  New Passport and visa', '  From the phone, offline', 'Work', '  Call Ana again', 'Old list', 'Prices',
        ...KINDS.map((kind) => (kind === 'quote' ? 'A quote, read on the phone' : `A ${kind}`)),
      ];
      const same = async () => {
        await expect.poll(async () => (await outlineOf(laptop)).filter((l) => l.trim()).sort()).toEqual([...expected, 'From the laptop', `In ${NOTES} | and a note`].sort());
        await send();
        for (const kind of KINDS) expect([...o.walk()].find((n) => n.text.startsWith(`A ${kind}`))).toMatchObject({ kind });
        expect([...o.walk()].find((n) => n.text === 'Call Ana again')).toMatchObject({ priority: 1, lastDone: 5 });
        await expect(laptop.locator('.cell .text')).toHaveText(['Bread', 'Three euros']);
        expect([...o.walk()].find((n) => n.text === 'Prices')).toMatchObject({ view: 'table' });
        const all = [...o.all()].sort((a, b) => (a.id < b.id ? -1 : 1));
        for (const page of [phone, laptop]) await expect.poll(async () => (await stored(page, 'nodes')).filter((n) => !n.purged)).toEqual(all);
      };
      await same();
      expect(await outlineOf(phone)).toEqual(expect.arrayContaining(expected));
      await phone.evaluate(() => { location.hash = '#/notes'; });
      await expect(bullet(phone, 'From the laptop')).toBeVisible();
      await expect(bullet(phone, `In ${NOTES}`)).toBeVisible();
      await phone.evaluate(() => { location.hash = '#/'; });
      await expect(bullet(phone, 'Old list')).toBeVisible();

      // At last it gets the new app, with something in it that was not sent yet.
      // Taking the route away again could leave a request waiting that is just under way.
      let isCut = true;
      await phone.route('**/api/sync', (route) => (isCut ? route.abort() : route.continue()));
      await caretIn(phone, 'Old list');
      await phone.keyboard.type(', and the last words');
      await expect.poll(async () => (await stored(phone, 'ops')).length).toBe(1);
      await phone.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.unregister(); });
      await phone.reload();
      expect(await app(phone)).toBe(await app(laptop));
      await expect(bullet(phone, 'and the last words')).toBeVisible();
      isCut = false;
      await synced(phone);
      expected[expected.indexOf('Old list')] = 'Old list, and the last words';
      await same();
    });
  });
}
