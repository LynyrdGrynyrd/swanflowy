import type { Page } from '@playwright/test';
import { Outline, purge, remove, type Pending } from '@swanflowy/core';
import { caretIn, exchange, expect, expectOutline, synced, test, write } from './fixtures.ts';

const words = 'Train tickets\nPack lunch\nPassports';

async function waiting(app: Page) {
  await synced(app);
  await app.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await app.context().setOffline(true);
  await write(app, words);
}

function journal(app: Page) {
  return app.evaluate(() => new Promise<Pending[]>((resolve, reject) => {
    const open = indexedDB.open('swanflowy');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const data = open.result.transaction('ops').objectStore('ops').getAll();
      data.onerror = () => reject(data.error);
      data.onsuccess = () => resolve(data.result);
      open.result.close();
    };
  }));
}

for (const how of ['restart', 'take over', 'missed message']) test(`a second tab keeps the original note after the writer closes (${how})`, async ({ app, server }) => {
  await write(app, 'Trip');
  await synced(app);
  const other = new Outline();
  await exchange(other, app, server);
  const { id } = other.all().find((n) => n.text === 'Trip')!;
  other.run([{ t: 'text', id, f: 'note', base: '', v: 'Gate 5' }]);
  await exchange(other, app, server);
  await expectOutline(app, 'Trip | Gate 5');
  const context = app.context();
  const tab = await context.newPage();
  if (how === 'missed message') {
    await tab.goto(app.url());
    await expectOutline(tab, 'Trip | Gate 5');
    await tab.evaluate(() => {
      const fetch = window.fetch;
      window.fetch = () => Promise.reject(new TypeError('No connection'));
      addEventListener('reconnect', () => { window.fetch = fetch; dispatchEvent(new Event('online')); });
      dispatchEvent(new Event('online'));
    });
    await expect(tab.locator('.sync')).toHaveClass(/offline/);
    await app.evaluate(() => { BroadcastChannel.prototype.postMessage = () => {}; });
  }
  // The server still receives the writer's queued edit below.
  await app.evaluate(() => { window.fetch = () => Promise.reject(new TypeError('No connection')); });
  await caretIn(app, 'Trip');
  await app.keyboard.insertText(' to France');
  await expect.poll(async () => (await journal(app)).length).toBe(1);
  const { epoch, cursor } = other;
  other.run(remove(other, [id]));
  other.run(purge(other, id), { undo: false });
  await exchange(other, app, server);
  const ops = (await journal(app)).map((p) => p.op);
  const reply = await app.request.post(server.url + '/api/sync', { data: { epoch, cursor, ops }, headers: { 'x-swanflowy': '1' } });
  expect((await reply.json()).rows).toMatchObject([{ id, text: 'Trip to France', note: '' }]);

  if (how === 'missed message') await tab.evaluate(() => dispatchEvent(new Event('reconnect')));
  else await tab.goto(app.url());
  await expectOutline(tab, 'Trip to France');
  expect(await journal(tab)).toHaveLength(1);
  const keep = how !== 'restart';
  if (!keep) await tab.close();
  await app.close();
  const fresh = keep ? tab : await context.newPage();
  if (keep) await tab.evaluate(() => dispatchEvent(new Event('online')));
  else await fresh.goto(server.url + '/#/');
  await synced(fresh);
  await expectOutline(fresh, 'Trip to France | Gate 5');
  await exchange(other, fresh, server);
  expect(other.get(id)?.note).toBe('Gate 5');
});

test('a single closed tab hands over its queue without rewriting it, even after a second restart', async ({ app, device }) => {
  await waiting(app);
  const before = await journal(app);
  const owner = before[0]!.tab;
  const heldBy = (page: Page) => page.evaluate(async (tab) =>
    (await navigator.locks.query()).held?.find((lock) => lock.name === 'tab:' + tab)?.clientId, owner);
  await app.reload();
  await expectOutline(app, words);
  const first = await heldBy(app);
  expect(first).toBeTruthy();
  expect(await journal(app)).toEqual(before);

  const other = await app.context().newPage();
  await other.goto(app.url());
  await expectOutline(other, words);
  expect(await heldBy(other)).toBe(first);
  expect(await journal(other)).toEqual(before);
  await app.close();
  await other.reload();
  await expectOutline(other, words);
  const next = await heldBy(other);
  expect(next).toBeTruthy();
  expect(next).not.toBe(first);
  expect(await journal(other)).toEqual(before);

  // The old edits stay frozen. Only the new edit needs to be written before another interruption.
  await caretIn(other, 'Pack lunch');
  await other.keyboard.type(' for two');
  await other.reload();
  const edited = words.replace('lunch', 'lunch for two');
  await expectOutline(other, edited);
  await other.context().setOffline(false);
  await synced(other);
  await expectOutline(await device(), edited);
});

test('the editor waits for a multiple-owner handover to finish before accepting new words', async ({ app }) => {
  await waiting(app);
  const other = await app.context().newPage();
  await other.goto(app.url());
  await expectOutline(other, words);
  await caretIn(other, 'Passports');
  await other.keyboard.type('!');
  await other.close();
  const before = await journal(app);
  expect(new Set(before.map((entry) => entry.tab)).size).toBe(2);
  await app.addInitScript(() => {
    const { transaction } = IDBDatabase.prototype;
    IDBDatabase.prototype.transaction = function (...args) {
      const stores = typeof args[0] === 'string' ? [args[0]] : [...args[0]];
      if (sessionStorage.held || args[1] !== 'readwrite' || !stores.includes('ops')) return transaction.apply(this, args);
      sessionStorage.held = 'yes';
      // A new edit queued behind this write can be lost if the tab closes before it runs.
      const ops = transaction.call(this, 'ops', 'readwrite').objectStore('ops');
      const wait = () => {
        if (!sessionStorage.release) ops.get('unused').onsuccess = wait;
      };
      wait();
      return transaction.apply(this, args);
    };
  });
  await app.reload({ waitUntil: 'commit' });
  await app.waitForFunction(() => sessionStorage.held);
  await expect(app.locator('.rows .text[contenteditable]')).toHaveCount(0);
  await app.evaluate(() => { sessionStorage.release = 'yes'; });
  await expectOutline(app, words + '!');
  const after = await journal(app);
  expect(after).toEqual(before.map((entry) => ({ ...entry, tab: after[0]!.tab })));
});

for (const failure of ['synchronous', 'asynchronous']) {
  test(`a failed handover preserves the journal and retries (${failure} error)`, async ({ app }) => {
    await waiting(app);
    const before = await journal(app);
    expect(before.length).toBeGreaterThan(2);
    await app.addInitScript((failure) => {
      Object.defineProperty(navigator, 'locks', { value: undefined });
      const { put } = IDBObjectStore.prototype;
      let seen = 0;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name !== 'ops' || sessionStorage.release) return put.apply(this, args);
        // Keep the device unavailable until the test has read the warning. The retry clears it on success.
        if (sessionStorage.failure) throw new DOMException(sessionStorage.failure, 'QuotaExceededError');
        if (++seen !== 2) return put.apply(this, args);
        // This read waits for the failed transaction, but comes before the retry.
        const next = this.transaction.db.transaction('ops').objectStore('ops').getAll();
        next.onsuccess = () => { sessionStorage.beforeRetry = JSON.stringify(next.result); };
        if (failure === 'synchronous') {
          sessionStorage.failure = 'Out of space during handover';
          throw new DOMException(sessionStorage.failure, 'QuotaExceededError');
        }
        // The key is already in the journal. An add gives a real asynchronous ConstraintError.
        const request = this.add(...args);
        request.onerror = () => { sessionStorage.failure = request.error!.message; };
        return request;
      };
    }, failure);
    await app.reload();
    await expectOutline(app, words);
    await expect.poll(() => app.evaluate(() => sessionStorage.beforeRetry)).toBeTruthy();
    expect(await app.evaluate(() => JSON.parse(sessionStorage.beforeRetry))).toEqual(before);
    const original = await app.evaluate(() => sessionStorage.failure);
    expect(original).toBeTruthy();
    await expect(app.locator('.toast')).toContainText(original);
    await expect(app.locator('.sync')).toHaveAttribute('aria-label', /can’t save/);
    await app.evaluate(() => { sessionStorage.release = 'yes'; });
    await expect(app.locator('.sync')).not.toHaveAttribute('aria-label', /can’t save/, { timeout: 15_000 });
    await expect(app.locator('.toast', { hasText: original })).toHaveCount(0);
    const after = await journal(app);
    const tab = after[0]!.tab;
    expect(tab).not.toBe(before[0]!.tab);
    expect(after).toEqual(before.map((entry) => ({ ...entry, tab })));
    await app.reload();
    await expectOutline(app, words);
    await app.context().setOffline(false);
    await synced(app);
    expect(await journal(app)).toEqual([]);
  });
}

for (const stale of [false, true]) {
  test(`reconnecting after another tab closes rewrites only missing words (${stale ? 'older text' : 'all saved'})`, async ({ app, device }) => {
    await waiting(app);
    // The first queue is now frozen. The next edit has its own key and another owner.
    const first = await journal(app);
    await app.reload();
    await expectOutline(app, words);
    const other = await app.context().newPage();
    await other.goto(app.url());
    await expectOutline(other, words);

    if (stale) {
      // After an interruption, the same edit can have an older value on disk than in the broadcast.
      await app.evaluate(() => {
        const { put } = IDBObjectStore.prototype;
        IDBObjectStore.prototype.put = function (...args) {
          if (this.name === 'ops' && args[0].op.t === 'text') {
            args[0] = { ...args[0], op: { ...args[0].op, v: 'Train tickets' } };
          }
          return put.apply(this, args);
        };
      });
    }
    await caretIn(app, 'Train tickets');
    await app.keyboard.insertText('!');
    const latest = words.replace('tickets', 'tickets!');
    await expectOutline(other, latest);
    const before = await journal(other);
    const edited = before.find(({ tab }) => tab !== first[0]!.tab)!;
    expect(edited?.op).toMatchObject({ t: 'text', v: stale ? 'Train tickets' : 'Train tickets!' });
    await app.close();

    // The server answers the status check, then the connection goes away.
    await other.evaluate(() => {
      const { fetch } = window;
      window.fetch = (input, init) => {
        if (input !== '/api/sync') return fetch(input, init);
        sessionStorage.attempted = 'yes';
        return Promise.reject(new TypeError('No connection'));
      };
    });
    await other.context().setOffline(false);
    await other.waitForFunction(() => sessionStorage.attempted);
    await other.context().setOffline(true);
    const after = await journal(other);
    // A long ownership rewrite here can strand a new edit behind it if this tab closes too.
    expect(after.filter(({ op }) => op.op !== edited.op.op)).toEqual(first);
    expect(after.find(({ op }) => op.op === edited.op.op)?.op).toMatchObject({ v: 'Train tickets!' });
    await caretIn(other, 'Pack lunch');
    await other.keyboard.insertText(' for two');
    await other.reload();
    const final = latest.replace('lunch', 'lunch for two');
    await expectOutline(other, final);
    await other.context().setOffline(false);
    await synced(other);
    await expectOutline(await device(), final);
  });
}
