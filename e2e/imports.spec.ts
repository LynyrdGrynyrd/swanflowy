import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { blankNode, ROOT } from '@swanflowy/core';
import { makeZip } from '../app/test/make-zip.ts';
import { attach, bullet, choose, expect, expectOutline, outlineOf, part, PASSWORD, PNG, synced, test, TestServer, write } from './fixtures.ts';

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
  await expect(app.locator('.toast')).toHaveText(/Saved a copy of everything/);
  const copy = { name: 'copy.zip', mimeType: 'application/zip', buffer: readFileSync(await saved.path()) };

  // Another server, with something of its own.
  const empty = new TestServer();
  await empty.start();
  try {
    const context = await app.context().browser()!.newContext();
    const other = await context.newPage();
    await context.request.post(`${empty.url}/api/setup`, { data: { password: PASSWORD, code: empty.code, device: 'New' }, headers: { 'x-swanflowy': '1' } });
    await other.goto(`${empty.url}/#/`);
    await other.waitForSelector('.outline');
    await write(other, 'Mine');
    const bring = async () => {
      await other.goto(`${empty.url}/#/settings`);
      await part(other, 'Bring things over');
      await other.getByText('From a copy of Swanflowy').click();
      await choose(other, () => other.getByRole('button', { name: 'Choose the copy' }).click(), copy);
    };
    await bring();
    await expect(other.locator('.toast')).toContainText('Brought back 3 bullets');
    await other.goto(`${empty.url}/#/`);
    await expect.poll(async () => (await outlineOf(other)).sort()).toEqual(['  Pack', 'House', 'Mine', 'Trip']);
    await expect(bullet(other, 'Pack').locator('img')).toBeVisible();
    await bring();
    await expect(other.locator('.toast')).toContainText('here already');
    await context.close();
  } finally {
    await empty.dispose();
  }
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
  await expect(app.locator('.toast')).toContainText('Brought back 3 bullets. 2 damaged files left out');
  await synced(app);
  const statuses = await Promise.all(files.map(async ({ hash }) => (await app.request.get(`${server.url}/api/files/${hash}`)).status()));
  expect(statuses).toEqual([404, 404, 200]);

  // A second copy, in which one of them is whole. Its bullet is here by now.
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Bring things over');
  await app.getByText('From a copy of Swanflowy').click();
  const [again] = await Promise.all([app.waitForEvent('filechooser'), app.getByRole('button', { name: 'Choose the copy' }).click()]);
  const whole = makeZip({ 'swanflowy.json': JSON.stringify({ app: 'swanflowy', copy: 1, nodes }), [contract]: 'a contract', [letter]: 'A letter', [recipe]: 'a recipe' });
  await again.setFiles({ name: 'copy.zip', mimeType: 'application/zip', buffer: whole });
  await expect(app.locator('.toast')).toHaveText(/^Brought back 1 file of bullets that are here\. 1 damaged file left out/);
  await expect.poll(async () => (await app.request.get(`${server.url}/api/files/${files[0]!.hash}`)).text()).toBe('a contract');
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
