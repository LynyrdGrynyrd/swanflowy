import { devices, type Page } from '@playwright/test';
import { addTo, fromText, INBOX, link, mirror, moveTo, nodeLink, NOTES, openList, Outline, PRIVATE, searchLink } from '@swanflowy/core';
import { bullet, exchange, expect, expectOutline, synced, test, write } from './fixtures.ts';

const open = (page: Page) => page.getByRole('button', { name: 'Rename tag…' });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Rename tag' });
const field = (page: Page) => dialog(page).getByRole('textbox', { name: 'New tag' });
const rename = (page: Page) => dialog(page).getByRole('button', { name: 'Rename tag', exact: true });

test('review a tag by keyboard, cancel, then merge only the chosen fields in one Undo', async ({ app }) => {
  const before = 'Paris #rail #rail\nLondon #rail\nYork #rail\nBrussels #train\nOld #railway';
  const after = 'Paris #train #train\nLondon #rail\nYork #train\nBrussels #train\nOld #railway';
  await write(app, before);
  const search = app.getByRole('searchbox');
  await search.fill('#rail York');
  await expectOutline(app, 'York #rail');
  await expect(open(app)).toHaveCount(0);
  await search.fill('#rail');
  await open(app).press('Enter');
  await expect(field(app)).toBeFocused();
  await expect(rename(app)).toBeDisabled();
  await field(app).fill('train');
  const box = dialog(app);
  await expect(box).toContainText('Paris #train #train');
  await expect(box).not.toContainText('#railway');
  await app.keyboard.press('Escape');
  await expect(open(app)).toBeFocused();
  await search.press('Escape');
  await expectOutline(app, before);

  await search.fill('#rail');
  await open(app).click();
  await field(app).fill('#train');
  const skip = box.getByRole('checkbox', { name: /London #rail/ });
  await expect(skip).toBeChecked();
  await skip.press('Space');
  await expect(box).toContainText('2 bullets');
  await expect(box).toContainText('3 occurrences');
  const merge = box.getByRole('button', { name: 'Merge tags' });
  await expect(merge).toBeDisabled();
  await box.getByRole('checkbox', { name: /Merge with #train/ }).check();
  await merge.press('Enter');
  await expect(box).toHaveCount(0);
  await app.locator('aside').getByRole('link', { name: 'Notes', exact: true }).click();
  await expectOutline(app, after);
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, before);
  await app.keyboard.press('ControlOrMeta+Shift+z');
  await expectOutline(app, after);
});

test('a tag clicked on a title changes its mirror once and leaves a matching link label alone', async ({ app, server }) => {
  const other = new Outline();
  const title = 'Journey #rail';
  const source = addTo(other, NOTES, fromText(title));
  other.run(source.drafts);
  const id = source.ids[0]!;
  const copy = mirror(other, id, NOTES, id);
  other.run(copy.drafts);
  const label = link(title, nodeLink(id));
  const reference = addTo(other, NOTES, [{ text: label, children: [] }]);
  other.run(reference.drafts);
  await exchange(other, app, server);
  await app.reload();
  await bullet(app, title).locator('.tag').click();
  await open(app).click();
  await field(app).fill('train');
  await expect(dialog(app).getByRole('checkbox', { name: /Journey #rail/ })).toHaveCount(1);
  await rename(app).click();
  await expect(dialog(app)).toHaveCount(0);
  await synced(app);
  await exchange(other, app, server);
  expect(other.get(id)?.text).toBe('Journey #train');
  expect(other.content(copy.id)?.text).toBe('Journey #train');
  expect(other.get(reference.ids[0]!)?.text).toBe(label);
});

test('a second device editing a note invalidates the preview until it is reviewed again', async ({ app, server }) => {
  const other = new Outline();
  const note = 'Leave #rail, return #rail.';
  const trip = addTo(other, NOTES, [{ text: 'Trip', note, children: [] }]);
  other.run(trip.drafts);
  const id = trip.ids[0]!;
  await exchange(other, app, server);
  await app.reload();
  await expect(bullet(app, 'Trip')).toBeVisible();
  await app.getByRole('searchbox').fill('#rail');
  await open(app).click();
  await field(app).fill('train');
  const box = dialog(app);
  await expect(box).toContainText('Leave #train, return #train.');
  other.run([{ t: 'text', id, f: 'note', base: note, v: 'New route #rail!' }]);
  await exchange(other, app, server);
  const review = box.getByRole('button', { name: 'Review again' });
  await expect(review).toBeVisible();
  await expect(rename(app)).not.toBeEnabled();
  await review.click();
  await expect(box).toContainText('New route #train!');
  await rename(app).click();
  await expect(box).toHaveCount(0);
  await synced(app);
  await exchange(other, app, server);
  expect(other.get(id)?.note).toBe('New route #train!');
});

test('a scoped rename asks to merge with a tag elsewhere, but never counts a private destination', async ({ app, server }) => {
  const other = new Outline();
  other.run(addTo(other, NOTES, fromText('Ticket #rail')).drafts);
  other.run(addTo(other, INBOX, fromText('Schedule #train #rail')).drafts);
  other.run(addTo(other, PRIVATE, fromText('Secret #tram #train')).drafts);
  await exchange(other, app, server);
  await app.reload();
  await expect(bullet(app, 'Ticket')).toBeVisible();
  await app.getByRole('searchbox').fill('#rail');
  await app.getByRole('button', { name: 'Only in Notes' }).click();
  await open(app).click();
  const box = dialog(app);
  await field(app).fill('tram');
  await expect(box).toContainText('Ticket #tram');
  await expect(rename(app)).toBeEnabled();
  await field(app).fill('train');
  const merge = box.getByRole('button', { name: 'Merge tags' });
  await expect(merge).toBeDisabled();
  await expect(box).not.toContainText(/Schedule|Secret/);
  await box.getByRole('checkbox', { name: /Merge with #train.*\b1 bullet\b/ }).check();
  await merge.click();
  await expect(box).toHaveCount(0);
  await synced(app);
  await exchange(other, app, server);
  expect(other.get(other.children(NOTES)[0]!)?.text).toBe('Ticket #train');
  expect(other.get(other.children(INBOX)[0]!)?.text).toBe('Schedule #train #rail');
});

test('widening a scoped tag search leaves Private out until explicitly opened there', async ({ app, server }) => {
  const other = new Outline();
  for (const [parent, text] of [[NOTES, 'Ticket'], [INBOX, 'Schedule'], [PRIVATE, 'Secret']] as const) {
    other.run(addTo(other, parent, fromText(text + ' #rail')).drafts);
  }
  await exchange(other, app, server);
  await app.reload();
  await expect(bullet(app, 'Ticket')).toBeVisible();
  await app.getByRole('searchbox').fill('#rail');
  await app.getByRole('button', { name: 'Only in Notes' }).click();
  await open(app).click();
  await field(app).fill('train');
  const box = dialog(app);
  await expect(box).toContainText('Ticket #train');
  await expect(box).not.toContainText(/Schedule|Secret/);
  const ticket = box.getByRole('checkbox', { name: /Ticket #rail/ });
  await ticket.uncheck();
  await box.getByText('Whole outline', { exact: true }).click();
  await expect(box).toContainText('Schedule #train');
  await expect(ticket).not.toBeChecked();
  await ticket.check();
  await expect(box).not.toContainText('Secret');
  await rename(app).click();
  await expect(box).toHaveCount(0);
  await synced(app);
  await exchange(other, app, server);
  for (const parent of [NOTES, INBOX, PRIVATE]) {
    expect(other.get(other.children(parent)[0]!)?.text).toContain(parent === PRIVATE ? '#rail' : '#train');
  }
  await app.goto(server.url + '/' + searchLink('#rail', PRIVATE));
  await open(app).click();
  await field(app).fill('train');
  await expect(box).toContainText('Secret #train');
  await box.getByRole('button', { name: 'Cancel' }).click();
  await expect(bullet(app, 'Secret #rail')).toBeVisible();
});

test('a full disk during a rename warns before leaving and retries the entire edit', async ({ app }) => {
  await write(app, 'One #rail\nTwo #rail');
  await synced(app);
  await app.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await app.context().setOffline(true);
  await app.clock.install();
  await app.getByRole('searchbox').fill('#rail');
  await open(app).click();
  await field(app).fill('train');
  await app.evaluate(() => {
    const { put } = IDBObjectStore.prototype;
    let writes = 0;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'ops' && ++writes >= 2) {
        if (writes === 2) {
          const count = this.transaction.db.transaction('ops').objectStore('ops').count();
          count.onsuccess = () => { sessionStorage.partial = String(count.result); };
        }
        if (!sessionStorage.room) throw new DOMException('', 'QuotaExceededError');
        IDBObjectStore.prototype.put = put;
      }
      return put.apply(this, args);
    };
  });
  await rename(app).click();
  const status = app.locator('.sync');
  await expect(status).toHaveAttribute('aria-label', /can’t save your edits: Storage is full/);
  await expect(app.locator('.toast')).toContainText('Keep this page open');
  await expect.poll(() => app.evaluate(() => sessionStorage.partial)).toBe('0');
  expect(await app.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true);
  await app.evaluate(() => { sessionStorage.room = 'yes'; });
  await app.clock.fastForward(10_000);
  await expect(status).toHaveAttribute('aria-label', /edits are kept here/);
  await app.locator('aside').getByRole('link', { name: 'Notes', exact: true }).click();
  await app.reload();
  await expectOutline(app, 'One #train\nTwo #train');
});

test('a narrow phone can review a tag offline, restart and sync the rename', async ({ device, server }) => {
  const phone = await device({ ...devices['Pixel 7'], viewport: { width: 320, height: 600 }, colorScheme: 'dark' });
  const word = 'A'.repeat(60);
  await write(phone, word + ' #rail\nTicket #rail');
  await synced(phone);
  await phone.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await phone.context().setOffline(true);
  await phone.reload();
  await phone.evaluate(() => document.documentElement.style.setProperty('--size', '24px'));
  await phone.getByRole('searchbox').fill('#rail');
  await open(phone).tap();
  await field(phone).fill('train');
  await expect(dialog(phone)).toContainText('Ticket #train');
  expect(await dialog(phone).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await rename(phone).tap();
  await expect(dialog(phone)).toHaveCount(0);
  await phone.waitForFunction(() => dispatchEvent(new Event('beforeunload', { cancelable: true })));
  await phone.goto(server.url + '/#/');
  await phone.reload();
  const after = word + ' #train\nTicket #train';
  await expectOutline(phone, after);
  await phone.context().setOffline(false);
  await synced(phone);
  await expectOutline(await device(), after);
});

test('moving a match to Private removes its words from the review and keeps exclusions on recheck', async ({ app, server }) => {
  const other = new Outline();
  const made = addTo(other, NOTES, fromText('Quiet #rail\nSkip #rail\nKeep #rail'));
  other.run(made.drafts);
  other.run(openList(other, PRIVATE));
  await exchange(other, app, server);
  await app.reload();
  await expect(bullet(app, 'Quiet')).toBeVisible();
  await app.getByRole('searchbox').fill('#rail');
  await open(app).click();
  await field(app).fill('train');
  const box = dialog(app);
  await expect(box).toContainText('Quiet #train');
  const skip = box.getByRole('checkbox', { name: /Skip #rail/ });
  await skip.uncheck();
  other.run(moveTo(other, [made.ids[0]!], PRIVATE, null));
  await exchange(other, app, server);
  const again = box.getByRole('button', { name: 'Review again' });
  await expect(again).toBeVisible();
  await expect(box).not.toContainText('Quiet');
  await field(app).fill('travel');
  await again.click();
  await expect(box).not.toContainText('Quiet');
  await expect(skip).not.toBeChecked();
  await expect(box).toContainText('1 bullet · 1 occurrence');
  await rename(app).click();
  await expect(box).toHaveCount(0);
  await synced(app);
  await exchange(other, app, server);
  expect(made.ids.map((id) => other.get(id)?.text)).toEqual(['Quiet #rail', 'Skip #rail', 'Keep #travel']);
});

test('a deleted search page closes the rename dialog and restoring it leaves the review closed', async ({ app, server }) => {
  const other = new Outline();
  other.run(addTo(other, NOTES, fromText('Ticket #rail')).drafts);
  await exchange(other, app, server);
  await app.reload();
  await expect(bullet(app, 'Ticket')).toBeVisible();
  await app.getByRole('searchbox').fill('#rail');
  await app.getByRole('button', { name: 'Only in Notes' }).click();
  await open(app).click();
  await field(app).fill('train');
  await expect(dialog(app)).toContainText('Ticket #train');
  other.run([{ t: 'set', id: NOTES, f: 'deleted', v: Date.now() }]);
  await exchange(other, app, server);
  await expect(dialog(app)).toHaveCount(0);
  await app.getByRole('button', { name: 'Restore Notes' }).click();
  await expect(bullet(app, 'Ticket #rail')).toBeVisible();
  await expect(open(app)).toBeVisible();
  await expect(dialog(app)).toHaveCount(0);
});
