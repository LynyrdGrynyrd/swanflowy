import { appendFileSync, cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { Outline, NOTES } from '@swanflowy/core';
import { attach, bullet, caretIn, choose, exchange, expect, expectOutline, HERE, holdWrites, menu, openOutline, outlineOf, part, PASSWORD, synced, test, withFiles, write } from './fixtures.ts';

const withRoutes = test.extend({ webkitProfile: 'routes' });

const attachNotes = (app: Page, text: string, buffer = Buffer.from('hello')) => attach(app, text, { name: 'notes.txt', mimeType: 'text/plain', buffer });
/** The bullets in the database of this device. The answer waits for everything that was written before. */
const stored = (app: Page) => app.evaluate(() => new Promise<string[]>((done, fail) => {
  const open = indexedDB.open('swanflowy');
  open.onerror = () => fail(open.error);
  open.onsuccess = () => {
    const nodes = open.result.transaction('nodes').objectStore('nodes').getAll();
    nodes.onsuccess = () => { open.result.close(); done((nodes.result as { text: string }[]).map((n) => n.text)); };
  };
}));
/** Starts again from what is stored on the device, without help from the server. */
const restartOffline = async (app: Page) => {
  await app.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await app.context().setOffline(true);
  await app.reload();
};

test('typing goes on when the browser drops the storage', async ({ app, device, server }) => {
  const other = await device();
  await write(app, `
    Shopping
      Milk
  `);
  await synced(app);
  const cdp = await app.context().newCDPSession(app);
  await cdp.send('Storage.clearDataForOrigin', { origin: server.url, storageTypes: 'indexeddb' });
  await caretIn(app, 'Shopping');
  await app.keyboard.type(' list for Ana', { delay: 20 });
  const all = `
    Shopping list for Ana
      Milk
  `;
  await expectOutline(app, all);
  await expectOutline(other, all);
  await synced(app);
  await restartOffline(app);
  await expectOutline(app, all);
});

test('nobody is bothered when it does so once more while all is written again', async ({ app, server, problems }) => {
  await write(app, 'First');
  await synced(app);
  await app.evaluate(() => {
    const { transaction } = IDBDatabase.prototype;
    let isFirst = true;
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = transaction.apply(this, args);
      // An ordinary edit is written with options.
      if (args[1] === 'readwrite' && !args[2] && isFirst) {
        isFirst = false;
        queueMicrotask(() => tx.abort());
      }
      return tx;
    };
  });
  const cdp = await app.context().newCDPSession(app);
  await cdp.send('Storage.clearDataForOrigin', { origin: server.url, storageTypes: 'indexeddb' });
  await app.keyboard.type(' and last', { delay: 20 });
  await synced(app);
  await restartOffline(app);
  await expectOutline(app, 'First and last');
  expect(problems).toEqual([]);
});

test('an interrupted check for pending uploads leaves the next sync working', async ({ app, device }) => {
  await synced(app);
  await app.evaluate(() => {
    const { getAllKeys } = IDBIndex.prototype;
    IDBIndex.prototype.getAllKeys = function (...args) {
      const request = getAllKeys.apply(this, args);
      if (this.objectStore.name === 'blobs' && this.name === 'upload') {
        IDBIndex.prototype.getAllKeys = getAllKeys;
        const tx = this.objectStore.transaction;
        tx.addEventListener('abort', () => { sessionStorage.interrupted = 'yes'; });
        queueMicrotask(() => tx.abort());
      }
      return request;
    };
  });
  await write(app, 'First');
  await app.waitForFunction(() => sessionStorage.interrupted);
  await app.keyboard.type(' and last');
  await synced(app);
  await expectOutline(await device(), 'First and last');
});

withFiles('attachments get back to a server that lost them, also when the app is closed right then', async ({ app, server }) => {
  const [data, copy] = [server.dir, `${server.dir}-copy`];
  const uploaded = () => (existsSync(join(data, 'files')) ? readdirSync(join(data, 'files')).length : 0);
  await write(app, 'Photos');
  await synced(app);
  await server.stop();
  cpSync(data, copy, { recursive: true });
  await server.start();
  await attachNotes(app, 'Photos');
  await expect.poll(uploaded, { timeout: 20_000 }).toBe(1);
  await synced(app);
  await server.stop();
  // An older copy of the data folder is put back. The app hears of it, and gets no further than that.
  rmSync(data, { recursive: true });
  cpSync(copy, data, { recursive: true });
  rmSync(copy, { recursive: true });
  await app.evaluate(() => {
    const nothing = { value: () => {} };
    const never: ReturnType<IDBObjectStore['openCursor']> = Object.create(IDBRequest.prototype, { addEventListener: nothing, removeEventListener: nothing });
    IDBObjectStore.prototype.openCursor = () => never;
  });
  await expect(app.locator('.sync')).toHaveClass(/offline/);
  await server.start();
  await synced(app);
  expect(uploaded()).toBe(0);
  await app.reload();
  await expect.poll(uploaded).toBe(1);
});

test('nothing is missing on the device after writing to it failed for a while', async ({ app, device, problems }) => {
  const other = await device();
  await write(app, 'First');
  await synced(app);
  await app.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    const w = window as unknown as { mend: () => void };
    w.mend = () => (IDBObjectStore.prototype.put = put);
    IDBObjectStore.prototype.put = () => { throw new DOMException('The disk is full', 'QuotaExceededError'); };
  });
  await app.keyboard.press('Enter');
  await app.keyboard.type('Second');
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /can’t save your edits: The disk is full/);
  // It still reaches the server, and what others write still arrives.
  await expectOutline(other, `
    First
    Second
  `);
  await caretIn(other, 'Second');
  await other.keyboard.press('Enter');
  await other.keyboard.type('Third');
  const all = `
    First
    Second
    Third
  `;
  await expectOutline(app, all);
  await app.evaluate(() => (window as unknown as { mend: () => void }).mend());
  await synced(app);
  await restartOffline(app);
  await expectOutline(app, all);
  expect(problems).toEqual([]);
});

test('a full device with no error message warns before losing an offline edit', async ({ app, device }) => {
  const other = await device();
  await write(app, 'Train');
  await synced(app);
  await app.context().setOffline(true);
  await app.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    (window as unknown as { mend: () => void }).mend = () => { IDBObjectStore.prototype.put = put; };
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'ops') throw new DOMException('', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await caretIn(app, 'Train');
  await app.keyboard.insertText(' tickets');
  const status = app.locator('.sync');
  await expect(status).toHaveAttribute('aria-label', /can’t save your edits: Storage is full/);
  await expect(app.locator('.toast')).toContainText('Keep this page open');
  const protectedEdit = () => app.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })));
  expect(await protectedEdit()).toBe(true);
  await app.evaluate(() => (window as unknown as { mend: () => void }).mend());
  await expect(status).toHaveAttribute('aria-label', /edits are kept here/, { timeout: 15_000 });
  expect(await protectedEdit()).toBe(false);
  await expect(app.locator('.toast', { hasText: 'Storage is full' })).toHaveCount(0);
  await app.context().setOffline(false);
  await expectOutline(other, 'Train tickets');
  await synced(app);
  await app.reload();
  await expectOutline(app, 'Train tickets');
});

for (const failure of ['canceled', 'out of space', 'rejected asynchronously']) {
  withFiles(`a large import leaves nothing behind when ${failure} during saving`, async ({ app, server }) => {
    await write(app, 'Here already');
    await synced(app);
    const other = await app.context().newPage();
    await other.goto(app.url());
    await expectOutline(other, 'Here already');
    await app.goto(`${server.url}/#/settings`);
    await part(app, 'Import and restore');
    await app.getByText('From WorkFlowy').click();
    await app.evaluate((failure) => {
      const { put } = IDBObjectStore.prototype;
      let queued = 0;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name !== 'ops') return put.apply(this, args);
        if (failure !== 'canceled' && sessionStorage.queued) {
          IDBObjectStore.prototype.put = put;
          if (failure === 'rejected asynchronously') {
            put.apply(this, args);
            return this.add(args[0]); // duplicate key
          }
          throw new DOMException('', 'QuotaExceededError');
        }
        const request = put.apply(this, args);
        // Interrupt the write between batches, before a Playwright click could get there.
        if (++queued === 1) request.addEventListener('success', () => {
          sessionStorage.queued = String(queued);
          const check = this.transaction.db.transaction('ops').objectStore('ops').count();
          check.onsuccess = () => { sessionStorage.saved = String(check.result); };
          if (failure === 'canceled') document.querySelectorAll('button').forEach((b) => { if (b.textContent === 'Cancel import') b.click(); });
        });
        return request;
      };
    }, failure);
    const count = 2500;
    const file = failure === 'canceled'
      ? { name: 'maps.txt', mimeType: 'text/plain', buffer: Buffer.from('Map\n'.repeat(count)) }
      : { name: 'maps.opml', mimeType: 'text/xml', buffer: Buffer.from('<opml><body>' + '<outline text="Map"/>'.repeat(count) + '</body></opml>') };
    const button = app.getByRole('button', { name: 'Import OPML or text' });
    await choose(app, () => button.click(), file);
    await app.waitForFunction(() => sessionStorage.queued);
    expect(await app.evaluate(() => Number(sessionStorage.queued))).toBeLessThan(count);
    await expect.poll(() => app.evaluate(() => sessionStorage.saved)).toBe('0');
    await expect(button).toBeEnabled();
    await expectOutline(other, 'Here already');
    if (failure !== 'out of space') {
      await app.goto(`${server.url}/#/`);
      await expectOutline(app, 'Here already');
      await app.reload();
      await expectOutline(app, 'Here already');
    } else {
      await expect(app.locator('.toast')).toContainText('Storage is full');
      await choose(app, () => button.click(), file);
      await expect(app.locator('.toast')).toContainText('Imported');
      await synced(app);
      const copy = new Outline();
      await exchange(copy, app, server);
      const imported = copy.children(NOTES).filter((id) => copy.get(id)?.text === 'Imported from maps.opml');
      expect(imported).toHaveLength(1);
      expect(copy.children(imported[0]!)).toHaveLength(count);
    }
  });
}

for (const failure of ['synchronous', 'asynchronous']) {
  test(`a failed quick add leaves no partial list on disk before retrying (${failure} error)`, async ({ app }) => {
    await app.getByRole('link', { name: 'Inbox' }).click();
    // Create the inbox before testing the transaction that adds the three rows.
    await write(app, 'Already here');
    await synced(app);
    await app.context().setOffline(true);
    await app.evaluate((failure) => {
      const { put } = IDBObjectStore.prototype;
      let first: unknown;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name !== 'ops') return put.apply(this, args);
        if (!first) {
          first = args[0];
          return put.apply(this, args);
        }
        IDBObjectStore.prototype.put = put;
        const check = this.transaction.db.transaction('ops').objectStore('ops').count();
        check.onsuccess = () => { sessionStorage.beforeRetry = String(check.result); };
        if (failure === 'synchronous') throw new DOMException('No room for the list', 'QuotaExceededError');
        return this.add(first); // duplicate key
      };
    }, failure);
    const field = app.getByRole('dialog', { name: 'Quick add' }).getByRole('textbox');
    await app.keyboard.press('ControlOrMeta+j');
    const list = 'Train tickets\nPack lunch\nPassports';
    await field.fill(list);
    await field.press('Enter');
    await expectOutline(app, list + '\nAlready here');
    await expect.poll(() => app.evaluate(() => sessionStorage.beforeRetry)).toBe('0');
    await expect(app.locator('.sync')).not.toHaveAttribute('aria-label', /can’t save/);
    await app.context().setOffline(false);
    await app.reload();
    await synced(app);
    await expectOutline(app, list + '\nAlready here');
  });
}

test('a failed row write cannot mark an edit as saved and then forget it on reload', async ({ app, device }) => {
  await write(app, 'Train tickets\nLunch');
  await synced(app);
  const other = await device();
  await expectOutline(other, 'Train tickets\nLunch');
  await app.context().setOffline(true);
  await caretIn(other, 'Train tickets');
  await other.keyboard.insertText(' for two');
  await caretIn(other, 'Lunch');
  await other.keyboard.insertText(' at noon');
  await synced(other);
  await app.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    // Keep the fault in place until the warning is read. A successful retry clears it.
    (window as unknown as { mend: () => void }).mend = () => { IDBObjectStore.prototype.put = put; };
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'nodes' && args[0].text === 'Lunch at noon') {
        throw new DOMException('No room for lunch', 'QuotaExceededError');
      }
      return put.apply(this, args);
    };
  });
  await app.context().setOffline(false);
  const all = 'Train tickets for two\nLunch at noon';
  await expectOutline(app, all);
  await expect(app.locator('.toast')).toContainText('No room for lunch');
  await app.evaluate(() => (window as unknown as { mend: () => void }).mend());
  await synced(app);
  await app.reload();
  await synced(app);
  await expectOutline(app, all);
});

async function withoutMessages(app: Page) {
  await app.context().addInitScript(() => { Reflect.deleteProperty(globalThis, 'BroadcastChannel'); });
  await app.reload();
  await synced(app);
  expect(await app.evaluate(() => 'BroadcastChannel' in globalThis)).toBe(false);
}

withRoutes('Sign out here asks for confirmation even when the devices arrive mid-click', async ({ app, device }) => {
  await device();
  await app.bringToFront();
  let release!: () => void;
  const waiting = new Promise<void>((done) => { release = done; });
  await app.route('**/api/sessions', async (route) => {
    const response = await route.fetch();
    await waiting;
    await route.fulfill({ response });
  });
  await app.getByRole('link', { name: 'Settings' }).click();
  await part(app, 'Signed-in devices');
  await expect(app.getByText('One moment…')).toBeVisible();
  await app.getByRole('button', { name: 'Sign out here' }).hover();
  await app.mouse.down();
  release();
  await expect(app.getByText('(this one)')).toBeVisible();
  await app.mouse.up();
  await expect(app.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(app.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  await expect(app.getByRole('button', { name: 'Sign out on Test' })).toBeVisible();
});

withRoutes('signing out on a narrow screen shows what is still offline in large text', async ({ app }) => {
  await synced(app);
  await app.route('**/api/**', (route) => route.abort());
  await write(app, 'Lunch');
  await app.getByRole('link', { name: 'Settings' }).click();
  await part(app, 'Appearance');
  await app.getByRole('radio', { name: 'Extra large' }).click();
  await app.setViewportSize({ width: 320, height: 640 });
  await part(app, 'Signed-in devices');
  await expect(app.getByText('This shows when the server can be reached.')).toBeVisible();
  await app.getByRole('button', { name: 'Sign out here' }).click();
  const confirm = app.getByRole('button', { name: /Sign out and lose .*unsynced edit/ });
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await app.getByRole('button', { name: 'Cancel' }).click();
  await expect(app.getByRole('button', { name: 'Sign out here' })).toBeVisible();
});

async function signOutWithTwoTabs(app: Page, messages = true) {
  if (!messages) await withoutMessages(app);
  const all = `
    One
    Two
    Three
  `;
  await write(app, all);
  await synced(app);
  const second = await app.context().newPage();
  await openOutline(second, app.url());
  await expectOutline(second, all);
  await synced(second);
  // From a page that was closed, when there was no room to store it since.
  await second.evaluate(() => localStorage.setItem('swanflowy.left.closed', '[]'));
  await app.locator('aside').getByText('Settings').click();
  await part(app, 'Signed-in devices');
  expect(await app.evaluate(() => localStorage.getItem('swanflowy.recent'))).toBeTruthy();
  if (!messages) await app.evaluate(() => localStorage.removeItem('swanflowy.recent'));
  await app.getByRole('button', { name: 'Sign out here' }).click();
  await app.getByRole('button', { name: 'Sign out', exact: true }).click();
  for (const page of [app, second]) await expect(page.locator('.welcome')).toBeVisible();
  expect(await second.evaluate(() => localStorage.getItem('swanflowy.recent'))).toBeNull();
  expect(await second.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('swanflowy.left.')))).toEqual([]);
  expect(await second.evaluate(() => new Promise((done, fail) => {
    const open = indexedDB.open('swanflowy');
    open.onerror = fail;
    open.onsuccess = () => {
      const count = open.result.transaction('nodes').objectStore('nodes').count();
      count.onsuccess = () => { open.result.close(); done(count.result); };
    };
  }))).toBe(0);
  await second.getByLabel(/password/i).fill(PASSWORD);
  await second.getByRole('button', { name: 'Sign in' }).click();
  await expectOutline(second, all);
  return second;
}

test('signing out reaches a second tab even without tab messages or recent places', async ({ app }) => {
  await signOutWithTwoTabs(app, false);
});

test('signing out empties the device, also with another tab open', async ({ app }) => {
  const second = await signOutWithTwoTabs(app);
  await caretIn(second, 'Two');
  await second.keyboard.type(' and a half');
  await synced(second);
  await restartOffline(second);
  await expectOutline(second, `
    One
    Two and a half
    Three
  `);
});

for (const where of ['on the disk', 'beside a slow disk']) withRoutes(`a closed tab can have saved more words under the same edit number ${where}`, async ({ app, server }) => {
  await write(app, 'Train');
  await synced(app);
  const owner = await app.context().newPage();
  await owner.goto(app.url());
  await synced(owner);
  await app.context().route('**/api/sync', (r) => r.abort());
  if (where !== 'on the disk') await holdWrites(owner);
  await caretIn(owner, 'Train');
  await owner.evaluate(() => {
    const send = BroadcastChannel.prototype.postMessage;
    let edits = 0;
    BroadcastChannel.prototype.postMessage = function (data) {
      if (this.name === 'swanflowy' && data.ops?.length && ++edits === 2) return;
      send.call(this, data);
    };
    document.execCommand('insertText', false, ' tickets');
    document.execCommand('insertText', false, ' for two');
  });
  await expectOutline(owner, 'Train tickets for two');
  await expectOutline(app, 'Train tickets');
  await expect(owner.locator('.sync')).toHaveClass(/offline/);
  await owner.close();
  await app.context().unroute('**/api/sync');
  await app.locator('.sync').click();
  await synced(app);
  const copy = new Outline();
  await exchange(copy, app, server);
  expect(copy.all().map((n) => n.text).sort()).toEqual(['Notes', 'Train tickets for two']);
  await app.reload();
  await expectOutline(app, 'Train tickets for two');
});

withRoutes('without locks or messages, more typing survives a second tab sending the earlier words', async ({ app, server }) => {
  await app.context().addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { value: undefined });
    Reflect.deleteProperty(globalThis, 'BroadcastChannel');
  });
  await app.reload();
  await synced(app);
  await write(app, 'Train');
  await synced(app);
  const owner = await app.context().newPage();
  // The outline takes its clock at startup. Keep the gap between keystrokes short.
  await owner.clock.setFixedTime(new Date());
  await owner.goto(app.url());
  await synced(owner);

  // No request can freeze the owner's next edit. The other tab cannot tell it is still open.
  let release!: () => void;
  const waiting = new Promise<void>((done) => { release = done; });
  await owner.route('**/api/sync', async (route) => {
    await waiting;
    await route.continue();
  });
  const started = owner.waitForRequest('**/api/sync');
  await owner.locator('.sync').click();
  await started;
  try {
    await caretIn(owner, 'Train');
    await owner.keyboard.insertText(' tickets');
    await expectOutline(owner, 'Train tickets');
    await app.locator('.sync').click();
    await expectOutline(app, 'Train tickets');
    await synced(app);
    await owner.keyboard.insertText(' for two');
    await expectOutline(owner, 'Train tickets for two');
  } finally {
    release();
  }
  await synced(owner);
  const copy = new Outline();
  await exchange(copy, app, server);
  expect(copy.all().map((n) => n.text).sort()).toEqual(['Notes', 'Train tickets for two']);
});

withRoutes('sync takes over a known edit when the writer closes during the request', async ({ app, server }) => {
  await write(app, 'Train');
  await synced(app);
  const owner = await app.context().newPage();
  await owner.goto(app.url());
  await synced(owner);
  await owner.route('**/api/sync', (route) => route.abort());
  await caretIn(owner, 'Train');
  await owner.keyboard.insertText(' tickets');
  await expectOutline(app, 'Train tickets');
  await expect(owner.locator('.sync')).toHaveClass(/offline/);

  let release!: () => void;
  const waiting = new Promise<void>((done) => { release = done; });
  await app.route('**/api/sync', async (route) => {
    await waiting;
    await route.continue();
  });
  const started = app.waitForRequest('**/api/sync');
  await app.locator('.sync').click();
  await started;
  await owner.close();
  release();
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', 'Everything is synced');
  const copy = new Outline();
  await exchange(copy, app, server);
  expect(copy.all().map((n) => n.text).sort()).toEqual(['Notes', 'Train tickets']);
});

async function importMap(other: Page) {
  await other.getByRole('link', { name: 'Settings' }).click();
  await part(other, 'Import and restore');
  await other.getByText('From WorkFlowy').click();
  const button = other.getByRole('button', { name: 'Import OPML or text' });
  await choose(other, () => button.click(), { name: 'maps.txt', mimeType: 'text/plain', buffer: Buffer.from('Hill') });
}

async function pauseAfterSave(other: Page) {
  // The journal is committed but the other tab hasn't had a turn to broadcast yet.
  await other.evaluate(() => {
    navigator.locks.query = async () => {
      sessionStorage.saved = 'yes';
      return new Promise<LockManagerSnapshot>(() => {});
    };
  });
  await importMap(other);
  await other.waitForFunction(() => sessionStorage.saved);
}

for (const stillOpen of [false, true]) {
  withRoutes(`sync finds a saved import before its tab could tell the others (${stillOpen ? 'still open' : 'closed'})`, async ({ app, server }) => {
    await synced(app);
    const owner = await app.context().newPage();
    await owner.goto(app.url());
    await synced(owner);
    await pauseAfterSave(owner);
    if (!stillOpen) await owner.close();

    const badge = app.locator('.sync');
    const update = async () => {
      const response = app.waitForResponse('**/api/sync');
      await badge.click();
      await response;
    };
    await update();
    if (stillOpen) {
      // While that tab owns the write, this tab may show it but must not send it.
      await expect(badge).toHaveAttribute('aria-label', 'Saving…');
      const before = new Outline();
      await exchange(before, app, server);
      expect(before.size).toBe(0);
      await owner.close();
      await update();
    }
    await synced(app);
    const copy = new Outline();
    await exchange(copy, app, server);
    expect(copy.all().map((node) => node.text).sort()).toEqual(['Hill', 'Imported from maps.txt', 'Notes']);
    await expectOutline(app, 'Imported from maps.txt\n  Hill');
  });
}

withRoutes('sync accounts for a closed tab that finished importing while a reply was in flight', async ({ app, server }) => {
  await synced(app);
  const owner = await app.context().newPage();
  await owner.goto(app.url());
  await synced(owner);
  let release!: () => void;
  const waiting = new Promise<void>((done) => { release = done; });
  await app.route('**/api/sync', async (route) => {
    await waiting;
    await route.continue();
  });
  const started = app.waitForRequest('**/api/sync');
  await app.locator('.sync').click();
  await started;
  await pauseAfterSave(owner);
  await owner.close();
  release();
  await expect(app.locator('.toast')).toContainText('Everything is synced');
  const copy = new Outline();
  await exchange(copy, app, server);
  expect(copy.all().map((node) => node.text).sort()).toEqual(['Hill', 'Imported from maps.txt', 'Notes']);
});

withRoutes('a failed tab notification leaves one undoable import on both tabs', async ({ app }) => {
  await synced(app);
  const other = await app.context().newPage();
  await other.goto(app.url());
  await synced(other);
  await app.context().route('**/api/sync', (route) => route.abort());
  await app.evaluate(() => {
    const send = BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = function (data) {
      if (this.name === 'swanflowy' && data.ops?.length) {
        BroadcastChannel.prototype.postMessage = send;
        throw new DOMException('Tab delivery failed', 'DataCloneError');
      }
      send.call(this, data);
    };
  });
  await importMap(app);
  await expect(app.locator('.toast')).toContainText('Imported 1');
  await expectOutline(other, 'Imported from maps.txt\n  Hill');
  await app.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expectOutline(other, '');
  await app.context().unroute('**/api/sync');
  await app.locator('.sync').click();
  await synced(app);
  await other.reload();
  await expectOutline(other, '');
});

async function expectKeptCopy(app: Page) {
  await expect(app.getByRole('alert')).toContainText('kept the copy in this browser');
  // The account is signed out. Reloading before this form arrives can cancel its script in Firefox.
  await expect(app.getByLabel('Password', { exact: true })).toBeVisible();
}

withRoutes('sign-out keeps a file saved before its tab could announce the import', async ({ app }) => {
  await synced(app);
  const other = await app.context().newPage();
  await other.goto(app.url());
  await synced(other);
  await app.getByRole('link', { name: 'Settings' }).click();
  await part(app, 'Signed-in devices');
  await app.getByRole('button', { name: 'Sign out here' }).click();
  await pauseAfterSave(other);
  await app.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expectKeptCopy(app);
  await other.close();
  await app.reload();
  await app.locator('aside').getByRole('link', { name: 'Notes' }).click();
  await expectOutline(app, 'Imported from maps.txt\n  Hill');
});

for (const messages of [true, false]) {
  withRoutes(`a slow sign-out keeps new work that another tab saved after confirmation${messages ? '' : ' without tab messages'}`, async ({ app }) => {
    if (!messages) await withoutMessages(app);
    await write(app, 'Lunch');
    await synced(app);
    const other = await app.context().newPage();
    await other.goto(app.url());
    await synced(other);
    await app.getByRole('link', { name: 'Settings' }).click();
    await part(app, 'Signed-in devices');
    let release!: () => void;
    const waiting = new Promise<void>((done) => { release = done; });
    await app.route('**/api/logout', async (route) => {
      await waiting;
      await route.continue();
    });
    // Nothing new reaches the server until the owner signs in again.
    await other.route('**/api/sync', (route) => route.abort());
    const started = app.waitForRequest('**/api/logout');
    await app.getByRole('button', { name: 'Sign out here' }).click();
    await app.getByRole('button', { name: 'Sign out', exact: true }).click();
    await started;
    // Clearing recent places alone must not stop another tab from saving.
    if (!messages) await app.evaluate(() => localStorage.removeItem('swanflowy.recent'));
    await caretIn(other, 'Lunch');
    const saving = other.waitForRequest('**/api/sync');
    await other.keyboard.insertText(' for two');
    await saving;
    if (messages) await expect(app.getByRole('button', { name: /lose 1 unsynced edit/ })).toBeVisible();
    release();
    await expectKeptCopy(app);
    await other.close();
    await app.reload();
    await app.locator('aside').getByRole('link', { name: 'Notes' }).click();
    await expectOutline(app, 'Lunch for two');
    await app.getByLabel(/password/i).fill(PASSWORD);
    await app.getByRole('button', { name: 'Sign in', exact: true }).click();
    await synced(app);
    await expectOutline(app, 'Lunch for two');
  });
}

/** Firefox writes an error when a page goes while a font is on its way, as right after another start. */
async function restart(app: Page) {
  await app.evaluate(() => document.fonts.ready.then(() => undefined));
  await app.reload();
}

withRoutes('words that wait for a slow disk are still there when the page goes away', async ({ app, device }) => {
  const other = await device();
  await write(app, 'Known');
  await synced(app);
  await app.route('**/api/sync', (r) => r.abort());
  await holdWrites(app);
  await caretIn(app, 'Known');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Waiting');
  await expectOutline(app, 'Known\nWaiting');
  // The app asks before it goes, where the browser lets it. Playwright answers at once that it may.
  await app.reload();
  await expectOutline(app, 'Known\nWaiting');
  await restart(app);
  await expectOutline(app, 'Known\nWaiting');
  expect(await outlineOf(other)).toEqual(['Known']);
  await app.unroute('**/api/sync');
  await app.locator('.sync').click();
  await synced(app);
  for (const page of [app, other]) await expectOutline(page, 'Known\nWaiting');
});

/** A bullet that is on the screen, but neither on the device nor on the server. */
async function unstored(app: Page, text: string) {
  await app.route('**/api/sync', (r) => r.abort());
  await holdWrites(app);
  await caretIn(app, 'Known');
  await app.keyboard.press('Enter');
  await app.keyboard.type(text);
  await expect(bullet(app, text)).toBeVisible();
}
const show = (app: Page, state: 'hidden' | 'visible') => app.evaluate((state) => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}, state);
/** How many pages left words behind that are not stored yet. */
const left = (app: Page) => app.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('swanflowy.left.')).length);

withRoutes('two tabs that go away together both leave their last words', async ({ app, device }) => {
  const other = await device();
  await write(app, 'Known');
  await synced(app);
  const second = await app.context().newPage();
  await second.goto(app.url());
  await synced(second);
  await unstored(app, 'First');
  await unstored(second, 'Second');
  const url = app.url();
  await Promise.all([app, second].map((page) => page.goto('about:blank')));
  await app.goto(url);
  await expect.poll(async () => (await outlineOf(app)).sort()).toEqual(['First', 'Known', 'Second']);
  await app.unroute('**/api/sync');
  await app.locator('.sync').click();
  await synced(app);
  for (const page of [app, other]) await expect.poll(async () => (await outlineOf(page)).sort()).toEqual(['First', 'Known', 'Second']);
  await expect.poll(() => left(app)).toBe(0);
});

withRoutes('words that only the server got before the page went away come once, and do not come back later', async ({ app, device }) => {
  const other = await device();
  await write(app, 'Known');
  await synced(app);
  await unstored(app, 'Milk');
  await app.unroute('**/api/sync');
  await app.route('**/api/sync', async (r) => { await r.fetch(); await r.abort(); });
  await app.locator('.sync').click();
  await expectOutline(other, 'Known\nMilk');
  await app.reload();
  await expectOutline(app, 'Known\nMilk');
  // One can be on its way.
  await app.unrouteAll({ behavior: 'wait' });
  await app.locator('.sync').click();
  await synced(app);
  await expect.poll(() => left(app)).toBe(0);
  await caretIn(other, 'Milk', 0);
  await other.keyboard.type('Oat ');
  for (const page of [app, other]) await expectOutline(page, 'Known\nOat Milk');
  await app.route('**/api/sync', (r) => r.abort());
  await app.reload();
  await expectOutline(app, 'Known\nOat Milk');
});

withRoutes('what a page left behind goes when the server has it', async ({ app }) => {
  await write(app, 'Known');
  await synced(app);
  await app.route('**/api/sync', (r) => r.abort());
  await caretIn(app, 'Known');
  await app.keyboard.type(' better');
  // Its page can go right after the database had it, and before it could tidy up.
  await expect.poll(() => app.evaluate(() => new Promise<number>((done, fail) => {
    const open = indexedDB.open('swanflowy');
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const ops = open.result.transaction('ops').objectStore('ops').getAll();
      ops.onsuccess = () => {
        open.result.close();
        if (ops.result.length) localStorage.setItem('swanflowy.left.closed', sessionStorage.kept = JSON.stringify(ops.result));
        done(ops.result.length);
      };
    };
  }))).toBe(1);
  await app.unroute('**/api/sync');
  await app.locator('.sync').click();
  await synced(app);
  expect(await left(app)).toBe(0);

  // Another tab can hear just now, while this page starts, that the server has it.
  await caretIn(app, 'Known better');
  for (const _ of ' better') await app.keyboard.press('Backspace');
  await expectOutline(app, 'Known');
  await synced(app);
  await app.addInitScript(() => {
    localStorage.setItem('swanflowy.left.closed', sessionStorage.kept);
    const { getAll } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.getAll = function (...args) {
      localStorage.removeItem('swanflowy.left.closed');
      return getAll.apply(this, args);
    };
  });
  await app.route('**/api/sync', (r) => r.abort());
  await app.reload();
  await expectOutline(app, 'Known');
});

withRoutes('the last words show and sync when there is no room to store them', async ({ app, device }) => {
  const other = await device();
  await write(app, 'Known');
  await synced(app);
  await unstored(app, 'Waiting');
  await app.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'ops') throw new DOMException('Disk full', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  for (let i = 0; i < 2; i++) {
    await restart(app);
    await expectOutline(app, 'Known\nWaiting');
    expect(await left(app)).toBeGreaterThan(0);
  }
  await app.unroute('**/api/sync');
  await app.locator('.sync').click();
  await expectOutline(other, 'Known\nWaiting');
  await expect.poll(() => left(app)).toBe(0);
});

withRoutes('signing out keeps the last words of a tab that nobody heard of', async ({ app }) => {
  await write(app, 'Known');
  await synced(app);
  const second = await app.context().newPage();
  await second.goto(app.url());
  await synced(second);
  await second.evaluate(() => { BroadcastChannel.prototype.postMessage = () => {}; });
  await unstored(second, 'Waiting');
  await second.goto('about:blank');
  await app.getByRole('link', { name: 'Settings' }).click();
  await part(app, 'Signed-in devices');
  await app.getByRole('button', { name: 'Sign out here' }).click();
  await app.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expectKeptCopy(app);
  await app.reload();
  await app.locator('aside').getByRole('link', { name: 'Notes' }).click();
  await expectOutline(app, 'Known\nWaiting');
});

withRoutes('a page that comes back with the Back button and the one that took its words over do not disturb each other', async ({ app, device }) => {
  const other = await device();
  // Without locks a page is taken for closed when it does not answer. One behind the Back button does not, and hears nothing.
  await app.context().addInitScript(() => {
    Reflect.deleteProperty(Navigator.prototype, 'locks');
    const { postMessage } = BroadcastChannel.prototype;
    BroadcastChannel.prototype.postMessage = function (data) { if (!sessionStorage.asleep) postMessage.call(this, data); };
    const on = Object.getOwnPropertyDescriptor(BroadcastChannel.prototype, 'onmessage')!;
    Object.defineProperty(BroadcastChannel.prototype, 'onmessage', {
      ...on, set(hear: (e: MessageEvent) => void) { on.set!.call(this, (e: MessageEvent) => sessionStorage.asleep || hear(e)); },
    });
  });
  await app.reload();
  await write(app, 'Known');
  await synced(app);
  await app.route('**/api/sync', (r) => r.abort());
  await app.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'ops' && !sessionStorage.release) throw new DOMException('Disk full', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await caretIn(app, 'Known');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Milk');
  await expectOutline(app, 'Known\nMilk');
  await show(app, 'hidden');
  expect(await left(app)).toBe(1);
  await app.evaluate(() => {
    dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    sessionStorage.asleep = '1';
  });
  const next = await app.context().newPage();
  await next.goto(app.url());
  await expectOutline(next, 'Known\nMilk');
  await caretIn(next, 'Milk', 0);
  await next.keyboard.type('Oat ');
  await expectOutline(other, 'Known\nOat Milk');
  // It comes back, and goes away again before it can hear that the other one has seen to its words.
  await expect.poll(() => left(app)).toBe(0);
  await show(app, 'visible');
  await show(app, 'hidden');
  expect(await left(app)).toBe(0);
  await app.evaluate(() => {
    sessionStorage.release = '1';
    delete sessionStorage.asleep;
    dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  await caretIn(app, 'Milk');
  await app.keyboard.type(' and tea');
  await app.unroute('**/api/sync');
  await show(app, 'visible');
  for (const page of [app, next, other]) await expectOutline(page, 'Known\nOat Milk and tea');
  await expect.poll(() => left(app)).toBe(0);
});

withRoutes('words that another tab got to the server are not left behind', async ({ app }) => {
  await write(app, 'Known');
  await synced(app);
  const second = await app.context().newPage();
  await second.goto(app.url());
  await synced(second);
  await second.evaluate(() => {
    const ids: string[] = [];
    const channel = new BroadcastChannel('swanflowy');
    channel.onmessage = ({ data }) => { for (const p of data.ops ?? []) ids.push(p.op.op); };
    Object.assign(window, { confirm: () => { channel.postMessage({ ops: [], confirmed: ids }); return ids.length; } });
  });
  await unstored(app, 'Milk');
  const heard = app.evaluate(() => new Promise<void>((done) => {
    new BroadcastChannel('swanflowy').onmessage = ({ data }) => { if (data.confirmed?.length) setTimeout(done); };
  }));
  expect(await second.evaluate(() => (window as unknown as { confirm: () => number }).confirm())).toBeGreaterThan(0);
  await heard;
  await show(app, 'hidden');
  expect(await left(app)).toBe(0);
});

withRoutes('an edit that the server refused is kept as it is now, and not as it was when the page got out of sight', async ({ app }) => {
  await write(app, 'Known');
  await synced(app);
  await app.route('**/api/sync', async (route) => {
    const body = route.request().postDataJSON() as { ops: { op: string }[] };
    const refused = body.ops.map((o) => o.op);
    const response = await route.fetch({ postData: { ...body, ops: [] } });
    await route.fulfill({ json: { ...await response.json(), refused, acked: refused } });
  });
  await holdWrites(app);
  await caretIn(app, 'Known');
  const answer = app.waitForResponse('**/api/sync');
  await app.keyboard.insertText(' one');
  await answer;
  // The app says that it was refused only when it can read the database again.
  await app.waitForTimeout(100);
  await show(app, 'hidden');
  expect(await left(app)).toBe(1);
  await app.evaluate(() => { sessionStorage.release = '1'; });
  await expect.poll(() => left(app)).toBe(0);
  await app.evaluate(() => { delete sessionStorage.release; });
  await holdWrites(app);
  await app.keyboard.insertText(' two');
  await expectOutline(app, 'Known one two');
  await app.reload();
  await expectOutline(app, 'Known one two');
  // The reload can show the saved words while a sync response is still on its way.
  await app.unrouteAll({ behavior: 'wait' });
});

withRoutes('edits wait for a server that is too old, and those it does not accept stay here', async ({ app, device }) => {
  const other = await device();
  await write(app, 'Known');
  await synced(app);
  // The server has it, but this one will not be asked for it again.
  await expect.poll(async () => (await stored(app)).sort()).toEqual(['Known', 'Notes']);
  await app.route('**/api/status', (r) => r.fulfill({ json: { app: 'swanflowy', version: '0.1.0', setUp: true, signedIn: true } }));
  await app.reload();
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /server still runs version 0\.1\.0/);
  await caretIn(app, 'Known');
  await app.keyboard.press('Enter');
  await app.keyboard.insertText('Waiting');
  await expectOutline(app, 'Known\nWaiting');
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /edits? waiting/);
  expect(await outlineOf(other)).toEqual(['Known']);
  // Install the refusal before allowing the status check to pass. A retry can start between the two calls.
  let knows = false;
  await app.route('**/api/sync', async (route) => {
    const body = route.request().postDataJSON() as { ops: { op: string }[] };
    const refused = knows ? [] : body.ops.map((o) => o.op);
    const response = await route.fetch({ postData: { ...body, ops: knows ? body.ops : [] } });
    const answer = (await response.json()) as { acked: string[] };
    await route.fulfill({ json: { ...answer, refused, acked: [...answer.acked, ...refused] } });
  });
  await app.unroute('**/api/status');
  await app.reload();
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /did not accept \d edit.*kept on this device/);
  expect(await outlineOf(other)).toEqual(['Known']);
  await expectOutline(app, `
    Known
    Waiting
  `);
  knows = true;
  await app.reload();
  await expectOutline(other, `
    Known
    Waiting
  `);
  await synced(app);
});

withRoutes('an attachment that the server did not take is not lost by signing out unawares', async ({ app }) => {
  await write(app, 'Photos');
  await synced(app);
  await app.route('**/api/files/*', (r) => r.fulfill({ status: 413, json: { error: 'Files can be up to 1 MB' } }));
  await attachNotes(app, 'Photos');
  await expect(app.locator('.attachment')).toContainText('notes.txt');
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /1 attachment is only on this device so far\. It is too large/);
  await app.locator('aside').getByText('Settings').click();
  await part(app, 'Signed-in devices');
  await app.getByRole('button', { name: 'Sign out here' }).click();
  await expect(app.getByRole('button', { name: 'Sign out and lose 1 attachment' })).toBeVisible();
  // It also knows right after it was opened without a connection.
  await app.route('**/api/sync', (r) => r.abort());
  await app.reload();
  await part(app, 'Signed-in devices');
  await app.getByRole('button', { name: 'Sign out here' }).click();
  await expect(app.getByRole('button', { name: 'Sign out and lose 1 attachment' })).toBeVisible();
});

withRoutes('an attachment that arrives during a slow upload goes next without another edit', async ({ app }) => {
  await write(app, 'Photos');
  await synced(app);
  let release!: () => void;
  const waiting = new Promise<void>((done) => { release = done; });
  const sent: string[] = [];
  await app.route('**/api/files/*', async (route) => {
    sent.push(route.request().url());
    if (sent.length === 1) await waiting;
    await route.continue();
  });
  await attachNotes(app, 'Photos');
  await expect.poll(() => sent.length).toBe(1);
  await attachNotes(app, 'Photos', Buffer.from('another'));
  await expect(app.locator('.attachment')).toHaveCount(2);
  // Both references reached the server while the first file was still in flight.
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /2 attachments are only/);
  release();
  await expect.poll(() => sent.length).toBe(2);
  await synced(app);
  expect(await Promise.all(sent.map(async (url) => (await app.request.get(url)).text()))).toEqual(['hello', 'another']);
});

withRoutes('an attachment that was sent before a restore is still sent to the restored server', async ({ app }) => {
  await write(app, 'Photos');
  await synced(app);
  // Record a rewrite of the blob backing the upload while the first request is in flight.
  await app.evaluate(() => {
    const { update } = IDBCursor.prototype;
    IDBCursor.prototype.update = function (value) {
      if (this.source.name === 'blobs' && this instanceof IDBCursorWithValue && this.value.upload && value.upload) {
        sessionStorage.rewroteUpload = 'yes';
      }
      return update.call(this, value);
    };
  });
  let release!: () => void;
  const waiting = new Promise<void>((done) => { release = done; });
  const sent: string[] = [];
  await app.route('**/api/files/*', async (route) => {
    sent.push(route.request().url());
    if (sent.length > 1) return route.continue();
    await waiting;
    await route.fulfill({ status: 200 });
  });
  // The replacement has a different epoch and no files, just as after restoring an old backup.
  let restored = false;
  await app.route('**/api/sync', async (route) => {
    const request = route.request().postDataJSON();
    if (!sent.length) return route.continue();
    if (request.epoch !== 'restored') return route.fulfill({
      json: { reset: true, epoch: 'restored', cursor: 0, rows: [], acked: [], refused: [], more: false },
    });
    const reply = await route.fetch({ postData: { ...request, epoch: null } });
    await route.fulfill({ json: { ...await reply.json(), epoch: 'restored' } });
    restored = true;
  });
  await attachNotes(app, 'Photos');
  await expect.poll(() => restored).toBe(true);
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /1 attachment is only/);
  release();
  await expect.poll(() => sent.length).toBe(2);
  await synced(app);
  expect(sent[1]).toBe(sent[0]);
  expect(await (await app.request.get(sent[1]!)).text()).toBe('hello');
  expect(await app.evaluate(() => sessionStorage.rewroteUpload)).toBeUndefined();
});

withRoutes('an attachment that is still offline in another tab is counted before signing out', async ({ app, browserName }) => {
  await write(app, 'Photos');
  await synced(app);
  const other = await app.context().newPage();
  await other.goto(app.url());
  await synced(other);
  await other.getByRole('link', { name: 'Settings' }).click();
  await part(other, 'Signed-in devices');
  // Playwright's offline mode in WebKit also prevents reading local files. Disconnect both tabs from the server.
  if (browserName === 'webkit') await app.context().route('**/api/**', (route) => route.abort());
  else await app.context().setOffline(true);
  await attachNotes(app, 'Photos');
  await expect(app.locator('.attachment')).toContainText('notes.txt');
  await other.getByRole('button', { name: 'Sign out here' }).click();
  const confirm = other.getByRole('button', { name: /Sign out and lose/ });
  await expect(confirm).toContainText('1 attachment');
  await expect(other.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await attachNotes(app, 'Photos', Buffer.from('one more'));
  await expect(app.locator('.attachment')).toHaveCount(2);
  await confirm.click();
  await expect(confirm).toContainText('2 attachments');
  await expect(other.locator('.toast')).toContainText('Check again before signing out');
});

withRoutes('an attachment that the server refuses does not hold up the others', async ({ app }) => {
  await write(app, 'Photos');
  await synced(app);
  let first = '';
  await app.route('**/api/files/*', (r) => (r.request().url() === (first ||= r.request().url()) ? r.fulfill({ status: 403, json: { error: 'Not today' } }) : r.fallback()));
  await attachNotes(app, 'Photos');
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /1 attachment/);
  const others = Promise.all([app.waitForResponse((r) => r.url().includes('/api/files/') && r.ok()), attachNotes(app, 'Photos', Buffer.from('another'))]);
  await others;
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /1 attachment is only on this device so far\. Your server did not accept it\. Not today/);
  await expect(app.locator('.sync')).toHaveClass(/error/);
});

withFiles('cutting and pasting a bullet moves its attachments too', async ({ app }) => {
  await write(app, `
    Invoice
    Archive
  `);
  await attachNotes(app, 'Invoice');
  await expect(app.locator('.attachment')).toContainText('notes.txt');
  await caretIn(app, 'Invoice');
  await app.keyboard.press('Escape');
  await app.keyboard.press('ControlOrMeta+x');
  await expectOutline(app, 'Archive');
  await caretIn(app, 'Archive');
  await app.keyboard.press('ControlOrMeta+v');
  await expectOutline(app, `
    Archive
    Invoice
  `);
  await expect(bullet(app, 'Invoice').locator('.attachment')).toContainText('notes.txt');
});

test('Backspace does not empty a bullet that is mirrored elsewhere', async ({ app }) => {
  await write(app, `
    Above
    Recipe
    Kitchen
  `);
  await menu(app, 'Recipe', 'Mirror');
  await app.keyboard.type('Kitchen');
  await app.keyboard.press('Enter');
  const before = await outlineOf(app);
  await caretIn(app, 'Recipe', 0);
  await app.keyboard.press('Backspace');
  await app.waitForTimeout(200);
  expect(await outlineOf(app)).toEqual(before);
});

test('choosing a date keeps what another device types meanwhile', async ({ app, device }) => {
  await write(app, 'Dentist @2030-01-03');
  await app.keyboard.press('Escape');
  await app.keyboard.press('Escape');
  await synced(app);
  const other = await device();
  await bullet(app, 'Dentist').locator('.date').click();
  await caretIn(other, 'Dentist', 0);
  await other.keyboard.type('Call the ');
  await expect.poll(async () => (await outlineOf(app))[0]).toMatch(/^Call the Dentist/);
  await app.getByLabel('Type a date').fill('5 jan 2030');
  await app.keyboard.press('Enter');
  await expect.poll(async () => (await outlineOf(other))[0]?.trim()).toBe('Call the Dentist @2030-01-05');
});

test('an earlier version of a bullet can be put back', async ({ app }) => {
  await write(app, 'Call Ana about the trip to Rome');
  await synced(app);
  await caretIn(app, 'Call Ana');
  await app.keyboard.press('ControlOrMeta+a');
  await app.keyboard.type('Call Ben');
  await menu(app, 'Call Ben', 'History…');
  const history = app.getByRole('dialog', { name: 'History' });
  await expect(history.locator('section p')).toHaveText(['Call Ana about the trip to Rome']);
  await expect(history.locator('mark')).toHaveText(['Ana about the trip to Rome']);
  await history.getByRole('button', { name: 'Restore' }).click();
  await expect(history).toHaveCount(0);
  await expectOutline(app, 'Call Ana about the trip to Rome');
  await synced(app);
  await app.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expectOutline(app, 'Call Ben');
  await menu(app, 'Call Ben', 'History…');
  await expect(history.locator('section')).toHaveCount(1);
  await history.getByRole('button', { name: 'Keep both' }).click();
  await expectOutline(app, 'Call Ben\n  Call Ana about the trip to Rome');
  await app.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expectOutline(app, 'Call Ben');
  await synced(app);
  await app.context().setOffline(true);
  await menu(app, 'Call Ben', 'History…');
  await expect(history).toContainText('Can’t reach the server');
});

test('a new version: Reload is only for the tab in which it is pressed, and it is offered again', async ({ app, server }) => {
  await app.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await app.clock.install();
  await app.reload();
  await app.waitForSelector('.outline');
  const other = await app.context().newPage();
  await other.goto(`${server.url}/#/today`);
  await expect(other.locator('.page h1')).toHaveText('Today');
  const box = (page: Page) => page.getByRole('dialog', { name: 'Quick add' });
  // A page that has just appeared may not listen to keys yet.
  await expect(async () => {
    await other.keyboard.press('ControlOrMeta+j');
    await expect(box(other)).toBeVisible({ timeout: 500 });
  }).toPass();
  await box(other).getByRole('textbox').fill('A longer thought');
  const next = mkdtempSync(join(tmpdir(), 'swanflowy-next-'));
  try {
    cpSync(join(HERE, 'app/dist'), join(next, 'app/dist'), { recursive: true });
    appendFileSync(join(next, 'app/dist/sw.js'), '\n// The next version.');
    await server.stop();
    server.builtIn.app = next;
    await server.start();
    const offer = (page: Page) => page.locator('.toast', { hasText: 'A new version is ready' });
    await app.clock.fastForward('01:00:00');
    await expect(offer(app)).toBeVisible();
    await expect(offer(other)).toBeVisible();

    // While the update is waiting, another hour should offer the same worker.
    await app.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      const update = registration.update.bind(registration);
      registration.update = () => {
        document.body.dataset.checkedAgain = 'yes';
        return update();
      };
    });

    // Another message takes its place, for as long as that is there.
    await app.keyboard.press('ControlOrMeta+j');
    await box(app).getByRole('textbox').fill('Buy milk');
    await app.keyboard.press('Enter');
    await expect(app.locator('.toast')).toContainText('Added to Inbox');
    await app.clock.fastForward('10:00');
    // The offer may be back right away, when the browser was still busy with the new version.
    await expect(app.locator('.toast', { hasText: 'Added to Inbox' })).toHaveCount(0);
    await app.clock.fastForward('01:00:00');
    await expect(offer(app)).toBeVisible();

    expect(await app.evaluate(() => document.body.dataset.checkedAgain)).toBeUndefined();
    for (const page of [app, other]) await page.evaluate(() => { document.body.dataset.old = 'yes'; });
    const isOld = (page: Page) => page.locator('body[data-old]');
    await offer(app).getByRole('button', { name: 'Reload' }).click();
    await expect(isOld(app)).toHaveCount(0);
    await expect(app.locator('.outline')).toBeVisible();
    await expect(box(other).getByRole('textbox')).toHaveValue('A longer thought');
    await expect(isOld(other)).toHaveCount(1);
    await box(other).getByRole('button', { name: 'Add', exact: true }).click();
    await expect(other.locator('.toast')).toContainText('Added to Inbox');
    await expect(app.locator('aside').getByRole('link', { name: 'Inbox' })).toContainText('2');
  } finally {
    rmSync(next, { recursive: true, force: true });
  }
});
