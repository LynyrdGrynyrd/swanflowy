import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { blankNode, DAY, ordersBetween, Outline, ROOT, type Node } from '@swanflowy/core';
import { readZip } from '../app/src/data/zip.ts';
import { makeZip } from '../app/test/make-zip.ts';
import { attach, bullet, caretIn, choose, exchange, expect, expectOutline, menu, outlineOf, part, PASSWORD, PNG, synced, test, TestServer, withFiles, write } from './fixtures.ts';

const confirmCopy = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Restore from ZIP' }).click();

async function openCopies(page: Page, server: TestServer) {
  await page.goto(server.url + '/#/settings');
  await part(page, 'Bring things over');
  await page.getByText('From a copy of Swanflowy').click();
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

withFiles('cancel a copy or restore it and undo just the new visible bullets', async ({ app, server }) => {
  await openCopies(app, server);
  const nodes = [...oldTrip(), blankNode('book', ROOT, 'a1', { text: 'Book hotel' })];
  const dialog = await reviewCopy(app, nodes, ticketZip);
  await expect(dialog).toContainText('3 new bullets. 2 will go to Trash. 1 file in the ZIP.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await storedFiles(app)).toBe(0);
  const other = new Outline();
  await exchange(other, app, server);
  expect(other.all()).toHaveLength(0);
  await reviewCopy(app, nodes, ticketZip);
  await confirmCopy(app);
  await expectOutline(app, 'Book hotel');
  await synced(app);
  await app.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expectOutline(app, '');
  await synced(app);
  await exchange(other, app, server);
  expect(other.get('book')?.deleted).toEqual(expect.any(Number));
  expect(other.get('train')?.deleted).toBeNull();
  expect(other.isDeleted('train')).toBe(true);
});

withFiles('a ZIP with only deleted lists opens Trash and another device can restore the list and its file', async ({ app, server, device }) => {
  await openCopies(app, server);
  await reviewCopy(app, oldTrip(), ticketZip);
  await confirmCopy(app);
  await expect(app.locator('.toast')).toContainText('2 in Trash');
  await expect(app.locator('.toast').getByRole('button', { name: 'Undo' })).toHaveCount(0);
  await expect(app.getByRole('heading', { name: 'Trash' })).toBeVisible();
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
    await part(app, 'Bring things over');
    await app.getByText('From a copy of Swanflowy').click();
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

test('an incomplete restore keeps the missing files in view until a good copy repairs them', async ({ app, server }) => {
  const text = 'Trip receipt';
  const hash = createHash('sha256').update(text).digest('hex');
  const file = { id: 'receipt', hash, name: 'receipt.txt', type: 'text/plain', size: text.length };
  const nodes = [blankNode('trip', ROOT, 'a0', { text: 'Trip', files: [file] })];
  const restore = async (files: Record<string, string>) => {
    await app.goto(server.url + '/#/settings');
    await part(app, 'Bring things over');
    await app.getByText('From a copy of Swanflowy').click();
    const buffer = makeZip({ 'swanflowy.json': JSON.stringify({ app: 'swanflowy', copy: 1, nodes }), ...files });
    await choose(app, () => app.getByRole('button', { name: 'Choose the copy' }).click(), { name: 'copy.zip', mimeType: 'application/zip', buffer });
    await confirmCopy(app);
  };
  const warning = app.locator('.banner[role=alert]');
  await restore({});
  await expect(app.locator('.toast')).toContainText('1 file was not in it');
  await expect(warning).toContainText('receipt.txt');
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /1 file still missing/);
  await app.reload();
  await expect(warning).toContainText('receipt.txt');
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /1 file still missing/);
  await caretIn(app, 'Trip');
  await app.keyboard.press('Control+Shift+Backspace');
  await expect(warning).toContainText('File in the trash');
  await expect(warning).not.toContainText('receipt.txt');
  await app.keyboard.press('Control+z');
  await expect(warning).toContainText('receipt.txt');
  expect((await app.request.get(server.url + '/api/files/' + hash)).status()).toBe(404);
  await restore({ [`files/${hash}/receipt.txt`]: text });
  await expect(app.locator('.toast')).toContainText('Brought back 1 file');
  await synced(app);
  await expect(warning).toHaveCount(0);
  expect(await (await app.request.get(server.url + '/api/files/' + hash)).text()).toBe(text);
  await app.goto(server.url + '/#/');
  await app.reload();
  await synced(app);
  await expect(warning).toHaveCount(0);
  await expectOutline(app, 'Trip');
});

test('a file in another copy can already be on the server or arrive later', async ({ app, server }) => {
  const files = ['One', 'Two'].map((text) => ({
    id: text, name: text + '.txt', type: 'text/plain', size: text.length, hash: createHash('sha256').update(text).digest('hex'),
  }));
  const upload = async (i: number) => {
    const file = files[i]!;
    const answer = await app.request.put(server.url + '/api/files/' + file.hash, { headers: { 'x-swanflowy': '1' }, data: file.id });
    expect(answer.ok()).toBe(true);
  };
  await upload(0);
  const nodes = [blankNode('trip', ROOT, 'a0', { text: 'Trip', files })];
  const buffer = makeZip({ 'swanflowy.json': JSON.stringify({ app: 'swanflowy', copy: 1, nodes }) });
  await app.goto(server.url + '/#/settings');
  await part(app, 'Bring things over');
  await app.getByText('From a copy of Swanflowy').click();
  await choose(app, () => app.getByRole('button', { name: 'Choose the copy' }).click(), { name: 'partial.zip', mimeType: 'application/zip', buffer });
  await confirmCopy(app);
  const warning = app.locator('.banner[role=alert]');
  await expect(warning).toContainText('Two.txt');
  await expect(warning).not.toContainText('One.txt');
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /1 file still missing/);
  await warning.getByRole('button', { name: 'Check files again' }).click();
  await expect(app.locator('.toast')).toContainText('still missing');
  await upload(1);
  // A successful response, even one of the expected size, need not be the right file.
  const path = '**/api/files/' + files[1]!.hash;
  await app.route(path, (r) => r.fulfill({ body: 'bad' }));
  await warning.getByRole('button', { name: 'Check files again' }).click();
  await expect(warning.getByRole('button', { name: 'Check files again' })).toBeEnabled();
  await expect(warning).toContainText('Two.txt');
  await app.unroute(path);
  await warning.getByRole('button', { name: 'Check files again' }).click();
  await expect(warning).toHaveCount(0);
  await app.reload();
  await synced(app);
  await expect(warning).toHaveCount(0);
  await expectOutline(app, 'Trip');
});

test('missing filenames in Private stay out of the global restore warning', async ({ app, server }) => {
  const hash = createHash('sha256').update('file').digest('hex');
  const file = { id: 'note', name: 'private-note.txt', type: 'text/plain', size: 4, hash };
  const nodes = [blankNode('private', ROOT, 'a0', { text: 'Private' }), blankNode('note', 'private', 'a0', { text: 'Note', files: [file] })];
  const buffer = makeZip({ 'swanflowy.json': JSON.stringify({ app: 'swanflowy', copy: 1, nodes }) });
  await app.goto(server.url + '/#/settings');
  await part(app, 'Bring things over');
  await app.getByText('From a copy of Swanflowy').click();
  await choose(app, () => app.getByRole('button', { name: 'Choose the copy' }).click(), { name: 'partial.zip', mimeType: 'application/zip', buffer });
  await confirmCopy(app);
  const warning = app.locator('.banner[role=alert]');
  await expect(warning).toContainText('File in Private');
  await app.reload();
  await expect(warning).toContainText('File in Private');
  await expect(warning).not.toContainText('private-note.txt');
});

test('a failed write of the missing-file warning does not turn an import into a retry', async ({ app, server }) => {
  const hash = createHash('sha256').update('file').digest('hex');
  const file = { id: 'note', name: 'note.txt', type: 'text/plain', size: 4, hash };
  const nodes = [blankNode('trip', ROOT, 'a0', { text: 'Trip', files: [file] })];
  const buffer = makeZip({ 'swanflowy.json': JSON.stringify({ app: 'swanflowy', copy: 1, nodes }) });
  await app.goto(server.url + '/#/settings');
  await part(app, 'Bring things over');
  await app.getByText('From a copy of Swanflowy').click();
  await app.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === 'meta' && key === 'missingAfterRestore') throw new DOMException('Full', 'QuotaExceededError');
      return put.call(this, value, key);
    };
  });
  await choose(app, () => app.getByRole('button', { name: 'Choose the copy' }).click(), { name: 'partial.zip', mimeType: 'application/zip', buffer });
  await confirmCopy(app);
  await expect(app.locator('.toast')).toContainText('Brought back 1 bullet');
  await expect(app.locator('.banner[role=alert]')).toContainText('Keep this page open');
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /1 file still missing/);
  await expectOutline(app, 'Trip');
  await app.reload();
  await expectOutline(app, 'Trip');
});

test('a slow outline file shows that it is being read and cannot be chosen twice', async ({ app, server }) => {
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Bring things over');
  await app.getByText('From WorkFlowy').click();
  await app.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = async function () {
      await new Promise<void>((done) => addEventListener('continue-reading', () => done(), { once: true }));
      return read.call(this);
    };
  });
  const button = app.getByRole('button', { name: 'Import OPML or text' });
  await choose(app, () => button.click(), { name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.from(' ') });
  await expect(app.getByRole('button', { name: 'Reading…' })).toBeDisabled();
  await app.evaluate(() => dispatchEvent(new Event('continue-reading')));
  await expect(app.locator('.toast')).toContainText('There are no bullets in that file');
  await expect(button).toBeEnabled();
});

test('cancel a slow file, then import another and undo just that file', async ({ app, server }) => {
  await write(app, 'Here already');
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Bring things over');
  await app.getByText('From WorkFlowy').click();
  await app.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = async function () {
      File.prototype.text = read;
      const text = await read.call(this);
      await new Promise<void>((done) => addEventListener('continue-reading', () => done(), { once: true }));
      return text;
    };
  });
  const button = app.getByRole('button', { name: 'Import OPML or text' });
  await choose(app, () => button.click(), { name: 'first.txt', mimeType: 'text/plain', buffer: Buffer.from('Unwanted') });
  await app.getByRole('button', { name: 'Cancel import' }).click();
  await choose(app, () => button.click(), { name: 'second.txt', mimeType: 'text/plain', buffer: Buffer.from('Tea\nCoffee') });
  await expectOutline(app, 'Tea\nCoffee');
  await app.evaluate(() => dispatchEvent(new Event('continue-reading')));
  await app.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await app.goto(`${server.url}/#/`);
  await expectOutline(app, 'Here already');
  await synced(app);
  await app.reload();
  await expectOutline(app, 'Here already');
});

test('a large OPML import can be stopped while preparing the bullets', async ({ app, server }) => {
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Bring things over');
  await app.getByText('From WorkFlowy').click();
  await app.evaluate(() => {
    // Act on the first progress update, even if preparation finishes before a Playwright click.
    const watch = new MutationObserver(() => {
      const box = document.querySelector('.transfer');
      if (!box || !/Preparing [\d,]+ of /.test(box.textContent!)) return;
      watch.disconnect();
      box.querySelectorAll('button').forEach((b) => { if (b.textContent === 'Cancel import') b.click(); });
      sessionStorage.stopped = 'yes';
    });
    watch.observe(document.querySelector('.transfer')!, { childList: true, characterData: true, subtree: true });
  });
  const button = app.getByRole('button', { name: 'Import OPML or text' });
  const buffer = Buffer.from('<opml><body>' + '<outline text="Map"/>'.repeat(20_000) + '</body></opml>');
  await choose(app, () => button.click(), { name: 'maps.opml', mimeType: 'text/xml', buffer });
  await expect.poll(() => app.evaluate(() => sessionStorage.stopped)).toBe('yes');
  await expect(button).toBeEnabled();
  await app.goto(`${server.url}/#/`);
  await expectOutline(app, '');
});

test('an offline import restores earlier edits if the browser dropped storage', async ({ app, server }) => {
  await synced(app);
  await app.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await app.context().setOffline(true);
  await write(app, 'Unsynced');
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Bring things over');
  await app.getByText('From WorkFlowy').click();
  const cdp = await app.context().newCDPSession(app);
  await cdp.send('Storage.clearDataForOrigin', { origin: server.url, storageTypes: 'indexeddb' });
  const button = app.getByRole('button', { name: 'Import OPML or text' });
  await choose(app, () => button.click(), { name: 'maps.txt', mimeType: 'text/plain', buffer: Buffer.from('Hill') });
  await expectOutline(app, 'Hill');
  await app.goto(`${server.url}/#/`);
  await app.reload();
  await expectOutline(app, 'Imported from maps.txt\n  Hill\nUnsynced');
});

test('a saved import reaches a second tab offline, and skips copying the file when alone', async ({ app, server }) => {
  await app.evaluate(() => {
    const post = BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = function (message) {
      if (message.ops?.length > 1000) sessionStorage.broadcast = 'yes';
      post.call(this, message);
    };
  });
  await synced(app);
  const load = async (name: string) => {
    await app.goto(`${server.url}/#/settings`);
    await part(app, 'Bring things over');
    await app.getByText('From WorkFlowy').click();
    const button = app.getByRole('button', { name: 'Import OPML or text' });
    const file = '<opml><body><outline text="Letters" _collapsed="true">' + '<outline text="Map"/>'.repeat(1200) + '</outline></body></opml>';
    await choose(app, () => button.click(), { name, mimeType: 'text/xml', buffer: Buffer.from(file) });
    await expect(app.locator('.title .text')).toHaveText(`Imported from ${name}`);
  };
  await load('first.opml');
  expect(await app.evaluate(() => sessionStorage.broadcast)).toBeUndefined();
  await synced(app);
  const other = await app.context().newPage();
  await other.goto(`${server.url}/#/`);
  await expect(other.getByRole('link', { name: 'Open Imported from first.opml' })).toBeVisible();
  await app.context().setOffline(true);
  await load('second.opml');
  await expect(other.getByRole('link', { name: 'Open Imported from second.opml' })).toBeVisible();
  await app.reload();
  await expect(app.locator('.title .text')).toHaveText('Imported from second.opml');
});

test('import a Google Keep export as it is, pictures included', async ({ app, server }) => {
  const note = (n: object) => JSON.stringify({ isTrashed: false, isArchived: false, isPinned: false, userEditedTimestampUsec: 1.7e15, createdTimestampUsec: 1.6e15, ...n });
  const zip = makeZip({
    'Takeout/Keep/Paint.json': note({ title: 'Paint', textContent: 'green\nblue', labels: [{ name: 'House' }], attachments: [{ filePath: 'abc.jpeg', mimetype: 'image/png' }] }),
    'Takeout/Keep/Paint.html': '<p>green</p>', 'Takeout/Keep/abc.jpg': PNG, 'Takeout/Keep/Labels.txt': 'House', 'Takeout/archive_browser.html': '',
    'Takeout/Keep/Shop.json': note({ title: 'Shop', isPinned: true, listContent: [{ text: 'milk', isChecked: true }, { text: 'bread', isChecked: false }] }),
  });
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Bring things over');
  await app.getByText('From Google Keep').click();
  await choose(app, () => app.getByRole('button', { name: 'Choose the export' }).click(), { name: 'takeout.zip', mimeType: 'application/zip', buffer: zip });
  await expect(app.locator('.toast')).toContainText('Imported 2 notes');
  await expectOutline(app, `
    + Shop
    + Paint #House`);
  await expect(bullet(app, 'Paint').locator('img')).toBeVisible();
  await bullet(app, 'Shop').getByRole('button', { name: 'Expand' }).click();
  await expectOutline(app, `
    Shop
      x milk
      bread
    + Paint #House`);
});

test('Keep names a missing photo on its note, and can find it in a second archive', async ({ app, server }) => {
  const takeout = {
    name: 'notes.zip', mimeType: 'application/zip', buffer: makeZip({
      'Keep/Receipt.json': JSON.stringify({ isTrashed: false, attachments: [{ filePath: 'receipt.jpg', mimetype: 'image/png' }] }),
      'Keep/receipt.png': PNG, // A different file with the same name before the dot.
      'Keep/Trip.json': JSON.stringify({ isTrashed: false, title: 'Train to York', textContent: 'Book a window seat' }),
      'Keep/Old.json': JSON.stringify({ isTrashed: true, attachments: [{ filePath: 'old.jpg' }] }),
    }),
  };
  const load = async (files: typeof takeout[]) => {
    await app.goto(`${server.url}/#/settings`);
    await part(app, 'Bring things over');
    await app.getByText('From Google Keep').click();
    await choose(app, () => app.getByRole('button', { name: 'Choose the export' }).click(), files);
  };
  await app.setViewportSize({ width: 360, height: 740 });
  await load([takeout]);
  await expect(app.locator('.toast')).toContainText('Imported 2 notes. 1 file missing');
  await expect(bullet(app, 'Picture').locator('.note')).toContainText('receipt.jpg');
  await expect(bullet(app, 'Train to York')).toBeVisible();
  await app.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await app.goto(`${server.url}/#/`);
  await expectOutline(app, '');
  await load([takeout]);
  await expect(bullet(app, 'Picture')).toBeVisible();
  await synced(app);
  await app.reload();
  await expect(bullet(app, 'Picture').locator('.note')).toContainText('receipt.jpg');
  await expect(app.locator('.title .note')).toContainText('1 file missing');
  await app.locator('.title .note .link').click();
  await expect(bullet(app, 'Train to York')).toHaveCount(0);
  await expect(bullet(app, 'Picture').locator('.note')).toContainText('receipt.jpg');
  await app.setViewportSize({ width: 1200, height: 800 });
  await load([takeout, { name: 'media.zip', mimeType: 'application/zip', buffer: makeZip({ 'Keep/receipt.jpeg': PNG }) }]);
  await expect(app.locator('.toast span')).toHaveText('Imported 2 notes');
  await expect(bullet(app, 'Picture').locator('img')).toBeVisible();
  await expect(app.locator('.outline .note')).toHaveCount(0);
});

test('import from Todoist, and take it back', async ({ app, server }) => {
  // While the service worker takes over the page, a request could get past what stands in for the server here, and on to Todoist.
  await app.waitForFunction(() => navigator.serviceWorker.controller);
  let token = '';
  await app.route('**/api/import/todoist', async (route) => {
    token = (route.request().postDataJSON() as { token: string }).token;
    await route.fulfill({ json: {
      inbox: null, projects: [{ id: 'p', name: 'Work' }], sections: [], notes: [],
      items: [{ id: '1', project_id: 'p', content: 'Report', priority: 4, due: { date: '2030-01-07', string: 'every monday', is_recurring: true } }],
    } });
  });
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Bring things over');
  await app.getByText('From Todoist', { exact: true }).click();
  await app.getByLabel('API token').fill('secret-token');
  await app.getByRole('button', { name: 'Import from Todoist' }).click();
  await expect(app.locator('.toast')).toContainText('Imported 1 task');
  expect(token).toBe('secret-token');
  await expectOutline(app, `
    Work
      Report @2030-01-07 every mon`);
  await app.locator('.toast button').first().click();
  await app.goto(`${server.url}/#/`);
  await expect(app.locator('.rows .row')).toHaveCount(0);
});

test('import a journal from a spreadsheet, into the days that are there', async ({ app, server }) => {
  await app.goto(`${server.url}/#/today`);
  await app.getByRole('button', { name: 'Write about today…' }).click();
  await app.keyboard.type('Already here');
  await app.keyboard.press('Control+Enter');
  const load = async (csv: string) => {
    await app.goto(`${server.url}/#/settings`);
    const over = app.locator('.part', { hasText: 'Bring things over' });
    if ((await over.getAttribute('open')) === null) await part(app, 'Bring things over');
    const kind = over.locator('details', { hasText: 'A journal, from a spreadsheet' });
    if ((await kind.getAttribute('open')) === null) await kind.locator('summary').click();
    await choose(app, () => app.getByRole('button', { name: 'Import a journal' }).click(), { name: 'journal.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  };
  await load('name,text\nx,y');
  await expect(app.locator('.toast')).toContainText('one has to be “date”');
  const csv = 'date,Mood,"Coffee (count, at most 3 a day)",text\n2026-03-01,4,2,"Snow\nSoup"\n2026-03-02,3,0,\nsomeday,1,1,';
  await load(csv);
  await expect(app.locator('.toast')).toContainText('Imported 2 days. 1 line has no date like 2026-12-31');
  await expect(app.locator('.page h1')).toHaveText('Journal');
  await expect(app.locator('.day h2')).toHaveText([/^Today/, /Mar 2.*0 coffee/, /Mar 1.*2 coffee/]);
  await expect(app.locator('.day p')).toHaveText(['Already here', 'Snow', 'Soup']);
  await app.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(app.locator('.day')).toHaveCount(1);
  await expect(app.locator('.chips')).toHaveCount(0);
  await app.goto(`${server.url}/#/trash`);
  await expect(app.locator('.page')).toContainText('March 1, 2026');
  await load(csv);
  // Go back to it, with only the days up to then below.
  const cell = app.locator('[data-day="2026-03-01"]');
  await expect(cell).toHaveCount(0);
  while (!(await cell.count())) await app.getByRole('button', { name: 'Previous month' }).click();
  await expect(cell).toHaveAttribute('data-mood', '4');
  await expect(app.locator('.findings')).toHaveCount(0);
  await expect(app.locator('.day h2')).toHaveText([/Mar 2/, /Mar 1/]);
  await load(csv);
  await expect(app.locator('.toast')).toContainText('There is nothing new in that file');
});

test('a bookmark saves the page you are reading', async ({ app, server }) => {
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Save a web page');
  const address = await app.getByText('Save to Swanflowy').getAttribute('href');
  // Another site, with the bookmark as a link on it: a click there runs it in that page, like the bookmarks bar does.
  await app.context().route('https://example.com/**', (route) => route.fulfill({
    contentType: 'text/html', body: `<title>Heat pumps & "you": 100% #1</title><p>Skip this.</p><p id="p">They are quiet.</p><a href="${address}">save</a>`,
  }));
  const site = await app.context().newPage();
  await site.goto('https://example.com/pumps?a=1&b=2');
  await site.evaluate(() => getSelection()!.selectAllChildren(document.getElementById('p')!));
  const [added] = await Promise.all([app.context().waitForEvent('page'), site.evaluate(() => document.querySelector('a')!.click())]);
  await expect(added.getByLabel('What is on your mind?')).toHaveValue('Heat pumps & "you": 100% #1\nhttps://example.com/pumps?a=1&b=2\nThey are quiet.');
  await added.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(added.locator('.toast')).toContainText('Added to Notes');
  await synced(added);
});

test('preparing a copy cannot confirm that a browser kept the download', async ({ device, server }) => {
  const app = await device({ acceptDownloads: false });
  await write(app, 'Trip');
  await app.goto(server.url + '/#/settings');
  await part(app, 'Copy and export');
  const [download] = await Promise.all([app.waitForEvent('download'), app.getByRole('button', { name: 'Save a copy' }).click()]);
  expect(await download.failure()).toBeTruthy();
  await expect(app.locator('.toast')).toHaveText('Copy prepared. Check your downloads.');
  expect(await app.evaluate(() => localStorage.getItem('swanflowy.lastComplete'))).toBeNull();
});

test('a copy of everything brings back what was lost, photos too', async ({ app, server }) => {
  await write(app, `
    Trip
      Pack
    House`);
  await attach(app, 'Pack', { name: 'red: one.png', mimeType: 'image/png', buffer: PNG });
  await expect(bullet(app, 'Pack').locator('img')).toBeVisible();
  await synced(app);
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Copy and export');
  const [saved] = await Promise.all([app.waitForEvent('download'), app.getByRole('button', { name: 'Save a copy' }).click()]);
  expect(saved.suggestedFilename()).toMatch(/^swanflowy-\d{4}-\d\d-\d\d\.zip$/);
  await expect(app.locator('.toast')).toHaveText('Copy prepared. Check your downloads.');
  const copy = { name: 'copy.zip', mimeType: 'application/zip', buffer: readFileSync(await saved.path()) };

  // Another server, with something of its own.
  const empty = new TestServer();
  await empty.start();
  try {
    const context = await app.context().browser()!.newContext();
    const other = await context.newPage();
    await other.setViewportSize({ width: 360, height: 740 });
    await context.request.post(`${empty.url}/api/setup`, { data: { password: PASSWORD, code: empty.code, device: 'New' }, headers: { 'x-swanflowy': '1' } });
    await other.goto(`${empty.url}/#/`);
    await other.waitForSelector('.outline');
    await write(other, 'Mine');
    const bring = async () => {
      await other.goto(`${empty.url}/#/settings`);
      await part(other, 'Bring things over');
      await other.getByText('From a copy of Swanflowy').click();
      await choose(other, () => other.getByRole('button', { name: 'Choose the copy' }).click(), copy);
      await confirmCopy(other);
    };
    await bring();
    await expect(other.locator('.toast')).toContainText('Brought back 3 bullets');
    await expect(bullet(other, 'Trip')).toBeVisible();
    await other.reload();
    await expect.poll(async () => (await outlineOf(other)).sort()).toEqual(['  Pack', 'House', 'Mine', 'Trip']);
    await expect(bullet(other, 'Pack').locator('img')).toBeVisible();
    await bring();
    await expect(other.locator('.toast')).toContainText('here already');
    await context.close();
  } finally {
    await empty.dispose();
  }
});

test('a partial copy keeps the previous preparation date and can be tried again after reconnecting', async ({ app, server, device }) => {
  const save = async (name: string) => {
    const [download] = await Promise.all([app.waitForEvent('download'), app.getByRole('button', { name, exact: true }).click()]);
    return readZip(new Blob([new Uint8Array(readFileSync(await download.path()))]));
  };
  const date = () => app.evaluate(() => Number(localStorage.getItem('swanflowy.copied')));
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Copy and export');
  await save('Save a copy');
  const last = await date();
  expect(last).toBeGreaterThan(0);

  // A file is fetched only when needed. This device knows of it, but does not have its contents yet.
  const other = await device();
  await write(other, 'House');
  await attach(other, 'House', { name: 'receipt.txt', mimeType: 'text/plain', buffer: Buffer.from('receipt') });
  await synced(other);
  await app.goto(`${server.url}/#/`);
  await expect(bullet(app, 'House')).toContainText('receipt.txt');
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Copy and export');
  await app.context().setOffline(true);
  const partial = await save('Save a copy');
  expect(partial.map((e) => e.name)).toEqual(['swanflowy.json', 'for-other-apps.opml']);
  expect(await (await partial[0]!.read()).text()).toContain('receipt.txt');
  expect(await date()).toBe(last);
  await expect(app.getByText('Saved a copy of everything')).toHaveCount(0);
  await expect(app.locator('.part [role=alert]')).toContainText('receipt.txt');
  await app.context().setOffline(false);
  await app.reload();
  await part(app, 'Copy and export');
  await expect(app.locator('.part [role=alert]')).toContainText('1 file missing');
  await expect(app.locator('.part [role=alert]')).toContainText('Earlier copy prepared');
  await expect(app.locator('.part [role=alert]')).toContainText('Check your downloads');
  await expect(app.locator('.part [role=alert]')).not.toContainText('Last complete copy');
  const complete = await save('Try again');
  expect(await (await complete.find((e) => e.name.endsWith('/receipt.txt'))!.read()).text()).toBe('receipt');
  expect(await date()).toBeGreaterThan(last);
  await expect(app.locator('.part [role=alert]')).toHaveCount(0);
});

async function phoneOnly(page: Page, server: TestServer, cancelFirst = false) {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addInitScript((cancelFirst) => {
    const methods = ['addListener', 'schedule', 'connect', 'answered', 'permission', 'speech', 'setStyle', 'lock', 'ways', 'rmdir', 'writeFile', 'share']
      .map((name) => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' }));
    Object.assign(window, {
      androidBridge: {},
      Capacitor: {
        PluginHeaders: ['App', 'Phone', 'Reminders', 'SystemBars', 'Filesystem', 'Share'].map((name) => ({ name, methods })),
        nativeCallback: () => Promise.resolve('id'),
        nativePromise: async (_plugin: string, method: string, options: { data?: string }) => {
          if (method === 'writeFile') sessionStorage.setItem('archive', options.data!);
          if (method === 'share' && cancelFirst && !sessionStorage.getItem('canceled')) {
            sessionStorage.setItem('canceled', 'yes');
            throw new Error('Canceled');
          }
          if (method === 'share') return { activityType: 'test.files' };
          return { done: [], uri: 'file:///copy.zip', state: 'granted' };
        },
      },
    });
  }, cancelFirst);
  await page.goto(`${server.url}/#/`);
  await page.getByRole('button', { name: /this phone only/ }).click();
}

test('a phone with just a few notes asks after a week and waits a week after a snooze or a copy', async ({ page, server }) => {
  const start = Date.now();
  await page.clock.setFixedTime(new Date(start));
  await phoneOnly(page, server);
  await write(page, 'Receipt\nTicket\nMap\nHotel\nTrain');
  await attach(page, 'Receipt', { name: 'photo.png', mimeType: 'image/png', buffer: PNG });
  const photo = bullet(page, 'Receipt').getByRole('button', { name: 'Enlarge photo.png' });
  await expect(photo).toBeVisible();
  const reopen = async (after: number) => {
    await page.clock.setFixedTime(new Date(start + after * DAY));
    await page.reload();
    await expect(photo).toBeVisible();
  };
  const later = page.getByRole('button', { name: 'Ask me next week' });
  await reopen(6);
  await expect(later).toHaveCount(0);
  await reopen(7);
  await expect(later).toBeVisible();
  await later.click();
  await reopen(13);
  await expect(later).toHaveCount(0);
  await reopen(14);
  await expect(later).toBeVisible();
  await page.getByRole('button', { name: 'Save a copy' }).click();
  await expect(page.locator('.toast')).toHaveText('Copy prepared. Check the other app for the .zip.');
  expect(await page.evaluate(() => localStorage.getItem('swanflowy.lastComplete'))).toBeNull();
  await page.goto(`${server.url}/#/settings`);
  await expect(page.getByText(/^Last prepared /)).toBeVisible();
  await page.goto(`${server.url}/#/`);
  await reopen(20);
  await expect(later).toHaveCount(0);
  await reopen(21);
  await expect(later).toBeVisible();
  await expect(page.locator('.banner')).toContainText('Last prepared');
});

test('a phone with no server keeps asking after a canceled or incomplete copy', async ({ page, server }) => {
  await phoneOnly(page, server, true);
  const hash = createHash('sha256').update('receipt').digest('hex');
  const receipt = { id: 'receipt', name: 'receipt.txt', hash, type: 'text/plain', size: 7 };
  const nodes = ordersBetween(null, null, 20).map((order, i) => blankNode(`item${i}`, ROOT, order, i ? { text: `Item ${i}` } : { text: 'House', files: [receipt] }));
  const bring = async (files: Record<string, string>) => {
    await page.goto(`${server.url}/#/settings`);
    await part(page, 'Bring things over');
    await page.getByText('From a copy of Swanflowy').click();
    const buffer = makeZip({ 'swanflowy.json': JSON.stringify({ app: 'swanflowy', copy: 1, nodes }), ...files });
    await choose(page, () => page.getByRole('button', { name: 'Choose the copy' }).click(), { name: 'copy.zip', mimeType: 'application/zip', buffer });
    await confirmCopy(page);
    await expect(page.locator('.toast')).toContainText('Brought back');
    await page.goto(`${server.url}/#/`);
  };
  await bring({});
  const save = page.getByRole('button', { name: 'Save a copy' });
  await save.click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('canceled'))).toBe('yes');
  await expect(save).toBeEnabled();
  expect(await page.evaluate(() => localStorage.getItem('swanflowy.copied'))).toBeNull();
  await save.click();
  await expect(page.locator('.banner [role=alert]')).toContainText('receipt.txt');
  await page.reload();
  await expect(page.locator('.banner [role=alert]')).toContainText('Copy prepared with 1 file missing');
  // Older versions marked a copy complete without knowing whether the other app kept it.
  const previous = String(Date.now() - 14 * DAY);
  await page.evaluate((date) => {
    localStorage.setItem('swanflowy.copied', date);
    localStorage.setItem('swanflowy.lastComplete', date);
  }, previous);
  await page.reload();
  await expect(page.locator('.banner [role=alert]')).toContainText('Earlier copy prepared');
  await expect(page.locator('.banner [role=alert]')).toContainText('Check the other app for the .zip.');
  await expect(page.locator('.banner [role=alert]')).not.toContainText('Last complete copy');
  // The phone still has bytes under the right name, of the right length, but they are damaged.
  await page.evaluate((hash) => new Promise<void>((done, fail) => {
    const open = indexedDB.open('swanflowy');
    open.onerror = fail;
    open.onsuccess = () => {
      const tx = open.result.transaction('blobs', 'readwrite');
      tx.objectStore('blobs').put({ hash, blob: new Blob(['Receipt']), upload: 1, used: Date.now() });
      tx.oncomplete = () => { open.result.close(); done(); };
      tx.onabort = fail;
    };
  }), hash);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.banner [role=alert]')).toContainText('receipt.txt');
  expect(await page.evaluate(() => localStorage.getItem('swanflowy.copied'))).toBe(previous);
  await bring({ [`files/${hash}/receipt.txt`]: 'receipt' });
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.toast')).toHaveText('Copy prepared. Check the other app for the .zip.');
  expect(await page.evaluate(() => localStorage.getItem('swanflowy.lastComplete'))).toBe(previous);
  expect(await page.evaluate(() => Number(localStorage.getItem('swanflowy.copied')))).toBeGreaterThan(Number(previous));
  await expect(page.locator('.banner')).toHaveCount(0);
  const data = await page.evaluate(() => sessionStorage.getItem('archive')!);
  const files = await readZip(new Blob([new Uint8Array(Buffer.from(data, 'base64'))]));
  expect(await (await files.find((f) => f.name.endsWith('/receipt.txt'))!.read()).text()).toBe('receipt');
  await expect(page.locator('.rows .row')).toHaveCount(20);
});

test('a damaged file in a copy is left out, and it says so', async ({ app, server }) => {
  const files = ['a contract', 'a letter', 'a recipe'].map((text) => ({ text, hash: createHash('sha256').update(text).digest('hex') }));
  const nodes = files.map(({ text, hash }, i) => blankNode(`lost${i}`, ROOT, `a${i}`, { text: `Here is ${text}`, files: [{ id: `f${i}`, hash, name: 'it.txt', type: 'text/plain', size: text.length }] }));
  const [contract, letter, recipe] = files.map(({ hash }) => `files/${hash}/it.txt`) as [string, string, string];
  const zip = makeZip({ 'swanflowy.json': JSON.stringify({ app: 'swanflowy', copy: 1, nodes }), [contract]: 'A contract', [letter]: 'a letter', [recipe]: 'a recipe' });
  // The first has one other letter, and the second can't even be unpacked.
  zip[zip.indexOf(letter) + letter.length] = 0xff;
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Bring things over');
  await app.getByText('From a copy of Swanflowy').click();
  await choose(app, () => app.getByRole('button', { name: 'Choose the copy' }).click(), { name: 'copy.zip', mimeType: 'application/zip', buffer: zip });
  await confirmCopy(app);
  await expect(app.locator('.toast')).toContainText('Brought back 3 bullets. 2 damaged files left out');
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /2 files still missing/);
  const statuses = await Promise.all(files.map(async ({ hash }) => (await app.request.get(`${server.url}/api/files/${hash}`)).status()));
  expect(statuses).toEqual([404, 404, 200]);

  // A second copy, in which one of them is whole. Its bullet is here by now.
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Bring things over');
  await app.getByText('From a copy of Swanflowy').click();
  const [again] = await Promise.all([app.waitForEvent('filechooser'), app.getByRole('button', { name: 'Choose the copy' }).click()]);
  const whole = makeZip({ 'swanflowy.json': JSON.stringify({ app: 'swanflowy', copy: 1, nodes }), [contract]: 'a contract', [letter]: 'A letter', [recipe]: 'a recipe' });
  await again.setFiles({ name: 'copy.zip', mimeType: 'application/zip', buffer: whole });
  await confirmCopy(app);
  await expect(app.locator('.toast')).toHaveText(/^Brought back 1 file of bullets that are here\. 1 damaged file left out/);
  await expect.poll(async () => (await app.request.get(`${server.url}/api/files/${files[0]!.hash}`)).text()).toBe('a contract');
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /1 file still missing/);
});

test('what is only loaded when it is opened says so when that fails', async ({ app: page, server }) => {
  // Over plain http, the browser keeps nothing of the app for later.
  await page.context().addInitScript(() => delete (Navigator.prototype as { serviceWorker?: unknown }).serviceWorker);
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.unregister());
  await page.goto(`${server.url}/#/settings`);
  await page.reload();
  await page.route('**/assets/BringOver-*.js', (route) => route.fulfill({ status: 404 }));
  await part(page, 'Bring things over');
  await expect(page.getByText('This did not load. Reload the page when the server can be reached.')).toBeVisible();
  await page.unroute('**/assets/BringOver-*.js');
  await page.reload();
  await part(page, 'Bring things over');
  await expect(page.getByText('From Todoist', { exact: true })).toBeVisible();
});
