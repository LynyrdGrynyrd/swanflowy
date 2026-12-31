import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { readZip } from '../app/src/data/zip.ts';
import { bullet, day, expect, expectOutline, menu, part, pasteFiles, synced, test, withFiles, write } from './fixtures.ts';

const box = (page: Page) => page.getByRole('dialog', { name: 'Quick add' });
const words = (page: Page) => box(page).getByRole('textbox');
const resume = (page: Page) => page.getByRole('button', { name: 'Continue draft', exact: true });
const quick = async (page: Page) => {
  await expect(page.locator('.sync')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+j');
  await expect(words(page)).toBeFocused();
};
const enable = async (page: Page) => {
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('heading', { name: 'Draft recovery' }).click();
  await page.getByRole('button', { name: 'Keep drafts on this device' }).click();
  await expect(page.getByRole('button', { name: 'Turn off draft recovery' })).toBeVisible();
  await page.getByRole('link', { name: 'Home' }).click();
};

// Read back what would be left after a crash, separately from the open tab's memory.
function saved(page: Page) {
  return page.evaluate(() => new Promise<string[] | null>((resolve, reject) => {
    const db = indexedDB.open('swanflowy');
    db.onerror = () => reject(db.error);
    db.onsuccess = () => {
      const data = db.result.transaction('meta').objectStore('meta').get('drafts');
      data.onsuccess = () => resolve(data.result?.items.map((d: { text: string }) => d.text).sort() ?? null);
      data.onerror = () => reject(data.error);
      db.result.close();
    };
  }));
}

test('drafts stay off by default and a device can recover an unsent note offline', async ({ app, device, browserName }) => {
  const other = await device();
  await quick(app);
  await words(app).fill('Never stored');
  await words(app).press('Escape');
  expect(await saved(app)).toBeNull();
  await app.reload();
  await enable(app);
  await synced(app);
  await app.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await app.context().setOffline(true);
  await quick(app);
  await expect(words(app)).toHaveValue('');
  await box(app).getByRole('radio', { name: 'Note' }).click();
  await words(app).fill('Take the ferry\nBring tickets');
  await expect.poll(() => saved(app)).toEqual(['Take the ferry\nBring tickets']);
  const next = await app.context().newPage();
  const url = app.url();
  if (browserName === 'chromium') {
    // A hard stop gives the page no opportunity to save anything else.
    const session = await app.context().newCDPSession(app);
    const crash = app.waitForEvent('crash');
    void session.send('Page.crash').catch(() => {});
    await crash;
  }
  await app.close();
  await next.goto(url);
  const draft = next.getByRole('button', { name: 'Open draft in Quick add', exact: true });
  await expect(draft).toBeVisible();
  await next.getByRole('link', { name: 'Ideas' }).click();
  await expect(draft).toHaveCount(0);
  await quick(next);
  await expect(words(next)).toHaveValue('');
  await expect(resume(next)).toHaveCount(0);
  await words(next).press('Escape');
  await next.getByRole('link', { name: 'Home' }).click();
  await expect(next.getByText('Take the ferry', { exact: false })).toHaveCount(0);
  await draft.click();
  await resume(next).click();
  await expect(words(next)).toHaveValue('Take the ferry\nBring tickets');
  await expect(words(next)).toBeFocused();
  await expect(box(next).getByRole('radio', { name: 'Note' })).toBeChecked();
  await quick(other);
  await expect(words(other)).toHaveValue('');
  expect(await saved(other)).toBeNull();
  await box(next).getByRole('button', { name: 'Add', exact: true }).click();
  await expect.poll(() => saved(next)).toEqual([]);
  await expect(draft).toHaveCount(0);
  await next.context().setOffline(false);
  await synced(next);
  await next.reload();
  await quick(next);
  await expect(resume(next)).toHaveCount(0);
  await expect(words(next)).toHaveValue('');
});

const addPage = (page: Page) => page.getByRole('button', { name: 'Add a page…' }).click();
const notebook = (page: Page) => page.getByRole('button', { name: 'New notebook' }).click();
const draftSaved = (page: Page) => expect(page.getByText('Draft saved on this device')).toBeVisible();

test('turning on recovery leaves earlier notebook, Moments and fill-up drafts private to the tab', async ({ app }) => {
  await app.getByRole('link', { name: 'Notes' }).click();
  await write(app, 'First note');
  await synced(app);
  await notebook(app);
  await app.getByLabel('Name of the notebook').fill('Recipes');
  await app.goBack();
  await expect(app).toHaveURL(/#\/$/);
  await addPage(app);
  await app.getByLabel('Moments').fill('Ana');
  await app.getByRole('button', { name: /^Fill-ups/ }).click();
  await app.getByLabel('Price paid').fill('$35.');
  await app.goBack();
  await expect(app.getByLabel('Price paid')).toHaveCount(0);
  expect(await saved(app)).toBeNull();
  await enable(app);
  await addPage(app);
  await expect(app.getByLabel('Moments')).toHaveValue('Ana');
  await app.getByRole('button', { name: /^Fill-ups/ }).click();
  await expect(app.getByLabel('Price paid')).toHaveValue('$35.');
  expect(await saved(app)).toEqual([]);
});

test('notebook and Moments names resume separately after a reload', async ({ app }) => {
  await enable(app);
  await app.getByRole('link', { name: 'Notes' }).click();
  await write(app, 'First note');
  await synced(app);
  const name = app.getByLabel('Name of the notebook');
  const person = app.getByLabel('Moments');
  await notebook(app);
  await name.fill('Recipes ');
  await draftSaved(app);
  await app.goBack();
  await expect(app).toHaveURL(/#\/$/);
  await addPage(app);
  await person.fill('Ana ');
  await draftSaved(app);
  await app.reload();
  await app.getByRole('link', { name: 'Settings' }).click();
  await app.getByRole('heading', { name: 'Draft recovery' }).click();
  await app.getByText('Read saved drafts (2)').click();
  const copies = app.locator('.draft-copy');
  await expect(copies.filter({ hasText: 'Recipes' })).toContainText('New notebook');
  await expect(copies.filter({ hasText: 'Ana' })).toContainText('Moments');
  await app.getByRole('link', { name: 'Notes' }).click();
  await notebook(app);
  await expect(name).toHaveValue('');
  await resume(app).click();
  await expect(name).toHaveValue('Recipes ');
  await name.press('Enter');
  await expect(app.locator('.title .text')).toHaveText('Recipes');
  await expect.poll(() => saved(app)).toHaveLength(1);
  await addPage(app);
  await expect(person).toHaveValue('');
  await resume(app).click();
  await expect(person).toHaveValue('Ana ');
  await person.press('Escape');
  await expect.poll(() => saved(app)).toEqual([]);
});

test('a saved fill-up keeps unfinished numbers, day and checkbox until Cancel', async ({ app }) => {
  await enable(app);
  const open = async () => {
    await addPage(app);
    await app.getByRole('button', { name: /^Fill-ups/ }).click();
  };
  const form = app.getByRole('dialog', { name: 'Fill-up' });
  const car = form.getByLabel('Name of the car');
  const miles = form.getByLabel('Odometer');
  const gallons = form.getByLabel('Gallons');
  const price = form.getByLabel('Price paid');
  const date = form.getByLabel('Day');
  const full = form.getByLabel('Filled up');
  const yesterday = day(-1);
  await open();
  await car.fill('Wagon ');
  await miles.fill('41,200.7');
  await gallons.fill('10,');
  await price.fill('$35.');
  await date.fill(yesterday);
  await full.uncheck();
  await draftSaved(app);
  await app.reload();
  await app.getByRole('link', { name: 'Settings' }).click();
  await app.getByRole('heading', { name: 'Draft recovery' }).click();
  await app.getByText('Read saved drafts (1)').click();
  const copy = app.locator('.draft-copy');
  for (const detail of ['Fill-up', 'Wagon', '41,200.7', '10,', '$35.']) await expect(copy).toContainText(detail);
  await app.getByRole('link', { name: 'Home' }).click();
  await open();
  await expect(car).toHaveValue('');
  await expect(miles).toHaveValue('');
  await expect(full).toBeChecked();
  await resume(app).click();
  await expect(car).toHaveValue('Wagon ');
  await expect(miles).toHaveValue('41,200.7');
  await expect(gallons).toHaveValue('10,');
  await expect(price).toHaveValue('$35.');
  await expect(date).toHaveValue(yesterday);
  await expect(full).not.toBeChecked();
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => saved(app)).toEqual([]);
  await open();
  await full.uncheck();
  await draftSaved(app);
  await form.getByRole('button', { name: 'Discard draft' }).click();
  await expect(full).toBeChecked();
  await expect.poll(() => saved(app)).toEqual([]);
});

test('a fill-up for an existing car resumes with that car and clears on Add', async ({ app }) => {
  await enable(app);
  await write(app, 'Van\n  100 mi · 5 gal · $18.00 · Jan 2, 2025\nWagon\n  110 mi · 5 gal · $20.00 · Jan 1, 2025');
  await synced(app);
  const open = async () => {
    await quick(app);
    await box(app).getByRole('radio', { name: 'Fill-up' }).click();
  };
  const form = app.getByRole('dialog', { name: 'Fill-up' });
  const car = form.getByRole('combobox');
  await open();
  await car.selectOption({ label: 'Wagon' });
  await draftSaved(app);
  await app.reload();
  await open();
  await expect(car.locator('option:checked')).toHaveText('Van');
  await resume(app).click();
  await expect(car.locator('option:checked')).toHaveText('Wagon');
  await form.getByLabel('Odometer').fill('140');
  await form.getByLabel('Gallons').fill('6');
  await form.getByLabel('Price paid').fill('25');
  await form.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(app.locator('.toast')).toContainText('Added to Wagon');
  await expect.poll(() => saved(app)).toEqual([]);
});

test('two tabs keep separate drafts and clearing one leaves the other alone', async ({ app }) => {
  await enable(app);
  const other = await app.context().newPage();
  await other.goto(app.url());
  await quick(app);
  await words(app).fill('First');
  await expect.poll(() => saved(app)).toEqual(['First']);
  await quick(other);
  await expect(words(other)).toHaveValue('');
  await words(other).fill('Second');
  await expect.poll(() => saved(app)).toEqual(['First', 'Second']);
  await words(other).fill('');
  await expect.poll(() => saved(app)).toEqual(['First']);
  await app.close();
  // WebKit can still report the closed tab's draft lock when the next page checks for a previous draft.
  await expect.poll(() => other.evaluate(async () =>
    (await navigator.locks.query()).held?.filter((lock) => lock.name?.startsWith('draft:')).length)).toBe(1);
  await other.reload();
  await expect(other.getByRole('button', { name: 'Open draft in Quick add', exact: true })).toBeVisible();
  await quick(other);
  await resume(other).click();
  await expect(words(other)).toHaveValue('First');
  await other.getByRole('button', { name: 'Discard draft', exact: true }).click();
  await expect.poll(() => saved(other)).toEqual([]);
  await expect(words(other)).toHaveValue('');
});

test('the heading cannot take focus back from the first priority as the dialog opens', async ({ app }) => {
  await enable(app);
  await app.clock.setFixedTime(new Date('2027-06-11T19:00:00'));
  await app.getByRole('link', { name: 'Today' }).click();
  await app.evaluate(() => {
    // Take the first opportunity to write, without waiting for a second frame.
    const observer = new MutationObserver(() => {
      const field = document.querySelector<HTMLInputElement>('[aria-label="Something new for tomorrow"]');
      if (!field) return;
      observer.disconnect();
      document.body.dataset.headingReady = String(document.activeElement === document.querySelector('.closing h2'));
      field.focus();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await app.getByRole('button', { name: 'Close the day…' }).click();
  await expect(app.locator('body')).toHaveAttribute('data-heading-ready', 'true');
  await expect(app.getByLabel('Something new for tomorrow')).toBeFocused();
  await app.keyboard.type('Train');
  await expect.poll(() => saved(app)).toEqual(['Train']);
});

test('the unfinished priority is offered for its own day and is only added once', async ({ app }) => {
  await enable(app);
  await app.clock.setFixedTime(new Date('2027-06-11T19:00:00'));
  await app.getByRole('link', { name: 'Today' }).click();
  const close = app.getByRole('button', { name: 'Close the day…' });
  const first = app.getByLabel('Something new for tomorrow');
  await close.click();
  await first.fill('Reserve the court');
  await expect.poll(() => saved(app)).toEqual(['Reserve the court']);
  await app.reload();
  await close.click();
  await expect(first).toHaveValue('');
  await resume(app).click();
  await expect(first).toHaveValue('Reserve the court');
  await first.press('Enter');
  await expect.poll(() => saved(app)).toEqual([]);
  await expect(app.getByRole('dialog').getByText('Reserve the court')).toHaveCount(1);
  await app.getByRole('button', { name: 'Stop here' }).click();
  await close.click();
  await expect(resume(app)).toHaveCount(0);
  await expect(app.getByRole('dialog').getByText('Reserve the court')).toHaveCount(1);
});

test('turning recovery off clears every saved copy without taking words out of an open field', async ({ app }) => {
  await enable(app);
  const other = await app.context().newPage();
  await other.goto(app.url());
  // Give the newly opened tab keyboard focus before using the shortcut.
  await other.getByRole('button', { name: 'Quick add', exact: true }).focus();
  await quick(other);
  await words(other).fill('Keep the window open');
  await expect.poll(() => saved(app)).toEqual(['Keep the window open']);
  await app.getByRole('link', { name: 'Settings' }).click();
  await app.getByRole('heading', { name: 'Draft recovery' }).click();
  await app.getByText('Read saved drafts (1)').click();
  await expect(app.locator('.draft-copy')).toContainText('Keep the window open');
  const turnOff = app.getByRole('button', { name: 'Turn off draft recovery' });
  await turnOff.click();
  await app.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await saved(app)).toEqual(['Keep the window open']);
  await turnOff.click();
  await app.getByRole('button', { name: 'Delete drafts and turn off' }).click();
  await expect.poll(() => saved(app)).toBeNull();
  await expect(box(other).locator('.draft-recovery')).toHaveCount(0);
  await expect(words(other)).toHaveValue('Keep the window open');
  await words(other).fill('Still private');
  await app.getByRole('button', { name: 'Keep drafts on this device' }).click();
  await expect(box(other).locator('.draft-recovery')).toBeVisible();
  expect(await saved(app)).toEqual([]);
  await words(other).fill('New words after the choice');
  await expect.poll(() => saved(app)).toEqual(['New words after the choice']);
});

test('signing out clears drafts even while another tab is writing', async ({ app }) => {
  await enable(app);
  const other = await app.context().newPage();
  await other.goto(app.url());
  await quick(other);
  await words(other).pressSequentially('Private words');
  await expect.poll(() => saved(app)).toEqual(['Private words']);
  await app.getByRole('link', { name: 'Settings' }).click();
  await app.getByRole('heading', { name: 'Signed-in devices' }).click();
  await app.getByRole('button', { name: 'Sign out here' }).click();
  await expect(app.getByText(/also deletes saved drafts/)).toBeVisible();
  await app.getByRole('button', { name: 'Sign out', exact: true }).click();
  for (const page of [app, other]) {
    await expect(page.locator('.welcome')).toBeVisible();
    expect(await saved(page)).toBeNull();
  }
});

test('an interrupted save leaves the previous draft intact and shows when writing works again', async ({ app }) => {
  await enable(app);
  await quick(app);
  await words(app).fill('Previous');
  await expect(box(app)).toContainText('Draft saved on this device');
  await app.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === 'meta' && key === 'drafts') {
        IDBObjectStore.prototype.put = put;
        this.transaction.abort();
      }
      return put.call(this, value, key);
    };
  });
  await words(app).fill('Unfinished');
  await expect(box(app).getByRole('alert')).toContainText('Couldn’t save');
  expect(await saved(app)).toEqual(['Previous']);
  await expect(words(app)).toHaveValue('Unfinished');
  await words(app).fill('Finished');
  await expect(box(app)).toContainText('Draft saved on this device');
  expect(await saved(app)).toEqual(['Finished']);
});

test('only one tab can continue the same draft, with a reminder to attach the file again', async ({ app }) => {
  await enable(app);
  await quick(app);
  const chooser = app.waitForEvent('filechooser');
  await box(app).getByRole('button', { name: 'Attach file' }).click();
  await (await chooser).setFiles({ name: 'tickets.txt', mimeType: 'text/plain', buffer: Buffer.from('two seats') });
  await expect(box(app)).toContainText('tickets.txt');
  await words(app).fill('Print these');
  await expect(box(app)).toContainText('Draft saved on this device');
  await app.reload();
  const other = await app.context().newPage();
  await other.goto(app.url());
  for (const page of [app, other]) {
    await quick(page);
    await expect(resume(page)).toBeVisible();
  }
  await resume(other).click();
  await expect(words(other)).toHaveValue('Print these');
  await expect(box(other)).toContainText('Choose the files again.');
  await expect(box(other)).not.toContainText('tickets.txt');
  await resume(app).click();
  await expect(resume(app)).toHaveCount(0);
  await expect(words(app)).toHaveValue('');
  await words(app).fill('Another list');
  await expect.poll(() => saved(app)).toEqual(['Another list', 'Print these']);
});

test('discarding an unfinished capture also removes the files meant for it', async ({ app }) => {
  await enable(app);
  await quick(app);
  const chooser = app.waitForEvent('filechooser');
  await box(app).getByRole('button', { name: 'Attach file' }).click();
  await (await chooser).setFiles({ name: 'old.txt', mimeType: 'text/plain', buffer: Buffer.from('earlier') });
  await expect(box(app)).toContainText('old.txt');
  await words(app).fill('Old');
  await box(app).getByRole('button', { name: 'Discard draft' }).click();
  await expect(words(app)).toHaveValue('');
  await expect(box(app)).not.toContainText('old.txt');
  await expect(box(app).getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
  await expect.poll(() => saved(app)).toEqual([]);
});

withFiles('a full disk leaves the words and photo in Quick add for a single retry', async ({ app, server }) => {
  await enable(app);
  await app.getByRole('link', { name: 'Inbox' }).click();
  await write(app, 'Already here');
  await synced(app);
  await quick(app);
  await words(app).fill('Keep these');
  await pasteFiles(app, 'ticket.txt', 'photo.png');
  await expect(box(app)).toContainText('Draft saved on this device');
  const uploads: string[] = [];
  app.on('response', (r) => { if (r.ok() && r.request().method() === 'PUT') uploads.push(r.url()); });
  await app.evaluate(() => {
    // Give Back a chance to arrive while reading the first file.
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      File.prototype.arrayBuffer = read;
      await new Promise<void>((done) => addEventListener('read-file', () => done(), { once: true }));
      return read.call(this);
    };
    const put = IDBObjectStore.prototype.put;
    let files = 0;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === 'blobs' && ++files === 2) {
        IDBObjectStore.prototype.put = put;
        sessionStorage.full = 'yes';
        throw new DOMException('Storage is full', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    };
  });
  await words(app).press('Enter');
  await expect(box(app)).toContainText('Saving files');
  await app.keyboard.press('Escape');
  await expect(box(app)).toBeVisible();
  await app.goBack();
  await expect(box(app)).toBeVisible();
  await app.evaluate(() => dispatchEvent(new Event('read-file')));
  await expect.poll(() => app.evaluate(() => sessionStorage.full)).toBe('yes');
  await expectOutline(app, 'Already here');
  await expect(box(app).getByRole('alert')).toContainText('space');
  await app.locator('.veil').click({ position: { x: 8, y: 8 } });
  await expect(words(app)).toHaveValue('Keep these');
  for (const name of ['ticket.txt', 'photo.png']) await expect(box(app).getByRole('button', { name: 'Remove ' + name })).toBeVisible();
  expect(await saved(app)).toEqual(['Keep these']);
  expect(uploads).toEqual([]);
  const count = await app.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('swanflowy');
    open.onerror = reject;
    open.onsuccess = () => {
      const count = open.result.transaction('blobs').objectStore('blobs').count();
      count.onerror = reject;
      count.onsuccess = () => { open.result.close(); resolve(count.result); };
    };
  }));
  expect(count).toBe(0);
  // Playwright's offline switch in WebKit also stops local file reads.
  await server.stop();
  await box(app).locator('form').evaluate((form: HTMLFormElement) => { form.requestSubmit(); form.requestSubmit(); });
  await expect(box(app)).toHaveCount(0);
  await expect.poll(() => saved(app)).toEqual([]);
  await expect(app.locator('.attachment')).toContainText('ticket.txt');
  await expect(app.getByRole('button', { name: 'Enlarge photo.png' })).toBeVisible();
  await server.start();
  await app.evaluate(() => dispatchEvent(new Event('online')));
  await synced(app);
  await expect.poll(() => uploads.length).toBe(2);
  await app.reload();
  await expect(app.locator('.outline .row')).toHaveCount(2);
  await expect(bullet(app, 'Keep these').locator('.attachment')).toContainText('ticket.txt');
  await expect(app.getByRole('button', { name: 'Enlarge photo.png' })).toBeVisible();
});

test('reopening Quick add on the same page keeps the words and the chosen place', async ({ app }) => {
  await write(app, 'Projects');
  await bullet(app, 'Projects').locator('> .line .bullet').click();
  await expect(app.locator('.title .text')).toHaveText('Projects');
  await quick(app);
  await words(app).fill('Take a photo');
  for (const name of ['Notes', 'Inbox']) {
    await box(app).locator('.place').click();
    await app.getByRole('option', { name, exact: true }).click();
    await expect(box(app).locator('.place')).toHaveText('Goes to ' + name);
    await words(app).press('Escape');
    await quick(app);
    await expect(words(app)).toHaveValue('Take a photo');
    await expect(box(app).locator('.place')).toHaveText('Goes to ' + name);
  }
  await words(app).press('Enter');
  await quick(app);
  await expect(words(app)).toHaveValue('');
  await expect(box(app).locator('.place')).toHaveText('Goes to Projects');
  await words(app).press('Escape');
  await app.getByRole('link', { name: 'Inbox' }).click();
  await expect(bullet(app, 'Take a photo')).toBeVisible();
});

test('a deleted destination keeps the words in Quick add until another place is chosen offline', async ({ app, server }) => {
  await write(app, 'Projects');
  await quick(app);
  await words(app).fill('Take a photo');
  await box(app).locator('.place').click();
  await app.getByRole('option', { name: 'Projects', exact: true }).click();
  await expect(box(app).locator('.place')).toHaveText('Goes to Projects');
  await words(app).press('Escape');
  await synced(app);
  await app.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await server.stop();
  await menu(app, 'Projects', 'Delete');
  await expect(bullet(app, 'Projects')).toHaveCount(0);
  await quick(app);
  await expect(words(app)).toHaveValue('Take a photo');
  await box(app).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(words(app)).toHaveValue('Take a photo');
  await expect(box(app).getByRole('alert')).toContainText('Choose another place');
  await box(app).locator('.place').click();
  await app.getByRole('option', { name: 'Inbox', exact: true }).click();
  await expect(box(app).getByRole('alert')).toHaveCount(0);
  await words(app).press('Enter');
  await app.getByRole('link', { name: 'Inbox' }).click();
  await expect(bullet(app, 'Take a photo')).toBeVisible();
  await app.getByRole('link', { name: 'Trash' }).click();
  await expect(app.locator('.trash .entry')).toContainText('Projects');
  await expect(app.locator('.trash .entry')).not.toContainText('inside');
});

test('after a move from Today the draft comes back at its chosen destination', async ({ app }) => {
  await write(app, 'Projects');
  await enable(app);
  const moveTo = async (name: string) => {
    await box(app).locator('.place').click();
    await app.getByRole('option', { name, exact: true }).click();
    await expect(box(app).locator('.place')).toHaveText('Goes to ' + name);
    await expect(box(app)).toContainText('Draft saved on this device');
    await app.reload();
  };
  await app.getByRole('link', { name: 'Today' }).click();
  await quick(app);
  await words(app).fill('Take a photo');
  await moveTo('Projects');
  await app.getByRole('link', { name: 'Home' }).click();
  await bullet(app, 'Projects').locator('> .line .bullet').click();
  await expect(app.locator('.title .text')).toHaveText('Projects');
  await quick(app);
  await resume(app).click();
  await expect(words(app)).toHaveValue('Take a photo');
  await expect(box(app).getByTitle('No date')).toHaveText('Today');
  await moveTo('Notes');
  await app.getByRole('link', { name: 'Notes' }).click();
  await quick(app);
  await resume(app).click();
  await expect(words(app)).toHaveValue('Take a photo');
  await expect(box(app).getByRole('radio', { name: 'To-do' })).toBeChecked();
  await expect(box(app).locator('.place')).toHaveText('Goes to Notes');
  await words(app).press('Enter');
  await expect(bullet(app, 'Take a photo')).toBeVisible();
  await expect.poll(() => saved(app)).toEqual([]);
});

test('copies omit unsubmitted drafts and opening a share does not replace them', async ({ app, server }) => {
  await write(app, 'Export this outline');
  await enable(app);
  await quick(app);
  await words(app).fill('Private draft');
  await expect(box(app)).toContainText('Draft saved on this device');
  await words(app).press('Escape');
  await app.goto(server.url + '/#/add?as=todo&text=From%20outside');
  await expect(words(app)).toHaveValue('From outside');
  await words(app).fill('External draft');
  await words(app).press('Escape');
  expect(await saved(app)).toEqual(['Private draft']);
  await app.getByRole('link', { name: 'Settings' }).click();
  await part(app, 'Copy and export');
  const download = app.waitForEvent('download');
  await app.getByRole('button', { name: 'Save a copy' }).click();
  const files = await readZip(new Blob([new Uint8Array(readFileSync(await (await download).path()))]));
  expect(files.map((file) => file.name).sort()).toEqual(['for-other-apps.opml', 'swanflowy.json']);
  for (const file of files) {
    const text = await (await file.read()).text();
    expect(text).toContain('Export this outline');
    expect(text).not.toContain('Private draft');
    expect(text).not.toContain('External draft');
  }
});

test('Add keeps the draft if the outline cannot be saved offline', async ({ app }) => {
  await enable(app);
  await synced(app);
  await app.context().setOffline(true);
  await quick(app);
  await words(app).fill('Keep until written');
  await expect(box(app)).toContainText('Draft saved on this device');
  await app.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'ops') throw new DOMException('Disk full', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await words(app).press('Enter');
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /Disk full/);
  await expect(app.locator('.toast')).toContainText('Couldn’t remove the saved draft');
  expect(await saved(app)).toEqual(['Keep until written']);
});

test('visiting the chosen list leaves a moved draft available where it began', async ({ app }) => {
  await write(app, 'Projects');
  const project = async () => {
    await app.getByRole('complementary', { name: 'Menu' }).getByRole('link', { name: 'Home' }).click();
    await bullet(app, 'Projects').locator('> .line .bullet').click();
    await expect(app.locator('.title .text')).toHaveText('Projects');
    await quick(app);
  };
  const notes = async () => {
    await app.getByRole('link', { name: 'Notes' }).click();
    await quick(app);
  };
  await project();
  await words(app).fill('Plan the route');
  await box(app).locator('.place').click();
  await app.getByRole('option', { name: 'Notes', exact: true }).click();
  await words(app).press('Escape');
  await notes();
  await expect(words(app)).toHaveValue('Plan the route');
  await words(app).press('Escape');
  await project();
  await expect(words(app)).toHaveValue('Plan the route');
  await expect(box(app).locator('.place')).toHaveText('Goes to Notes');
});

withFiles('the photo and its new bullet share the last space on disk', async ({ app }) => {
  await quick(app);
  await words(app).fill('Blue sky');
  await pasteFiles(app, 'sky.png');
  await app.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'ops') {
        IDBObjectStore.prototype.put = put;
        sessionStorage.noRoom = 'yes';
        throw new DOMException('Storage is full', 'QuotaExceededError');
      }
      return put.apply(this, args);
    };
  });
  await words(app).press('Enter');
  await expect.poll(() => app.evaluate(() => sessionStorage.noRoom)).toBe('yes');
  await expect(words(app)).toHaveValue('Blue sky');
  await expect(box(app).getByRole('button', { name: 'Remove sky.png' })).toBeVisible();
  await expect(box(app).getByRole('alert')).toContainText('space');
  await words(app).press('Enter');
  await expect(box(app)).toHaveCount(0);
  await synced(app);
  await app.reload();
  await app.getByRole('link', { name: 'Inbox' }).click();
  await expectOutline(app, 'Blue sky');
  await expect(app.getByRole('button', { name: 'Enlarge sky.png' })).toBeVisible();
});

test('a form warns after Back until a failed draft save has succeeded', async ({ app }) => {
  await enable(app);
  await addPage(app);
  const person = app.getByLabel('Moments');
  const warns = () => app.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })));
  await app.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'meta' && args[1] === 'drafts') {
        IDBObjectStore.prototype.put = put;
        throw new DOMException('Disk full', 'QuotaExceededError');
      }
      return put.apply(this, args);
    };
  });
  await person.fill('Ana');
  await expect(app.getByRole('alert')).toContainText('Keep this tab open');
  await app.goBack();
  await expect(person).toHaveCount(0);
  expect(await warns()).toBe(true);
  await addPage(app);
  await expect(person).toHaveValue('Ana');
  await draftSaved(app);
  await app.goBack();
  await expect(person).toHaveCount(0);
  await expect.poll(warns).toBe(false);
});

test('a notebook name remains reachable after a restart without any notes', async ({ app }) => {
  await enable(app);
  await app.getByRole('link', { name: 'Notes' }).click();
  await write(app, 'First note');
  await notebook(app);
  const name = app.getByLabel('Name of the notebook');
  await name.fill('Recipes');
  await menu(app, 'First note', 'Delete');
  await synced(app);
  await app.reload();
  await expect(app.getByRole('button', { name: 'New notebook' })).toBeVisible();
  await notebook(app);
  await resume(app).click();
  await expect(name).toHaveValue('Recipes');
  await expect(name).toBeFocused();
  await name.press('Escape');
  await expect.poll(() => saved(app)).toEqual([]);
});

test('signing out in another tab cannot leave a saved Moments name visible behind a reload warning', async ({ app }) => {
  await enable(app);
  const other = await app.context().newPage();
  await other.goto(app.url());
  await synced(other);
  await addPage(other);
  const person = other.getByLabel('Moments');
  await person.click();
  await person.pressSequentially('Private name');
  await draftSaved(other);
  const warnings: string[] = [];
  other.on('dialog', async (dialog) => {
    warnings.push(dialog.type());
    // A person choosing Stay should not be able to keep using a signed-out tab.
    await dialog.dismiss();
  });
  await app.getByRole('link', { name: 'Settings' }).click();
  await app.getByRole('heading', { name: 'Signed-in devices' }).click();
  await app.getByRole('button', { name: 'Sign out here' }).click();
  await app.getByRole('button', { name: 'Sign out', exact: true }).click();
  await other.bringToFront();
  await expect(app.locator('.welcome')).toBeVisible();
  await expect(other.locator('.welcome')).toBeVisible();
  await expect(person).toHaveCount(0);
  expect(warnings).toEqual([]);
});

// An unrelated writer can be holding the IndexedDB transaction lock. Hold it with
// reads only, so the actual take and both app writes still use the normal path.
async function pauseMetadata(page: Page) {
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('swanflowy');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('meta', 'readwrite');
      const meta = tx.objectStore('meta');
      let paused = true;
      const stop = () => { paused = false; };
      window.addEventListener('release-test-lock', stop, { once: true });
      const fallback = setTimeout(stop, 10000);
      tx.oncomplete = tx.onabort = () => { clearTimeout(fallback); db.close(); };
      const hold = () => {
        meta.get('unused-test-key').onsuccess = () => {
          if (paused) hold();
          resolve();
        };
      };
      hold();
    };
  }));
}

test('typing during a delayed Continue keeps the newer Moments name after Back', async ({ app }) => {
  await enable(app);
  await addPage(app);
  const person = app.getByLabel('Moments');
  await person.fill('Earlier draft');
  await draftSaved(app);
  await app.reload();
  await addPage(app);
  await expect(person).toHaveValue('');
  await expect(resume(app)).toBeVisible();
  await pauseMetadata(app);
  try {
    await resume(app).click();
    await expect(resume(app)).toBeDisabled();
    await person.fill('Newer draft');
    await expect(person).toHaveValue('Newer draft');
  } finally {
    await app.evaluate(() => { window.dispatchEvent(new Event('release-test-lock')); });
  }
  await draftSaved(app);
  await expect(person).toHaveValue('Newer draft');
  await app.goBack();
  await expect(person).toHaveCount(0);
  await addPage(app);
  await expect(person).toHaveValue('Newer draft');
});
