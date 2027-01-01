import { createHash } from 'node:crypto';
import type { Page } from '@playwright/test';
import { blankNode, Outline, ROOT, type Node, type SyncRequest } from '@swanflowy/core';
import { makeZip } from '../app/test/make-zip.ts';
import { bullet, caretIn, choose, confirmCopy, exchange, expect, expectOutline, menu, outlineOf, part, synced, test, type TestServer, withFiles, write } from './fixtures.ts';

async function openCopies(page: Page, server: TestServer) {
  await page.goto(server.url + '/#/settings');
  await part(page, 'Import and restore');
  await page.getByText('Restore from a Swanflowy ZIP').click();
  await synced(page);
}

async function reviewCopy(page: Page, nodes: Node[], files: Record<string, string> = {}) {
  const buffer = makeZip({ 'swanflowy.json': JSON.stringify({ app: 'swanflowy', copy: 1, nodes }), ...files });
  await choose(page, () => page.getByRole('button', { name: 'Choose the copy' }).click(), { name: 'trip.zip', mimeType: 'application/zip', buffer });
  return page.getByRole('dialog', { name: 'Restore this ZIP?' });
}

const storedFiles = (page: Page) => page.evaluate(() => new Promise<number>((resolve, reject) => {
  const open = indexedDB.open('swanflowy');
  open.onerror = reject;
  open.onsuccess = () => {
    const count = open.result.transaction('blobs').objectStore('blobs').count();
    count.onerror = reject;
    count.onsuccess = () => { open.result.close(); resolve(count.result); };
  };
}));

const attachment = (text: string) => ({ id: text, hash: createHash('sha256').update(text).digest('hex'), name: text + '.txt', type: 'text/plain', size: text.length });
const ticket = attachment('ticket');
const ticketZip = { [`files/${ticket.hash}/ticket.txt`]: 'ticket' };
const oldTrip = () => [
  blankNode('trip', ROOT, 'a0', { text: 'Old trip', deleted: Date.now() }),
  blankNode('train', 'trip', 'a0', { text: 'Train times', files: [ticket] }),
];

test('Enter between two equally positioned bullets stays there on a second device', async ({ app, server, device }) => {
  const source = new Outline();
  source.run(['Bravo', 'Alpha'].map((id) => ({ t: 'create', id, node: blankNode(id, ROOT, 'a0', { text: id }) })));
  await exchange(source, app, server);
  await app.reload();
  await expectOutline(app, 'Alpha\nBravo');
  await caretIn(app, 'Alpha');
  await app.keyboard.press('Enter');
  await app.keyboard.insertText('Middle');
  await expectOutline(app, 'Alpha\nMiddle\nBravo');
  await synced(app);
  const reader = await device();
  await expectOutline(reader, 'Alpha\nMiddle\nBravo');
});

withFiles('cancel a copy or restore it and undo just the new visible bullets', async ({ app, server }) => {
  await openCopies(app, server);
  const nodes = [...oldTrip(), blankNode('book', ROOT, 'a1', { text: 'Book hotel' })];
  const dialog = await reviewCopy(app, nodes, ticketZip);
  await expect(dialog).toContainText('3 new bullets. 2 will go to Trash. 1 file in the ZIP.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(app.getByRole('button', { name: 'Choose the copy' })).toBeFocused();
  expect(await storedFiles(app)).toBe(0);
  const other = new Outline();
  await exchange(other, app, server);
  expect(other.all()).toHaveLength(0);
  await reviewCopy(app, nodes, ticketZip);
  await confirmCopy(app);
  await expectOutline(app, 'Book hotel');
  await expect(app.getByRole('heading', { name: 'Notes', level: 1 })).toBeFocused();
  await synced(app);
  await app.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expectOutline(app, '');
  await synced(app);
  await exchange(other, app, server);
  expect(other.get('book')?.deleted).toEqual(expect.any(Number));
  expect(other.get('train')?.deleted).toBeNull();
  expect(other.isDeleted('train')).toBe(true);
});

withFiles('a ZIP with only deleted lists opens Trash and another device can restore the list and its file', async ({ server, device }) => {
  const app = await device({ viewport: { width: 320, height: 640 } });
  await openCopies(app, server);
  const dialog = await reviewCopy(app, oldTrip(), ticketZip);
  await expect(dialog).toContainText('2 new bullets will go to Trash');
  await confirmCopy(app);
  await expect(app.locator('.toast')).toContainText('2 in Trash');
  await expect(app.locator('.toast').getByRole('button', { name: 'Undo' })).toHaveCount(0);
  await expect(app.getByRole('heading', { name: 'Trash' })).toBeVisible();
  const details = app.locator('.entry .what small');
  await expect(details).toContainText('1 inside');
  expect(await details.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await app.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await synced(app);
  const other = await device();
  await synced(other);
  await expectOutline(other, '');
  await other.goto(server.url + '/#/trash');
  await expect(other.locator('.entry')).toHaveCount(1);
  await other.getByRole('button', { name: 'Restore: Old trip' }).click();
  await synced(other);
  await other.goto(server.url + '/#/');
  await expectOutline(other, 'Old trip\n  Train times');
  await expect(bullet(other, 'Train times')).toContainText('ticket.txt');
  expect(await (await other.request.get(server.url + '/api/files/' + ticket.hash)).text()).toBe('ticket');
});

for (const action of ['checking again', 'reloading']) {
  withFiles('a shared file stays missing after removing one attachment and ' + action, async ({ app, server }) => {
    const names = ['hotel.txt', 'train.txt'];
    const nodes = names.map((name, i) => blankNode('trip' + i, ROOT, 'a' + i, {
      text: i ? 'Train' : 'Hotel', files: [{ ...ticket, id: 'receipt' + i, name }],
    }));
    await openCopies(app, server);
    await reviewCopy(app, nodes);
    await confirmCopy(app);
    const warning = app.locator('.banner[role=alert]');
    const status = app.locator('.sync');
    const check = () => warning.getByRole('button', { name: 'Check files again' }).click();
    await expect(warning).toContainText(/(hotel|train)\.txt/);
    await expect(status).toHaveAttribute('aria-label', /1 file still missing/);
    const initial = await warning.innerText();
    const removed = names.find((name) => initial.includes(name))!;
    const kept = names.find((name) => name !== removed)!;
    const remove = (name: string) => app.getByRole('button', { name: 'Remove ' + name });
    await remove(removed).click();
    await expect(remove(removed)).toHaveCount(0);
    if (action === 'checking again') await check();
    else await app.reload();
    await expect(remove(kept)).toBeVisible();
    expect((await app.request.get(server.url + '/api/files/' + ticket.hash)).status()).toBe(404);
    await expect(warning).toContainText(kept);
    await expect(status).toHaveAttribute('aria-label', /1 file still missing/);
    if (action === 'checking again') await expect(app.locator('.toast')).toContainText('still missing');
    await remove(kept).click();
    await check();
    await expect(warning).toHaveCount(0);
    await synced(app);
  });
}

const withRoutes = test.extend({ webkitProfile: 'routes' });
withRoutes('an offline ZIP restore respects a deletion that only the other device knows about', async ({ app, server, device, browserName }) => {
  await write(app, 'Trip');
  await synced(app);
  const source = new Outline();
  await exchange(source, app, server);
  const trip = source.all().find((n) => n.text === 'Trip')!;
  const other = await device();
  await expectOutline(other, 'Trip');
  await openCopies(app, server);
  // WebKit's offline switch also prevents reading a local ZIP.
  if (browserName === 'webkit') await app.route('**/api/**', (route) => route.abort());
  else await app.context().setOffline(true);
  await menu(other, 'Trip', 'Delete');
  await synced(other);
  await reviewCopy(app, [trip, blankNode('train', trip.id, 'a0', { text: 'Train times' })]);
  await confirmCopy(app);
  await expectOutline(app, 'Trip\n  Train times');
  if (browserName === 'webkit') await app.unroute('**/api/**');
  else await app.context().setOffline(false);
  await synced(app);
  await expectOutline(app, '');
  const reader = new Outline();
  await exchange(reader, other, server);
  expect(reader.trash().map((n) => n.id)).toEqual([trip.id]);
  expect(reader.get('train')).toMatchObject({ parent: trip.id, text: 'Train times', deleted: null });
});

withRoutes('a ZIP review stays open when the server confirms what is already on screen', async ({ app, server }) => {
  await synced(app);
  let release!: () => void;
  const gate = new Promise<void>((done) => { release = done; });
  const sent = app.waitForRequest((r) => r.url().endsWith('/api/sync') && r.postDataJSON().ops.length > 0);
  await app.route('**/api/sync', async (route) => {
    const response = await route.fetch();
    if (route.request().postDataJSON().ops.length) await gate;
    await route.fulfill({ response });
  });
  try {
    await write(app, 'Mine');
    await sent;
    await app.goto(server.url + '/#/settings');
    await part(app, 'Import and restore');
    await app.getByText('Restore from a Swanflowy ZIP').click();
    const dialog = await reviewCopy(app, [blankNode('hotel', ROOT, 'a1', { text: 'Hotel' })]);
    await expect(dialog).toBeVisible();
  } finally {
    release();
  }
  await synced(app);
  await confirmCopy(app);
  await synced(app);
  await expect.poll(async () => (await outlineOf(app)).sort()).toEqual(['Hotel', 'Mine']);
});

test('a server downgrade during a ZIP restore keeps the edits queued until the upgrade', async ({ app, server }) => {
  await openCopies(app, server);
  // Change servers after the first version check. Intercept before the service worker can take over the page.
  const older = await app.evaluateHandle(() => {
    const { fetch } = window;
    const rejected: string[] = [];
    window.fetch = async (url, init) => {
      if (url === '/api/status') return Response.json({ app: 'swanflowy', version: '0.19.3', sync: 5, setUp: true, signedIn: true });
      if (url !== '/api/sync') return fetch(url, init);
      const data: SyncRequest = JSON.parse(String(init?.body));
      const response = await fetch(url, { ...init, body: JSON.stringify({ ...data, ops: [] }) });
      const refused = data.ops.map((op) => op.op);
      for (const op of data.ops) if (op.t === 'restore') rejected.push(op.id);
      return Response.json({ ...await response.json(), acked: refused, refused });
    };
    return { rejected, upgrade: () => { window.fetch = fetch; } };
  });
  await reviewCopy(app, [blankNode('trip', ROOT, 'a0', { text: 'Trip' })]);
  await confirmCopy(app);
  await expect.poll(() => older.evaluate((s) => s.rejected)).toEqual(['trip']);
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /server still runs version 0\.19\.3/);
  await expectOutline(app, 'Trip');
  const reader = new Outline();
  await exchange(reader, app, server);
  expect(reader.all()).toHaveLength(0);
  await older.evaluate((s) => {
    s.upgrade();
    dispatchEvent(new Event('online'));
  });
  await synced(app);
  await exchange(reader, app, server);
  expect(reader.get('trip')?.text).toBe('Trip');
  expect(reader.all()).toHaveLength(1);
});

withFiles('an edit from another device invalidates a ZIP review before it can write files', async ({ app, server, device }) => {
  const other = await device();
  await openCopies(app, server);
  const dialog = await reviewCopy(app, oldTrip(), ticketZip);
  await expect(dialog).toBeVisible();
  await write(other, 'New work');
  await synced(other);
  await expect(dialog.getByRole('alert')).toContainText('The outline changed');
  await expect(dialog.getByRole('button', { name: 'Restore from ZIP' })).toHaveCount(0);
  await app.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(app.getByRole('button', { name: 'Choose the copy' })).toBeFocused();
  expect(await storedFiles(app)).toBe(0);
  await app.goto(server.url + '/#/');
  await expectOutline(app, 'New work');
});

withFiles('a failed second file leaves no ZIP bullets or uploads behind', async ({ app, server }) => {
  const map = attachment('map');
  const nodes = [blankNode('trip', ROOT, 'a0', { text: 'Trip', files: [ticket, map] })];
  await openCopies(app, server);
  await reviewCopy(app, nodes, { ...ticketZip, [`files/${map.hash}/map.txt`]: 'map' });
  await app.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    let files = 0;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === 'blobs' && ++files === 2) throw new DOMException('Storage is full', 'QuotaExceededError');
      return put.call(this, value, key);
    };
  });
  await confirmCopy(app);
  await expect(app.locator('.toast')).toContainText('Storage is full');
  expect(await storedFiles(app)).toBe(0);
  await app.goto(server.url + '/#/');
  await expectOutline(app, '');
  expect((await app.request.get(server.url + '/api/files/' + ticket.hash)).status()).toBe(404);
});

for (const step of ['writing the edits', 'writing the warning', 'committing the files']) {
  withRoutes('restart a ZIP restore interrupted while ' + step, async ({ app, server, device }) => {
    const map = attachment('map');
    const nodes = [blankNode('trip', ROOT, 'a0', { text: 'Trip', files: [ticket, map] })];
    const warning = app.locator('.banner[role=alert]');
    const uploads: string[] = [];
    const edits = new Set<string>();
    app.on('request', (r) => {
      if (r.method() === 'PUT') uploads.push(r.url());
      if (r.url().endsWith('/api/sync')) for (const op of r.postDataJSON().ops) edits.add(op.op);
    });
    await openCopies(app, server);
    await reviewCopy(app, nodes, ticketZip);
    await app.route('**/api/sync', (route) => route.abort());
    await app.evaluate((step) => {
      const committed = step === 'committing the files';
      const { transaction } = IDBDatabase.prototype;
      let interrupted: IDBTransaction;
      IDBDatabase.prototype.transaction = function (...args) {
        const tx = transaction.apply(this, args);
        // Stop before the app can observe the result and start another transaction.
        tx.addEventListener(committed ? 'complete' : 'abort', (event) => {
          if (tx !== interrupted) return;
          event.stopImmediatePropagation();
          sessionStorage.interrupted = 'yes';
        });
        return tx;
      };
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        const request = put.call(this, value, key);
        if (committed ? this.name === 'blobs' : step === 'writing the edits' ? value.op?.t === 'restore' : key === 'missingAfterRestore') {
          IDBObjectStore.prototype.put = put;
          interrupted = this.transaction;
          if (!committed) interrupted.abort();
        }
        return request;
      };
    }, step);
    await confirmCopy(app);
    await expect.poll(() => app.evaluate(() => sessionStorage.interrupted)).toBe('yes');
    await app.reload();
    await app.goto(server.url + '/#/');
    await app.waitForSelector('.outline');
    const committed = step === 'committing the files';
    expect(await storedFiles(app)).toBe(committed ? 1 : 0);
    await expectOutline(app, committed ? 'Trip' : '');
    if (committed) await expect(warning).toContainText('map.txt');
    else await expect(warning).toHaveCount(0);
    if (!committed) expect(uploads).toEqual([]);

    await app.unroute('**/api/sync');
    await app.evaluate(() => dispatchEvent(new Event('online')));
    if (committed) {
      // A server that claims it has the file cannot clear a warning without the actual bytes.
      await app.route('**/api/files/' + map.hash, (r) => r.fulfill({ status: 200, body: 'bad' }));
      await warning.getByRole('button', { name: 'Use another ZIP' }).click();
    } else await openCopies(app, server);
    const dialog = await reviewCopy(app, nodes, ticketZip);
    await expect(dialog).toContainText(committed ? 'No new bullets' : '1 new bullet');
    await confirmCopy(app);
    await expect(app.locator('.toast')).toContainText('1 file was not in it');
    await app.reload();
    await expect(warning).toContainText('map.txt');
    const reader = await device();
    await expectOutline(reader, 'Trip');
    await expect(bullet(reader, 'Trip')).toContainText('map.txt');
    expect(edits.size).toBe(1);
    await expect.poll(async () => (await reader.request.get(server.url + '/api/files/' + ticket.hash)).text()).toBe('ticket');
  });
}
