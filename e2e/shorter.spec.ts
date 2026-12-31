import { devices, type Locator } from '@playwright/test';
import { bullet, expect, expectOutline, inMenu, part, synced, test, write } from './fixtures.ts';

test('the menu of a bullet shows what is used most, and the rest after More…', async ({ app, device }) => {
  const phone = await device(devices['Pixel 7']);
  await write(phone, 'Piranesi');
  const actions = phone.getByRole('button', { name: 'More', exact: true });
  await phone.locator('.text', { hasText: 'Piranesi' }).tap();
  await actions.tap();
  const lines = phone.locator('.menu .list span');
  await expect(inMenu(phone, 'Priority 1'), 'only for a to-do').toHaveCount(0);
  await expect(lines).toHaveText(['Complete', 'To-do', 'Add note', 'Date or reminder…', 'Attach file…', 'Select several', 'Move to…', 'More…', 'Delete']);
  await inMenu(phone, 'More…').tap();
  await expect(inMenu(phone, 'More…')).toHaveCount(0);
  await expect(lines.last()).toHaveText('Delete');
  for (const name of ['Star', 'Duplicate', 'Copy link', 'History…', 'Heading 1', 'Priority 1']) await expect(inMenu(phone, name)).toBeVisible();
  // Each menu starts short again.
  await phone.keyboard.press('Escape');
  await actions.tap();
  await expect(lines).toHaveCount(9);
  await phone.keyboard.press('Escape');

  // With keys only: the last line but one, and on to what came after it.
  await synced(phone);
  await expectOutline(app, 'Piranesi');
  await bullet(app, 'Piranesi').locator('.bullet').first().click({ button: 'right' });
  await app.keyboard.press('ArrowUp');
  await expect(app.locator(':focus')).toContainText('Delete');
  await app.keyboard.press('ArrowUp');
  await app.keyboard.press('Enter');
  await expect(app.getByRole('menuitemradio', { name: 'To-do' })).toBeVisible();
  await app.getByRole('menuitemradio', { name: 'To-do' }).press('Enter');
  await expect(bullet(app, 'Piranesi').getByRole('checkbox')).toBeVisible();
  // Now it has priorities. They are one line, above the others.
  await bullet(app, 'Piranesi').locator('.bullet').first().click({ button: 'right' });
  await app.keyboard.press('ArrowUp');
  await app.keyboard.press('ArrowRight');
  await app.keyboard.press('Enter');
  await expect(bullet(app, 'Piranesi').locator('> .line')).toHaveClass(/ p\d/);
});

test('settings: one line for each part, which says how it stands', async ({ app, server }) => {
  const asked: string[] = [];
  app.on('request', (r) => asked.push(new URL(r.url()).pathname));
  await app.goto(`${server.url}/#/settings`);
  await expect(app.locator('.part[open], .settings input')).toHaveCount(0);
  // Also once the app is kept for offline use, when almost every address opens the app.
  await app.waitForFunction(() => navigator.serviceWorker.controller);
  const [licenses] = await Promise.all([app.waitForEvent('popup'), app.getByRole('link', { name: 'Licenses' }).click()]);
  for (const words of ['react-dom', 'SIL OPEN FONT LICENSE', 'AndroidX']) await expect(licenses.locator('body')).toContainText(words);
  await licenses.close();
  await expect(app.locator('.part', { hasText: 'Backups' }).locator('small')).toHaveText('On one disk');
  // What the server gets from others is in one, and three of those are about the same answer.
  expect(asked.filter((path) => path === '/api/services')).toHaveLength(0);
  await part(app, 'Other services');
  await expect(app.locator('.part .part', { hasText: 'Links' }).locator('small')).toHaveText('On');
  expect(asked.filter((path) => path === '/api/services')).toHaveLength(1);
  const look = app.locator('.part', { hasText: 'Appearance' });
  await part(app, 'Appearance');
  await app.getByRole('radio', { name: 'Dark' }).click();
  await expect(look.locator('small')).toHaveText('Dark');
  await part(app, 'Appearance');
  await expect(app.getByRole('radio')).toHaveCount(0);
  await app.route('**/api/backups', (r) => r.fulfill({ json: { made: null, second: null, problem: 'The nightly backup failed: disk full' } }));
  await app.reload();
  await expect(app.locator('.part', { hasText: 'Backups' }).locator('small')).toHaveText('Need attention');
  await part(app, 'Backups');
  await expect(app.getByRole('alert')).toContainText('disk full');
  // So does what the server gets from others, or hands on to them.
  const problem = 'The key is not right any more';
  await app.route('**/api/services', (r) => r.fulfill({ json: {
    titles: true, tags: true, canTag: true, problem, weather: { place: 'Springfield, Ohio, United States', problem }, lubelogger: { url: 'http://cars.example', hasKey: true, vehicles: [], problem },
  } }));
  await app.reload();
  await part(app, 'Other services');
  for (const name of ['Weather', 'Links', 'LubeLogger'] as const) {
    await expect(app.locator('.part .part', { hasText: name }).locator('small').first()).toHaveText('Need attention');
    await part(app, name);
    await expect(app.locator('.part .part', { hasText: name })).toContainText(`Last time: ${problem}`);
  }
});

test('words that are spread over a list and what is in it', async ({ app }) => {
  await write(app, `
    Trip to Norway
      Book the cabin
      Packing
    Garden
  `);
  await app.locator('.search input').fill('norway cabin');
  await expectOutline(app, `
    Trip to Norway
      Book the cabin
  `);
});

test('after days without the server, the app says so', async ({ app }) => {
  await write(app, 'Milk');
  await synced(app);
  const notice = app.locator('.banner');
  const since = (days: number) => app.evaluate((ago) => {
    const last = new Date(Date.now() - ago);
    localStorage.setItem('swanflowy.synced', String(last.getTime()));
    return last.toLocaleDateString('en-US', {
      weekday: 'short', month: 'short', day: 'numeric',
      year: last.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    });
  }, days * 86_400_000);
  await app.route('**/api/**', (r) => r.abort());
  await since(1);
  await app.reload();
  await expect(app.locator('.sync')).toHaveClass(/offline/);
  await expect(app.locator('.sync')).toHaveAttribute('aria-label', /\(/);
  await expect(notice).toHaveCount(0);
  const last = await since(3);
  await app.reload();
  await bullet(app, 'Milk').locator('.text').click();
  await app.keyboard.press('End');
  await app.keyboard.type(' and eggs');
  await expect(notice).toContainText(`Not synced since ${last}. 1 edit is only on this device. Is your server on`);
  await app.getByRole('button', { name: 'Hide until tomorrow' }).click();
  await expect(notice).toHaveCount(0);
  await app.reload();
  await expect(notice).toBeVisible();
  await app.unroute('**/api/**');
  await app.getByRole('button', { name: 'Try again' }).click();
  await synced(app);
  await expect(notice).toHaveCount(0);
});

test('a typo is forgiven when nothing matches', async ({ app }) => {
  await write(app, `
    Trip to Norway
      Book the cabin
    Garden
  `);
  await app.locator('.search input').fill('norwey cabin');
  await expect(app.locator('.instead')).toHaveText('Nothing matches “norwey cabin”. This is for “norway cabin”.');
  await expectOutline(app, `
    Trip to Norway
      Book the cabin
  `);
  await app.locator('.search input').fill('norway');
  await expect(app.locator('.instead')).toHaveCount(0);
  await app.locator('.search input').fill('dentist');
  await expect(app.locator('.empty')).toContainText('Nothing matches');
  await app.keyboard.press('ControlOrMeta+k');
  await app.keyboard.type('gardne');
  await expect(app.getByRole('option')).toHaveText(['Garden']);
});

test('an opened list can be moved and deleted', async ({ app }) => {
  await write(app, `
    Trips
      Norway
        Cabin
    Someday
  `);
  await bullet(app, 'Norway').locator('.bullet').first().click();
  const actions = app.locator('.title').getByRole('button', { name: /^Actions for/ });
  await actions.click();
  await inMenu(app, 'Delete').click();
  await expect(app.locator('.title .text')).toHaveText('Trips');
  await expectOutline(app, '');
  await app.locator('.toast button').click();
  await expect(bullet(app, 'Norway')).toBeVisible();
  await bullet(app, 'Norway').locator('.bullet').first().click();
  await actions.click();
  await inMenu(app, 'Move to…').click();
  await app.keyboard.type('Someday');
  await app.keyboard.press('Enter');
  await expect(app.locator('.trail')).toContainText('Someday');
  // The lists of the app itself stay.
  await app.locator('aside').getByRole('link', { name: 'Notes' }).click();
  await actions.click();
  await expect(inMenu(app, 'More…')).toBeVisible();
  await expect(inMenu(app, 'Delete')).toHaveCount(0);
});

test('a note says how it goes on, and what needs no words has none', async ({ app }) => {
  const add = async (kind: string, text: string) => {
    await app.keyboard.press('ControlOrMeta+j');
    await app.getByRole('radio', { name: kind }).click();
    await app.keyboard.type(text);
    await app.keyboard.press('ControlOrMeta+Enter');
  };
  await add('Note', 'The roofer\nHe can start in **March**\nTiles are included');
  await add('To-do', 'Call Ana today');
  await expect(app.locator('.toast')).toContainText('Added to Inbox, for today');
  await app.locator('aside').getByRole('link', { name: /^Inbox/ }).click();
  await expect(app.locator('.first-line')).toHaveText('He can start in March');
  await bullet(app, 'The roofer').getByRole('button', { name: 'Expand' }).click();
  await expect(app.locator('.first-line')).toHaveCount(0);
  await app.locator('aside').getByRole('link', { name: 'Today' }).click();
  await expect(app.locator('.entry .what')).toHaveText('Call Ana');
});

test('on a phone, pages start at one edge, and a finger finds what is small', async ({ app, device }) => {
  await write(app, `
    House
      Roof
        Tiles
    Projects
      Doing
        Shelf
  `);
  await synced(app);
  const phone = await device(devices['Pixel 7']);
  await expect(bullet(phone, 'Tiles')).toBeVisible();
  // How wide and high the place is that a tap can hit, seen from the middle.
  const reach = (what: Locator) => what.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hits = (dx: number, dy: number) => {
      let n = 0;
      while (n < 40 && el.contains(document.elementFromPoint(r.x + r.width / 2 + dx * (n + 1), r.y + r.height / 2 + dy * (n + 1)))) n++;
      return n;
    };
    return [hits(-1, 0) + hits(1, 0) + 1, hits(0, -1) + hits(0, 1) + 1];
  });
  for (const [what, width, height] of [['.toggle', 30, 36], ['.bullet', 26, 36], ['.add-row', 44, 44]] as const) {
    const [w, h] = await reach(phone.locator(what).first());
    expect(w, what).toBeGreaterThanOrEqual(width);
    expect(h, what).toBeGreaterThanOrEqual(height);
  }
  const left = async (what: string) => Math.round((await phone.locator(what).first().boundingBox())!.x);
  const side = async (name: string) => {
    await phone.getByRole('button', { name: 'Menu', exact: true }).tap();
    await phone.locator('aside').getByRole('link', { name, exact: true }).tap();
  };
  await side('Today');
  await expect(phone.locator('h1')).toHaveText('Today');
  const edge = await left('h1');
  await side('Notes');
  await bullet(phone, 'House').locator('> .line .bullet').tap();
  await expect(phone.locator('.title .text')).toHaveText('House');
  // Opening the dot animates the title from its old position in the list.
  await expect.poll(() => left('.title .text')).toBe(edge);
  for (const size of await reach(phone.locator('.title .more'))) expect(size).toBeGreaterThanOrEqual(44);
});
