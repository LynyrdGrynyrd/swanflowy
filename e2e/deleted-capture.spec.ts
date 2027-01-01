import type { Page } from '@playwright/test';
import { addTo, INBOX, NOTES, Outline, remove } from '@swanflowy/core';
import { bullet, caretIn, exchange, expect, pasteFiles, synced, test, withFiles, write, type TestServer } from './fixtures.ts';

const box = (page: Page) => page.getByRole('dialog', { name: 'Quick add' });
const field = (page: Page) => box(page).getByRole('textbox');
const submit = (page: Page) => box(page).getByRole('button', { name: 'Add', exact: true }).click();
const restore = (page: Page) => page.getByRole('button', { name: 'Restore Notes' });

async function choose(page: Page, name: string) {
  await box(page).locator('.place').click();
  await page.getByRole('option', { name, exact: true }).click();
  await expect(box(page).locator('.place')).toHaveText('Goes to ' + name);
}

async function started(page: Page, server: TestServer) {
  await write(page, 'Original note');
  await synced(page);
  const other = new Outline();
  await exchange(other, page, server);
  await page.keyboard.press('ControlOrMeta+j');
  await field(page).fill('Keep the ticket');
  await choose(page, 'Notes');
  await expect(box(page)).toContainText('Draft saved on this device');
  return async () => {
    other.run(remove(other, [NOTES]));
    await exchange(other, page, server);
    await expect(restore(page)).toBeVisible();
    return other;
  };
}

async function check(page: Page, server: TestServer, other: Outline, text: string) {
  await expect(box(page).getByRole('alert')).toContainText('Choose another place');
  await expect(field(page)).toHaveValue(text);
  await expect(restore(page)).toBeVisible();
  await choose(page, 'Inbox');
  await expect(box(page).getByRole('alert')).toHaveCount(0);
  await submit(page);
  await expect(box(page)).toHaveCount(0);
  await synced(page);
  await exchange(other, page, server);
  expect(other.isDeleted(NOTES)).toBe(true);
  expect(other.children(NOTES).map((id) => other.get(id)?.text)).toEqual(['Original note']);
  const inbox = other.children(INBOX).map((id) => other.get(id)!);
  expect(inbox.map((n) => n.text)).toEqual([text]);
  return inbox[0]!;
}

test('a recovered Quick add draft for deleted Notes stays editable until it is filed elsewhere', async ({ app, server }) => {
  const trash = await started(app, server);
  await field(app).press('Escape');
  const other = await trash();
  await app.reload();
  await expect(restore(app)).toBeVisible();
  await app.getByRole('button', { name: 'Open draft in Quick add' }).click();
  await box(app).getByRole('button', { name: 'Continue draft' }).click();
  await expect(box(app).locator('.place')).toHaveText('Goes to Notes');
  await expect(field(app)).toHaveValue('Keep the ticket');
  await field(app).fill('Keep both tickets');
  await submit(app);
  await check(app, server, other, 'Keep both tickets');
});

withFiles('deleting Notes as Quick add reads a file keeps the file and words for one retry', async ({ app, server }) => {
  const trash = await started(app, server);
  await pasteFiles(app, 'ticket.txt');
  await expect(box(app)).toContainText('ticket.txt');
  await app.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      File.prototype.arrayBuffer = read;
      await new Promise<void>((done) => addEventListener('read-file', () => done(), { once: true }));
      return read.call(this);
    };
  });
  await submit(app);
  await expect(box(app)).toContainText('Saving files');
  const other = await trash();
  await app.evaluate(() => dispatchEvent(new Event('read-file')));
  await expect(box(app).getByRole('alert')).toContainText('Choose another place');
  await expect(box(app).getByRole('button', { name: 'Remove ticket.txt' })).toBeVisible();
  const kept = await check(app, server, other, 'Keep the ticket');
  expect(kept.files.map((f) => f.name)).toEqual(['ticket.txt']);
  const file = await app.request.get(server.url + '/api/files/' + kept.files[0]!.hash);
  expect(await file.text()).toBe('milk');
});

test('a New page suggestion cannot restore Notes after another device deletes it', async ({ app, server }) => {
  const other = new Outline();
  other.run(addTo(other, NOTES, [{ text: 'Original note', children: [] }]).drafts);
  other.run(addTo(other, INBOX, [{ text: 'Read', children: [] }]).drafts);
  await exchange(other, app, server);
  await app.locator('aside').getByRole('link', { name: 'Inbox' }).click();
  await caretIn(app, 'Read');
  await app.keyboard.type(' [[Tickets');
  const create = app.getByRole('option', { name: /New page “Tickets”/ });
  await expect(create).toBeVisible();
  other.run(remove(other, [NOTES]));
  other.run(addTo(other, INBOX, [{ text: 'Seen from phone', children: [] }]).drafts);
  await exchange(other, app, server);
  await expect(bullet(app, 'Seen from phone')).toBeVisible();
  await create.click();
  await expect(app.locator('.toast')).toContainText('Restore Notes');
  await expect(bullet(app, 'Read')).toContainText('Read [[Tickets');
  await app.keyboard.type(' for two');
  await expect(bullet(app, 'Read')).toContainText('Read [[Tickets for two');
  await expect(app.getByRole('option', { name: /New page/ })).toHaveCount(0);
  await synced(app);
  await exchange(other, app, server);
  expect(other.isDeleted(NOTES)).toBe(true);
  expect(other.children(NOTES).map((id) => other.get(id)?.text)).toEqual(['Original note']);
});
