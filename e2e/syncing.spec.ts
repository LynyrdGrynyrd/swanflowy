import { devices, type Browser } from '@playwright/test';
import { parseDue } from '@swanflowy/core';
import { bullet, caretIn, day, expect, expectOutline, focusedText, menu, OPEN, outlineOf, part, PASSWORD, synced, test, write, type TestServer } from './fixtures.ts';

test('first visit: setup code, password, and signing in again', async ({ page, server }) => {
  await page.goto(server.url);
  await expect(page.getByLabel('Setup code')).toBeFocused();
  await page.getByText('Where is the setup code?').click();
  await expect(page.getByText('docker compose logs')).toBeVisible();
  await page.getByLabel('Setup code').fill('AAAA-AAAA-AAAA');
  await page.getByLabel(/password/i).fill(PASSWORD);
  await expect(page.getByLabel(/password/i)).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Show what is typed' }).click();
  await expect(page.getByLabel(/password/i)).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('alert')).toContainText('not right');
  await page.getByLabel('Setup code').fill(server.code.toLowerCase());
  await page.getByRole('button', { name: 'Start' }).click();
  await write(page, 'Secret plan');
  await synced(page);
  await page.locator('aside').getByText('Settings').click();
  await part(page, 'Signed-in devices');
  await page.getByRole('button', { name: 'Sign out here' }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.locator('.welcome')).toBeVisible();
  await page.getByLabel(/password/i).fill('wrong password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('Wrong password');
  await page.getByLabel(/password/i).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expectOutline(page, 'Secret plan');
});

test('search follows another device while the search box has focus', async ({ app, device }) => {
  await write(app, 'Trip 2048\nFlights 2049');
  await synced(app);
  const other = await device();
  await expectOutline(other, 'Trip 2048\nFlights 2049');
  const search = app.getByLabel('Search', { exact: true });
  await search.fill('2048');
  await expectOutline(app, 'Trip 2048');
  await caretIn(other, 'Trip');
  await other.keyboard.press('Backspace');
  await other.keyboard.type('9');
  await caretIn(other, 'Flights');
  await other.keyboard.press('Backspace');
  await other.keyboard.type('8');
  await synced(other);
  await expectOutline(app, 'Flights 2048');
  await expect(search).toBeFocused();
});

test('a search limited to a list stays current after the scope button takes focus', async ({ app, device }) => {
  await write(app, 'Trip\n  Flights 2049\nBills 2048');
  await synced(app);
  const other = await device();
  await expectOutline(other, 'Trip\n  Flights 2049\nBills 2048');
  await bullet(app, 'Trip').locator('.bullet').click();
  await app.getByLabel('Search', { exact: true }).fill('2048');
  await expectOutline(app, 'Bills 2048');
  const only = app.getByRole('button', { name: 'Only in Trip' });
  await only.click();
  await expectOutline(app, '');
  await caretIn(other, 'Flights');
  await other.keyboard.press('Backspace');
  await other.keyboard.type('8');
  await synced(other);
  await expectOutline(app, 'Flights 2048');
  await expect(only).toHaveAttribute('aria-pressed', 'true');
  await only.click();
  await expectOutline(app, 'Trip\n  Flights 2048\nBills 2048');
});

test('a search stays current after going to another page and back', async ({ app, device }) => {
  await write(app, 'Flights 2048\nBills 2049');
  await synced(app);
  const other = await device();
  await expectOutline(other, 'Flights 2048\nBills 2049');
  await app.getByLabel('Search', { exact: true }).fill('2048');
  await expectOutline(app, 'Flights 2048');
  await app.getByRole('link', { name: 'Today' }).click();
  await app.goBack();
  await expectOutline(app, 'Flights 2048');
  await caretIn(other, 'Bills');
  await other.keyboard.press('Backspace');
  await other.keyboard.type('8');
  await expectOutline(app, 'Flights 2048\nBills 2048');
});

test('a search catches up when a box is closed, and not while it is given a name', async ({ app, device }) => {
  await write(app, 'Shared 2048\nFlights 2049');
  await synced(app);
  const other = await device();
  await expectOutline(other, 'Shared 2048\nFlights 2049');
  await app.getByLabel('Search', { exact: true }).fill('2048');
  await expectOutline(app, 'Shared 2048');
  await app.evaluate(() => (document.activeElement as HTMLElement).blur());
  await app.keyboard.press('ControlOrMeta+/');
  await expect(app.getByRole('dialog')).toBeVisible();
  await caretIn(other, 'Flights');
  await other.keyboard.press('Backspace');
  await other.keyboard.type('8');
  await caretIn(other, 'Shared');
  await other.keyboard.type('!');
  await expect(bullet(app, 'Shared 2048!')).toBeVisible();
  await expect(bullet(app, 'Flights')).toHaveCount(0);
  await app.keyboard.press('Escape');
  await expectOutline(app, 'Shared 2048!\nFlights 2048');

  await app.getByRole('button', { name: 'Keep this search' }).click();
  const name = app.getByRole('textbox', { name: 'Name of this search' });
  await name.fill('The year');
  await app.locator('.rows').evaluate(() => (document.activeElement as HTMLElement).blur());
  for (const text of ['Flights', 'Shared']) {
    await caretIn(other, text);
    await other.keyboard.press('ControlOrMeta+Shift+Backspace');
  }
  await synced(other);
  // Long enough for the results to be looked up again.
  await app.waitForTimeout(1000);
  await expect(name).toHaveValue('The year');
});

test('a search catches up when it is kept', async ({ app, device }) => {
  await write(app, 'Shared 2048\nFlights 2049');
  await synced(app);
  const other = await device();
  await expectOutline(other, 'Shared 2048\nFlights 2049');
  await app.getByLabel('Search', { exact: true }).fill('2048');
  await expectOutline(app, 'Shared 2048');
  await app.getByRole('button', { name: 'Keep this search' }).click();
  await caretIn(other, 'Flights');
  await other.keyboard.press('Backspace');
  await other.keyboard.type('8');
  await caretIn(other, 'Shared');
  await other.keyboard.type('!');
  await expect(bullet(app, 'Shared 2048!')).toBeVisible();
  await expect(bullet(app, 'Flights')).toHaveCount(0);
  // Safari on a Mac does not give a button the focus with a click.
  await app.getByRole('button', { name: 'Keep', exact: true }).focus();
  await app.keyboard.press('Enter');
  await expect(app.getByRole('button', { name: /^Kept as/ })).toBeVisible();
  await expect(bullet(app, 'Flights 2048')).toBeVisible();
});

test('another device cannot refresh a search out from under the caret', async ({ app, device }) => {
  await write(app, 'Paris\n  Trip 2048\nFlights 2049\nShared 2048');
  await synced(app);
  const other = await device();
  await expectOutline(other, 'Paris\n  Trip 2048\nFlights 2049\nShared 2048');
  const search = app.getByLabel('Search', { exact: true });
  await search.fill('2048');
  await caretIn(app, 'Trip 2048');
  await app.keyboard.press('Backspace');
  await expectOutline(other, 'Paris\n  Trip 204\nFlights 2049\nShared 2048');
  await caretIn(other, 'Flights');
  await other.keyboard.press('Backspace');
  await other.keyboard.type('8');
  await caretIn(other, 'Shared');
  await other.keyboard.type('!');
  await synced(other);
  await expect(bullet(app, 'Shared 2048!')).toBeVisible();
  await expect.poll(() => focusedText(app)).toBe('Trip 204|');
  await app.keyboard.type('9');
  await expect.poll(() => focusedText(app)).toBe('Trip 2049|');
  await expectOutline(other, 'Paris\n  Trip 2049\nFlights 2048\nShared 2048!');
  await search.focus();
  await expectOutline(app, 'Paris\n  Trip 2049\nFlights 2048\nShared 2048!');
});

test('confirmation of a local edit leaves an active search alone', async ({ app }) => {
  await write(app, 'Trip 2048');
  await synced(app);
  const search = app.getByLabel('Search', { exact: true });
  await search.fill('2048');
  await expect(app.getByRole('status')).toContainText('1 found');
  await app.context().setOffline(true);
  await caretIn(app, 'Trip 2048');
  await app.keyboard.press('Backspace');
  await app.keyboard.type('9');
  await search.focus();
  await app.context().setOffline(false);
  await synced(app);
  // A fresh search announces a new count a second later.
  await app.waitForTimeout(1300);
  await expect(app.getByRole('status')).not.toContainText('found');
  await expectOutline(app, 'Trip 2049');
});

test('two devices see each other’s edits within a moment', async ({ app, device }) => {
  const other = await device();
  await write(app, `
    Shared
      One
  `);
  await expectOutline(other, `
    Shared
      One
  `);
  await caretIn(other, 'One');
  await other.keyboard.press('Enter');
  await other.keyboard.type('Two');
  await expectOutline(app, `
    Shared
      One
      Two
  `);
  // Both type in the same bullet at once; neither loses anything.
  await synced(app);
  await caretIn(app, 'One', 0);
  await caretIn(other, 'One');
  await Promise.all([app.keyboard.type('Left ', { delay: 40 }), other.keyboard.type(' right', { delay: 40 })]);
  for (const page of [app, other]) {
    await expect.poll(async () => (await outlineOf(page))[1]).toMatch(/Left/);
    await expect.poll(async () => (await outlineOf(page))[1]).toMatch(/right/);
  }
  expect(await outlineOf(app)).toEqual(await outlineOf(other));
});

test('works offline, starts offline, and catches up', async ({ app, device, server }) => {
  const other = await device();
  await write(app, `
    List
      Base
  `);
  await expectOutline(other, `
    List
      Base
  `);
  await synced(app);
  await app.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await app.context().setOffline(true);
  await caretIn(app, 'Base');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Written offline');
  await app.reload();
  await expectOutline(app, `
    List
      Base
      Written offline
  `);
  await expect(app.locator('.sync')).toHaveClass(/offline/);
  await caretIn(other, 'Base');
  await other.keyboard.type(' camp');
  await synced(other);
  await app.context().setOffline(false);
  for (const page of [app, other]) {
    await expectOutline(page, `
      List
        Base camp
        Written offline
    `);
  }
  await server.stop();
  await expect(app.locator('.sync')).toHaveClass(/offline/);
  await caretIn(app, 'List');
  await app.keyboard.type(' x');
  await server.start();
  await expect.poll(async () => (await outlineOf(other))[0], { timeout: 20_000 }).toBe('List x');
});

test('Empty trash only deletes what was reviewed, even when another device adds a list', async ({ app, device }) => {
  const other = await device();
  await write(app, 'Milk\nBread');
  await menu(app, 'Milk', 'Delete');
  await other.locator('aside').getByRole('link', { name: 'Trash' }).click();
  const empty = other.getByRole('button', { name: 'Empty trash' });
  await empty.click();
  await other.getByRole('button', { name: 'Really delete' }).focus();
  await menu(app, 'Bread', 'Delete');
  const items = other.getByRole('button', { name: /^Restore:/ });
  await expect(items).toHaveCount(2);
  await expect(other.getByRole('dialog').getByRole('alert')).toContainText('Review Trash again');
  await expect(other.getByRole('button', { name: 'Really delete' })).toHaveCount(0);
  await other.keyboard.press('Enter');
  await expect(items).toHaveCount(2);
  await empty.click();
  await expect(other.getByRole('dialog')).toContainText('2 items');
  await other.getByRole('button', { name: 'Really delete' }).click();
  await expect(items).toHaveCount(0);
});

test('confirming a local deletion leaves the Trash review open', async ({ app }) => {
  await write(app, 'Milk');
  await synced(app);
  const links = app.locator('aside');
  await links.getByRole('link', { name: 'Trash' }).click();
  await expect(app.getByText('The trash is empty')).toBeVisible();
  await app.goBack();
  await app.context().setOffline(true);
  await menu(app, 'Milk', 'Delete');
  await links.getByRole('link', { name: 'Trash' }).click();
  await app.getByRole('button', { name: 'Empty trash' }).click();
  await app.context().setOffline(false);
  await synced(app);
  await expect(app.getByRole('dialog')).toContainText('1 item');
  await expect(app.getByRole('button', { name: 'Really delete' })).toBeEnabled();
});

test('what was moved out of a list offline stays when another device deletes that list for good', async ({ app, device }) => {
  const other = await device();
  await write(app, `
    Trip
      Hotel
      Flight
        Seat 12A
  `);
  await synced(app);
  await expect.poll(() => outlineOf(other)).toHaveLength(4);
  await app.context().setOffline(true);
  await caretIn(app, 'Flight');
  await app.keyboard.press('Shift+Tab');
  await expectOutline(app, `
    Trip
      Hotel
    Flight
      Seat 12A
  `);
  await menu(other, 'Trip', 'Delete');
  await other.locator('aside').getByRole('link', { name: 'Trash' }).click();
  await other.getByRole('button', { name: 'Empty trash' }).click();
  await other.getByRole('button', { name: 'Really delete' }).click();
  await synced(other);
  await other.goto(app.url());
  await expectOutline(other, '');
  await app.context().setOffline(false);
  for (const page of [app, other]) {
    await expectOutline(page, `
      Flight
        Seat 12A
    `);
  }
});

test('a link to a bullet that this device does not have yet opens it when it arrives', async ({ app, device }) => {
  const other = await device();
  await other.context().setOffline(true);
  await write(app, `
    Trip
      Hotel
  `);
  await caretIn(app, 'Trip');
  await app.keyboard.press(OPEN);
  await synced(app);
  const link = new URL(app.url()).hash;
  await other.evaluate((to) => { location.hash = to; }, link);
  await expect(other.locator('.row')).toHaveCount(0);
  await other.context().setOffline(false);
  await expect(other.locator('h1')).toHaveText('Trip');
  await expectOutline(other, 'Hotel');
});

test('two tabs of one browser stay the same, also without a connection', async ({ app }) => {
  await write(app, 'One');
  await synced(app);
  const tab = await app.context().newPage();
  await tab.goto(app.url());
  await expectOutline(tab, 'One');
  await app.context().setOffline(true);
  await caretIn(app, 'One');
  await app.keyboard.type(' two');
  await expectOutline(tab, 'One two');
  await caretIn(tab, 'One');
  await tab.keyboard.press('Enter');
  await tab.keyboard.type('three');
  await expectOutline(app, `
    One two
    three
  `);
  await app.close();
  await tab.context().setOffline(false);
  await synced(tab);
  await tab.reload();
  await expectOutline(tab, `
    One two
    three
  `);
});

test('a window that opens while another one sends its words does not wait for them for ever', async ({ app }) => {
  await write(app, 'One');
  await synced(app);
  // Only this window has no connection. From outside, a test can't do that in WebKit.
  await app.evaluate(() => {
    const { fetch } = window;
    window.fetch = () => Promise.reject(new TypeError('No connection'));
    addEventListener('online', () => { window.fetch = fetch; }, { once: true, capture: true });
  });
  await caretIn(app, 'One');
  await app.keyboard.type(' two');
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /offline/i);
  const tab = await app.context().newPage();
  // It reads that these words wait, but only gets to know it a moment after the other window said that they arrived.
  await tab.addInitScript(() => {
    const arrived = new Promise<void>((done) => {
      const other = new BroadcastChannel('swanflowy');
      other.onmessage = ({ data }) => { if (data.confirmed?.length) setTimeout(done, 100); };
      Object.assign(window, { other });
    });
    const listen = IDBRequest.prototype.addEventListener as EventTarget['addEventListener'];
    IDBRequest.prototype.addEventListener = function (this: IDBRequest, type: string, fn: EventListener, options?: AddEventListenerOptions) {
      const isWaiting = type === 'success' && this.source instanceof IDBObjectStore && this.source.name === 'ops';
      listen.call(this, type, !isWaiting ? fn : (e) => {
        document.documentElement.dataset.read = 'yes';
        void arrived.then(() => fn(e));
      }, options);
    } as typeof listen;
  });
  await tab.goto(app.url());
  await expect(tab.locator('html')).toHaveAttribute('data-read', 'yes');
  await app.evaluate(() => dispatchEvent(new Event('online')));
  await synced(app);
  await expectOutline(tab, 'One two');
  await synced(tab);
  await caretIn(tab, 'One two');
  for (let i = 0; i < 3; i++) await tab.keyboard.press('Backspace');
  await tab.keyboard.type('three');
  for (const page of [app, tab]) await expectOutline(page, 'One three');
});

/** Signed in at an address without https, where browsers have no locks with which tabs could tell that they are open. */
async function overHttp(server: TestServer, browser: Browser, problems: string[]) {
  const { networkInterfaces } = await import('node:os');
  const address = Object.values(networkInterfaces()).flat().find((i) => i!.family === 'IPv4' && !i!.internal)!.address;
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(String(e.stack)));
  await page.goto(server.url.replace('localhost', address));
  expect(await page.evaluate(() => isSecureContext || 'locks' in navigator)).toBe(false);
  await page.getByLabel('Setup code').fill(server.code);
  await page.getByLabel(/password/i).fill(PASSWORD);
  await page.getByRole('button', { name: 'Start' }).click();
  await write(page, 'One');
  await synced(page);
  return page;
}

test('over plain http on the home network, two open tabs lose nothing', async ({ server, browser, problems }) => {
  const page = await overHttp(server, browser, problems);
  const tab = await page.context().newPage();
  await tab.goto(page.url());
  await expectOutline(tab, 'One');
  await caretIn(page, 'One');
  await caretIn(tab, 'One', 0);
  for (let i = 0; i < 12; i++) {
    await page.keyboard.type(`${i} `, { delay: 30 });
    if (i % 3 === 0) await tab.keyboard.type('x', { delay: 30 });
  }
  const last = 'xxxxOne0 1 2 3 4 5 6 7 8 9 10 11';
  for (const p of [page, tab]) await expect.poll(async () => (await outlineOf(p))[0]?.trim()).toBe(last);
  await page.context().close();
});

for (const how of ['stands still', 'is behind the Back button']) {
  test(`over plain http, a tab that ${how} while another one sends its words loses none after that`, async ({ server, browser, problems }) => {
    const page = await overHttp(server, browser, problems);
    await page.route('**/api/**', (route) => route.abort());
    await caretIn(page, 'One');
    await page.keyboard.type(' two');
    // What it tried to send is closed already. This is about what comes after that.
    await expect(page.locator('.sync')).toHaveAttribute('aria-label', /offline/i);
    await page.keyboard.type(' three');
    const debug = await page.context().newCDPSession(page);
    if (how === 'stands still') {
      // It stops at the question who is there. What the other tab says after that is lost.
      await debug.send('Debugger.enable');
      await debug.send('Debugger.pause');
    } else {
      // Safari keeps such a page, but tells it nothing. Chrome would load it again.
      await page.evaluate(() => {
        document.dispatchEvent(new Event('visibilitychange'));
        Object.defineProperty(MessageEvent.prototype, 'data', { value: { ops: [], confirmed: [] } });
      });
    }
    const tab = await page.context().newPage();
    await tab.goto(page.url());
    await expectOutline(tab, 'One two three');
    await synced(tab);
    if (how === 'stands still') await debug.send('Debugger.disable');
    await caretIn(page, 'One two three');
    await page.keyboard.type(' four');
    await page.unroute('**/api/**');
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await synced(page);
    for (const p of [page, tab]) await expectOutline(p, 'One two three four');
    await page.context().close();
  });
}

test('over plain http, what is typed while the page is busy is kept when another tab sends its words', async ({ server, browser, problems }) => {
  const page = await overHttp(server, browser, problems);
  const tab = await page.context().newPage();
  await tab.goto(page.url());
  await expectOutline(tab, 'One');
  await page.route('**/api/**', (route) => route.abort());
  await caretIn(page, 'One');
  await page.keyboard.type(' two');
  await expect(page.locator('.sync')).toHaveAttribute('aria-label', /offline/i);
  await page.keyboard.type(' three');
  await expectOutline(tab, 'One two three');
  // The other tab asks who is there, and is answered too late. The keys that waited come even before that question.
  const busy = page.evaluate(() => new Promise<void>((done) => setTimeout(() => {
    for (const until = Date.now() + 1500; Date.now() < until;);
    done();
  })));
  const sent = tab.waitForResponse('**/api/sync');
  await tab.evaluate(() => dispatchEvent(new Event('online')));
  const typed = page.keyboard.type(' four');
  await sent;
  await Promise.all([busy, typed]);
  await page.unroute('**/api/**');
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await synced(page);
  for (const p of [page, tab]) await expectOutline(p, 'One two three four');
  await page.context().close();
});

for (const [name, command] of [['menu', ''], ['date box', 'Date or reminder…'], ['history', 'History…']] as const) {
  test(`the ${name} of a bullet closes when another device deletes that, and Back leaves the page`, async ({ app, device }) => {
    const other = await device();
    await write(app, `
      House
        Kitchen
        Garden
    `);
    await expect.poll(() => outlineOf(other)).toHaveLength(3);
    await bullet(app, 'House').locator('> .line .bullet').click();
    await expectOutline(app, `
      Kitchen
      Garden
    `);
    if (command) await menu(app, 'Kitchen', command);
    else await bullet(app, 'Kitchen').locator('.bullet').click({ button: 'right' });
    await expect(app.locator('.veil')).toBeVisible();
    await menu(other, 'Kitchen', 'Delete');
    await expectOutline(app, 'Garden');
    await expect(app.locator('.veil')).toHaveCount(0);
    await app.goBack();
    await expectOutline(app, `
      House
        Garden
    `);
  });
}

test('the box of a to-do closes when another device deletes the list around it', async ({ app, device }) => {
  const other = await device();
  await write(app, `
    House
      Call Ana @${day(0)}
  `);
  await expect.poll(() => outlineOf(other)).toHaveLength(2);
  await app.evaluate(() => { location.hash = '#/today'; });
  await app.locator('.entry .what').click();
  await expect(app.getByRole('dialog', { name: 'To-do' })).toBeVisible();
  await menu(other, 'House', 'Delete');
  await expect(app.locator('.entry')).toHaveCount(0);
  await expect(app.locator('.veil')).toHaveCount(0);
  await app.goBack();
  await expectOutline(app, '');
});

test('the menu of an opened bullet closes when another device deletes that for good', async ({ app, device }) => {
  const other = await device();
  await write(app, 'House');
  await expectOutline(other, 'House');
  await bullet(app, 'House').locator('> .line .bullet').click();
  await app.locator('.title .more').click();
  await expect(app.getByRole('menu')).toBeVisible();
  await menu(other, 'House', 'Delete');
  await other.locator('aside').getByRole('link', { name: 'Trash' }).click();
  await other.getByRole('button', { name: 'Empty trash' }).click();
  await other.getByRole('button', { name: 'Really delete' }).click();
  await expect(app.locator('.title')).toHaveCount(0);
  await expect(app.locator('.veil')).toHaveCount(0);
});

test('a phone: touch, toolbar, long texts fit', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await write(phone, `
    Groceries
      Milk
      Some very long text that has to wrap around on the narrow screen of a phone, with averyveryveryverylongwordwithoutanyspacesinitwhatsoever
    Work
  `);
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await phone.locator('.text', { hasText: 'Work' }).tap();
  await phone.getByRole('button', { name: 'Indent', exact: true }).tap();
  await expect.poll(async () => (await outlineOf(phone)).at(-1)).toBe('  Work');
  await phone.getByRole('button', { name: 'Move up' }).tap();
  await expect.poll(async () => (await outlineOf(phone)).indexOf('  Work')).toBe(2);
  await phone.getByRole('button', { name: 'To-do' }).tap();
  await phone.getByRole('checkbox', { name: 'Work' }).tap();
  await expect.poll(async () => (await outlineOf(phone))[2]).toBe('  x Work');
  await phone.locator('.text', { hasText: 'Work' }).tap();
  await phone.getByRole('button', { name: 'Undo' }).tap();
  await expect.poll(async () => (await outlineOf(phone))[2]).toBe('  Work');
  await phone.locator('.text', { hasText: 'Milk' }).evaluate((el) => el.blur());
  await phone.getByRole('button', { name: 'Collapse' }).tap();
  await expectOutline(phone, '+ Groceries');
  await phone.getByRole('button', { name: 'Menu' }).tap();
  await phone.locator('aside').getByText('Upcoming').tap();
  await expect(phone.locator('aside')).not.toBeInViewport();
  await expect(phone.locator('.page')).toBeVisible();
});

test('phone keyboards that build words letter by letter', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  const other = await device();
  await write(phone, `
    Buy
      Later
  `);
  await expectOutline(other, `
    Buy
      Later
  `);
  const keys = await phone.context().newCDPSession(phone);
  const compose = async (word: string) => {
    for (let i = 1; i <= word.length; i++) {
      await keys.send('Input.imeSetComposition', { text: word.slice(0, i), selectionStart: i, selectionEnd: i });
    }
  };
  await caretIn(phone, 'Buy');
  await phone.keyboard.type(' ');
  await compose('**bread**');
  // Another device edits the same bullet while the word is not finished yet.
  await caretIn(other, 'Buy', 0);
  await other.keyboard.type('Go ');
  await synced(other);
  await phone.waitForTimeout(600);
  await keys.send('Input.insertText', { text: '**bread**' });
  await phone.keyboard.type(' #sh');
  await compose('op');
  await keys.send('Input.insertText', { text: 'op' });
  for (const page of [phone, other]) await expect.poll(async () => (await outlineOf(page))[0]).toBe('Go Buy **bread** #shop');

  // Enter and Backspace arrive as input events, without a key.
  const fire = (inputType: string) => phone.evaluate((inputType) =>
    document.activeElement!.dispatchEvent(new InputEvent('beforeinput', { inputType, bubbles: true, cancelable: true })), inputType);
  await caretIn(phone, 'Later');
  await fire('insertParagraph');
  await compose('Milk');
  await keys.send('Input.insertText', { text: 'Milk' });
  await expect.poll(async () => (await outlineOf(phone)).slice(1)).toEqual(['  Later', '  Milk']);
  await caretIn(phone, 'Milk', 0);
  await fire('deleteContentBackward');
  await expect.poll(async () => (await outlineOf(phone)).slice(1)).toEqual(['  LaterMilk']);

  // A phone can commit the date and the space in one word. Wait for the commit.
  await caretIn(phone, 'LaterMilk');
  await phone.keyboard.type(' @');
  await compose('friday ');
  await expect.poll(() => focusedText(phone)).toBe('LaterMilk @friday |');
  await keys.send('Input.insertText', { text: 'friday ' });
  await phone.keyboard.type('at home');
  for (const page of [phone, other]) await expect.poll(async () => (await outlineOf(page))[1]).toBe('  LaterMilk @' + parseDue('friday') + ' at home');
});

test('the page is locked down', async ({ page, server }) => {
  const answer = await page.request.get(server.url);
  const policy = answer.headers()['content-security-policy'] ?? '';
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain("frame-ancestors 'none'");
  expect((await page.request.post(`${server.url}/api/sync`, { data: {}, headers: { 'x-swanflowy': '1' } })).status()).toBe(401);
});
