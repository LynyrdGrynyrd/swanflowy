import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { addDays, addTo, formatDate, fromText, Outline, ROOT } from '@swanflowy/core';
import { devices, type Page } from '@playwright/test';
import { readZip } from '../app/src/data/zip.ts';
import { attach, bullet, exchange, expect, expectOutline, menu, outlineOf, PNG, song, synced, test, write } from './fixtures.ts';

const go = (page: Page, where: string) => page.evaluate((to) => { location.hash = to; }, where);
const press = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true }).click();
const inMenu = (page: Page, name: string) => page.locator('aside').getByRole('link', { name, exact: true });
const box = (page: Page) => page.getByRole('dialog', { name: 'Quick add' });

test('questions of the journal: asked on Today, answered in a line, and read together', async ({ app }) => {
  await go(app, '#/journal');
  await press(app, 'Mood');
  await press(app, 'New check-in');
  const dialog = app.getByRole('dialog', { name: 'New check-in' });
  // What is suggested can be changed before it is added.
  await dialog.getByRole('button', { name: 'Grateful for' }).click();
  await expect(dialog.getByRole('radio', { name: 'In words' })).toBeChecked();
  await dialog.getByLabel('Question').fill('What was good today?');
  // A click beside the box does not throw that away.
  await app.locator('.veil').click({ position: { x: 8, y: 8 } });
  await press(app, 'Add');

  await go(app, '#/today');
  await expect(app.locator('.check-line')).toHaveText('awfulbadokaygoodgreat');
  await press(app, 'What was good today?');
  await expect(box(app)).toContainText('What was good today?');
  await expect(box(app).getByRole('radio')).toHaveCount(0);
  await app.keyboard.type('Soup\nThe walk home');
  await app.keyboard.press('ControlOrMeta+Enter');
  await expect(app.getByRole('button', { name: 'What was good today?' })).toHaveCount(0);
  await press(app, 'Write more about today…');
  await app.keyboard.type('It rained.');
  await app.keyboard.press('ControlOrMeta+Enter');
  await expect(app.locator('.written p')).toHaveText(['Grateful forSoup', 'The walk home', 'It rained.']);

  await go(app, '#/journal');
  await expect(app.locator('.day p')).toHaveCount(3);
  await press(app, 'Grateful for');
  await expect(app.locator('.day p')).toHaveText(['Grateful forSoup', 'The walk home']);
  await expect(app.locator('.calendar p')).toHaveText('On 1 of 1 day.');
  // An answer is a bullet of its day. Its question is asked there again as soon as it is gone.
  await app.locator('.day').click();
  await expectOutline(app, `
    Soup | #grateful-for
    The walk home | #grateful-for
    It rained.`);
  await menu(app, 'Soup', 'Delete');
  await menu(app, 'The walk home', 'Delete');
  await expect(app.locator('.title').getByRole('button', { name: 'What was good today?' })).toBeVisible();
});

test('a check-in that is in use only offers what its numbers still mean something in', async ({ app }) => {
  await go(app, '#/journal');
  for (const name of ['Drinks', 'Mood']) await press(app, name);
  await press(app, 'New check-in');
  await press(app, 'Exercise');
  await press(app, 'Add');
  const expectKinds = async (name: string, kinds: string[]) => {
    if (await app.getByRole('button', { name, exact: true }).and(app.locator('.chips button')).count()) await app.locator('.chips').getByRole('button', { name, exact: true }).click();
    await press(app, `${name}, change it`);
    const dialog = app.getByRole('dialog', { name: `Change ${name}`, exact: true });
    // The editor loads on demand. An absent dialog would also have no choices.
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radio')).toHaveText(kinds);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  };
  await expectKinds('Drinks', ['Did it', 'How many', 'How much']);
  await expectKinds('Mood', []);
  // Minutes of a week add up to the goal.
  await go(app, '#/today');
  await press(app, 'Exercise');
  await app.keyboard.type('40');
  await app.keyboard.press('Enter');
  await go(app, '#/journal');
  await app.locator('.chips').getByRole('button', { name: 'Exercise' }).click();
  await expect(app.locator('.findings')).toContainText('40 this week. The goal is at least 150 a week.');
});

test('pages for goals, values and moments: only there for who adds them', async ({ app, device }) => {
  await write(app, 'House');
  for (const name of ['Goals', 'Values', 'Trends']) await expect(inMenu(app, name)).toHaveCount(0);
  await press(app, 'Add a page…');
  await press(app, /^Values/);
  await expect(app.locator('.title .text')).toHaveText('Values');
  await expect.poll(async () => (await outlineOf(app)).map((l) => l.trim())).toEqual(['Mine', '', 'Ours', '']);
  // Why there are two is said until something is written.
  const why = app.getByText('Ours for you and someone close to you');
  await expect(why).toBeVisible();
  await app.locator('.outline .row').nth(1).locator('.text').click();
  await app.keyboard.type('Curiosity');
  await expect(why).toHaveCount(0);
  await synced(app);
  // They are in the menu, not between the lists on Home, and on every device.
  await go(app, '#/');
  await expectOutline(app, '    House');
  const phone = await device(devices['Pixel 7']);
  await phone.getByRole('button', { name: 'Menu', exact: true }).click();
  await inMenu(phone, 'Values').click();
  await expect(phone.locator('.rows')).toContainText('Curiosity');

  // Taken out of the menu, and brought back with what was in it.
  await inMenu(app, 'Values').click();
  await app.locator('.title .more').click();
  await app.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(inMenu(app, 'Values')).toHaveCount(0);
  await press(app, 'Add a page…');
  await press(app, /^Values/);
  await expect(bullet(app, 'Curiosity')).toBeVisible();
});

test('moments with someone: a page each, dated, and hidden from agents', async ({ app, server }) => {
  await write(app, 'An old thought');
  await press(app, 'Add a page…');
  const person = app.getByLabel('Moments');
  const outside = () => app.locator('.veil').click({ position: { x: 8, y: 8 } });
  await person.fill('Unfinished');
  await outside();
  await expect(person).toHaveValue('Unfinished');
  await person.clear();
  await outside();
  await expect(person).toHaveCount(0);
  for (const name of ['Kim', 'Sam']) {
    await press(app, 'Add a page…');
    await app.getByLabel('Moments').fill(name);
    await app.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
    await expect(app.locator('.title .text')).toHaveText(name);
  }
  await inMenu(app, 'Kim').click();
  await expect(app.locator('.keep')).toContainText('agents don’t see them');
  await press(app, 'Write one down');
  await expect(box(app)).toContainText('Goes to Kim');
  await app.keyboard.type('Asked why the moon follows our car.');
  await app.keyboard.press('ControlOrMeta+Enter');
  await expect(app.locator('.outline .written-on')).toHaveText('Today');
  await expectOutline(app, '    Asked why the moon follows our car.');
  // The + of the app adds here too, and the newest is on top.
  await app.keyboard.press('ControlOrMeta+j');
  await expect(box(app)).toContainText('Goes to Kim');
  await app.keyboard.type('First tooth');
  await app.keyboard.press('ControlOrMeta+Enter');
  await expectOutline(app, `
    First tooth
    Asked why the moon follows our car.`);

  // Something from elsewhere can go to a person, not next to them.
  await go(app, '#/');
  await bullet(app, 'An old thought').locator('.text').click();
  await app.keyboard.press('ControlOrMeta+Shift+m');
  await app.getByLabel('Move to…').last().fill('moments');
  await expect(app.locator('.results')).toContainText('No bullet has that name');
  await app.getByLabel('Move to…').last().fill('sam');
  await app.keyboard.press('Enter');
  await inMenu(app, 'Sam').click();
  await expectOutline(app, '    An old thought');
  await go(app, '#/');

  const { token } = await (await app.request.post(`${server.url}/api/agents`, { data: { name: 'Robo', access: 'read' }, headers: { 'x-swanflowy': '1' } })).json();
  const total = async (query: string) => (await (await app.request.post(`${server.url}/api/v1/search`, { data: { query }, headers: { authorization: `Bearer ${token}` } })).json()).total;
  await write(app, 'The moon tonight');
  await synced(app);
  await expect.poll(() => total('moon')).toBe(1);
});

test('trends and goals: by the week and the month, in a row, and how it is going', async ({ app, device }) => {
  await go(app, '#/goals');
  await go(app, '#/trends');
  await expect(app.locator('.empty')).toContainText('Nothing to look back on yet');
  await go(app, '#/journal');
  for (const name of ['Walk', 'Mood']) await press(app, name);
  await press(app, 'Walk, change it');
  const change = app.getByRole('dialog');
  await change.getByRole('combobox', { name: 'Goal' }).selectOption('At least');
  await change.getByLabel('How many').fill('2');
  await change.getByRole('button', { name: 'Save' }).click();
  // Today and the two days before.
  await press(app, 'Mood: good');
  for (const n of [0, 1, 2]) {
    await go(app, '#/journal');
    await expect(app.locator('[data-day]').first()).toBeVisible();
    const cell = app.locator(`[data-day="${formatDate(addDays(new Date(), -n))}"]`);
    if (!(await cell.count())) await press(app, 'Previous month');
    await cell.click();
    await app.locator('.title .check-line').getByRole('button', { name: 'Walk' }).click();
  }
  await go(app, '#/journal');
  await press(app, 'Trends');
  await expect(app.locator('.trend h2')).toHaveText(['Walkat least 2 a week', 'Mood']);
  const walk = app.locator('.trend').first();
  await expect(walk.getByRole('img')).toHaveAccessibleName(/This week so far: \d days?$/);
  await expect(walk.locator('.columns > span')).toHaveCount(12);
  await app.getByRole('radio', { name: 'Months' }).click();
  await expect(walk.locator('figcaption')).toHaveText(/^This month so far: .* days? a week$/);
  await expect(app.locator('.trend').last().locator('figcaption')).toHaveText('This month so far: good (4) on average');
  // Pointing at a column tells about that one.
  await walk.locator('.columns > span').first().hover();
  await expect(walk.locator('figcaption')).not.toContainText('so far');

  await press(app, 'Add a page…');
  await press(app, /^Goals/);
  await expect(app.locator('.tracked a')).toHaveText([/^Walk\d this weekat least 2 a week/]);
  expect((await outlineOf(app)).map((l) => l.trim())).toEqual(['Mine', '', 'Ours', '']);
  await app.locator('.tracked a').click();
  await expect(app.locator('.page h1')).toHaveText('Trends');

  await synced(app);
  const phone = await device(devices['Pixel 7']);
  await go(phone, '#/trends');
  await expect(phone.locator('.trend')).toHaveCount(2);
  // Room around a line would put it above what it stands for.
  for (const page of [app, phone]) {
    await expect(page.locator('.plot .line.aim')).not.toHaveCount(0);
    expect(Math.max(...await page.locator('.plot .line').evaluateAll((lines) => lines.map((l) => l.getBoundingClientRect().height)))).toBeLessThan(2);
  }
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('a notebook: a bullet in the notes that takes notes, and is in the menu with a star', async ({ app }) => {
  await go(app, '#/notes');
  // The first notes need none.
  await expect(app.getByRole('button', { name: 'Start writing' })).toBeVisible();
  await expect(app.getByRole('button', { name: 'New notebook' })).toHaveCount(0);
  await write(app, 'Sizes');
  await expect(app.getByRole('button', { name: 'New notebook' })).toHaveCount(0);
  await press(app, 'Add bullet');
  await app.keyboard.type('Recipes');
  await app.getByRole('link', { name: 'Open Recipes', exact: true }).click();
  await expect(app.locator('.title .text')).toHaveText('Recipes');
  await press(app, 'Start writing');
  await app.keyboard.type('From Ana');
  await expectOutline(app, 'From Ana');
  await expect(app.locator('.trail')).toContainText('Notes');
  await expect(inMenu(app, 'Recipes')).toHaveCount(0);
  await app.keyboard.press('ControlOrMeta+j');
  await expect(box(app)).toContainText('Goes to Recipes');
  await app.keyboard.type('Pancakes\n3 eggs, *milk*');
  await app.keyboard.press('ControlOrMeta+Enter');
  // As in the notes, there is a title and how it goes on.
  await expectOutline(app, `
    From Ana
    + Pancakes`);
  await expect(app.locator('.first-line')).toHaveText('3 eggs, milk');
  await app.locator('.title .more').click();
  await app.getByRole('menuitem', { name: 'More…' }).click();
  await app.getByRole('menuitem', { name: 'Star' }).click();
  await expect(inMenu(app, 'Recipes')).toBeVisible();
  // The star comes off at first sight, and the notebook stays.
  await app.locator('.title .more').click();
  await app.getByRole('menuitem', { name: 'Unstar' }).click();
  await expect(inMenu(app, 'Recipes')).toHaveCount(0);
  await app.locator('.title .more').click();
  await expect(app.getByRole('menuitem', { name: 'Star' })).toHaveCount(0);
  await app.keyboard.press('Escape');
  await inMenu(app, 'Notes').click();
  await expect(bullet(app, 'Recipes')).toBeVisible();
});

test('the private page: hidden from agents that see everything else, with pages ready to fill in', async ({ app, device, server }) => {
  await write(app, 'House rules');
  await press(app, 'Add a page…');
  await press(app, 'For a sitter');
  await expect(app.locator('.title .text')).toHaveText('For a sitter');
  await expect(app.locator('.outline')).toContainText('Allergies:');
  await inMenu(app, 'Private').click();
  await expect(app.locator('.title .text')).toHaveText('Private');
  await expect(app.locator('.outline .kind-todo .text')).toContainText('Read “For a sitter” again');
  // What is written down here goes here.
  await app.keyboard.press('ControlOrMeta+j');
  await expect(box(app)).toContainText('Goes to Private');
  await app.keyboard.type('Where the spare key is');
  await app.keyboard.press('ControlOrMeta+Enter');
  await expect(bullet(app, 'Where the spare key is')).toBeVisible();
  // A page that gets its name in here does not go to the notes, where agents read.
  await bullet(app, 'Where the spare key is').locator('.text').click();
  await app.keyboard.press('End');
  await app.keyboard.type(': with [[Mrs. Lund');
  await expect(app.getByRole('option')).toHaveText(['New page “Mrs. Lund”Private']);
  await app.keyboard.press('Enter');
  await app.keyboard.press('Escape');
  await expect(bullet(app, 'Mrs. Lund')).toBeVisible();

  const headers = { 'x-swanflowy': '1' };
  const { token, agent } = await (await app.request.post(`${server.url}/api/agents`, { data: { name: 'Robo', access: 'read' }, headers })).json();
  await app.request.post(`${server.url}/api/agents/${agent.id}`, { data: { journal: true }, headers });
  const total = async (query: string) => (await (await app.request.post(`${server.url}/api/v1/search`, { data: { query }, headers: { authorization: `Bearer ${token}` } })).json()).total;
  await synced(app);
  await expect.poll(() => total('house')).toBe(1);
  expect(await total('spare key')).toBe(0);
  expect(await total('Lund')).toBe(0);
  expect(await total('allergies')).toBe(0);

  // A page that was only looked at leaves the menu again.
  await press(app, 'Add a page…');
  await press(app, /^Goals/);
  await expect(app.locator('.title .text')).toHaveText('Goals');
  await expect(inMenu(app, 'Goals')).toBeVisible();
  await app.locator('.toast', { hasText: 'Goals is in the menu now' }).getByRole('button', { name: 'Undo' }).click();
  await expect(inMenu(app, 'Goals')).toHaveCount(0);
  await expect(app.locator('.page h1')).toHaveText('Today');
  await synced(app);

  // The dialog fits a phone, and does not offer the page that is there.
  const phone = await device(devices['Pixel 7']);
  await phone.getByRole('button', { name: 'Menu', exact: true }).click();
  await inMenu(phone, 'Private').click();
  await expect(bullet(phone, 'Where the spare key is')).toBeVisible();
  await phone.getByRole('button', { name: 'Menu', exact: true }).click();
  await press(phone, 'Add a page…');
  const dialog = phone.getByRole('dialog', { name: 'Add a page' });
  await expect(dialog.getByRole('button', { name: /^Goals/ })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Private/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'House' }).tap();
  await expect(phone.locator('.toast')).toContainText('6 to-dos of it have dates');
  await expect(phone.locator('.outline')).toContainText('Change the furnace filter');
  await synced(phone);
});

test('a page for cards and bonuses: a name is enough, also without a network, and no day is missed', async ({ device, app, server }) => {
  const TODAY = `${new Date().getFullYear() - 1}-06-10`;
  const phone = await device(devices['Pixel 7']);
  await phone.clock.setFixedTime(new Date(`${TODAY}T10:00:00`));
  await phone.getByRole('button', { name: 'Menu', exact: true }).tap();
  await press(phone, 'Add a page…');
  await press(phone, 'Cards and bonuses');
  await expect(phone.locator('.title .text')).toHaveText('Cards and bonuses');
  await phone.context().setOffline(true);

  const form = phone.getByRole('dialog', { name: 'New card or account' });
  const start = () => press(phone, 'New card or account');
  const words = (month: number, day: number, year = 0) => new Date(new Date().getFullYear() - 1 + year, month - 1, day).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  await start();
  await expect(form.getByLabel('Name')).toBeFocused();
  await expect(form.getByLabel('Opened on')).toHaveValue(TODAY);
  await expect(form.getByLabel('Spend by')).toHaveValue(TODAY.replace('-06-', '-09-'));
  // A space is no name.
  await phone.keyboard.type(' ');
  await phone.keyboard.press('Enter');
  await expect(form).toBeVisible();
  await phone.keyboard.type('Blue card');
  await phone.keyboard.press('Enter');
  await expect(form).toHaveCount(0);
  const toast = phone.locator('.toast');
  await expect(toast).toContainText('Added to Working on it');
  await expect(phone.locator('.card')).toBeInViewport({ ratio: 1 });
  // The board says what comes next, and the card has all of it.
  await expect(phone.locator('.next')).toContainText('Meet the spending');
  await toast.getByRole('button', { name: 'Open' }).tap();
  await expect(phone.locator('.title .text')).toHaveText('Blue card');
  const lines = phone.locator('.rows > .row > .line .text');
  await expect(lines).toHaveCount(5);
  await expect(lines.nth(1)).toHaveText(`Opened: ${words(6, 10)}`);
  await expect(lines.nth(2)).toContainText(`Meet the spending by ${words(9, 10)}`);
  await go(phone, '#/upcoming');
  // 30 days before the last day, a month after it, and a month before the fee.
  for (const [what, day] of [['Meet the spending', 'Aug 11'], ['Is the bonus there?', 'Oct 10'], ['Keep, downgrade or cancel', 'May 10']] as const) {
    await expect(phone.locator('.page section').filter({ hasText: what })).toContainText(new RegExp(day.replace(' ', '.* ')));
  }

  // The dates hang together, until one is changed. An amount alone says nothing about when.
  await phone.goBack();
  await phone.goBack();
  await expect(phone.locator('.title .text')).toHaveText('Cards and bonuses');
  await start();
  await form.getByLabel('Name').fill('Green account');
  await form.getByLabel('Opened on').fill(TODAY.replace('-06-', '-05-'));
  await expect(form.getByLabel('Spend by')).toHaveValue(TODAY.replace('-06-', '-08-'));
  await form.getByLabel('Opened on').fill(TODAY.replace('-06-', '-01-'));
  await expect(form.getByLabel('Spend by')).toHaveValue('');
  await form.getByLabel('Amount').fill('$4,000');
  // Beside it is easy to tap, and that loses nothing.
  await phone.touchscreen.tap(5, 300);
  await press(phone, 'Add');
  await expect(form).toBeVisible();
  expect(await form.getByLabel('Spend by').evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);
  await form.getByLabel('Spend by').fill(TODAY.replace('-06-', '-07-'));
  await form.getByLabel('Opened on').fill(TODAY.replace('-06-', '-04-'));
  await expect(form.getByLabel('Spend by')).toHaveValue(TODAY.replace('-06-', '-07-'));
  await form.getByLabel('Yearly fee').uncheck();
  await press(phone, 'Add');
  const card = (name: string) => phone.locator('.row').filter({ has: phone.getByText(name, { exact: true }) }).last();
  await expect(card('Green account')).toContainText(`Meet the spending: $4,000 by ${words(7, 10)}`);
  await expect(phone.locator('.board')).not.toContainText('Untitled');
  await phone.keyboard.press('ControlOrMeta+z');
  await expect(phone.getByText('Green account')).toHaveCount(0);
  await expect(phone.getByText('Blue card', { exact: true })).toHaveCount(1);

  // It stands in the private page, and no agent finds it.
  await phone.context().setOffline(false);
  await synced(phone);
  await write(app, 'Paint the blue door');
  await synced(app);
  const headers = { 'x-swanflowy': '1' };
  const { token, agent } = await (await app.request.post(`${server.url}/api/agents`, { data: { name: 'Robo', access: 'read' }, headers })).json();
  await app.request.post(`${server.url}/api/agents/${agent.id}`, { data: { journal: true }, headers });
  const total = async (query: string) => (await (await app.request.post(`${server.url}/api/v1/search`, { data: { query }, headers: { authorization: `Bearer ${token}` } })).json()).total;
  await expect.poll(() => total('blue')).toBe(1);
  expect(await total('spending')).toBe(0);
});

test('sharing loads its code on the first key press, even offline', async ({ app }) => {
  await write(app, 'Weekend');
  await synced(app);
  await app.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await app.context().setOffline(true);
  await bullet(app, 'Weekend').locator('.bullet').click();
  await app.locator('.title .more').click();
  const share = app.getByRole('menuitem', { name: 'Share as a file' });
  await share.focus();
  const scripts = () => app.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.name.endsWith('.js')).length);
  const before = await scripts();
  const [file] = await Promise.all([app.waitForEvent('download'), app.keyboard.press('Enter')]);
  expect(file.suggestedFilename()).toBe('Weekend.html');
  expect(await scripts()).toBeGreaterThan(before);
});

test('a page as one file, for somebody without Swanflowy', async ({ app, browser }, info) => {
  await write(app, `
    Weekend
      Call Kim at 555-010-9999
      Pack
        Tent
      See [the site](https://example.com/camp)`);
  await menu(app, 'Pack', 'To-do');
  await attach(app, 'Pack', [
    { name: 'map.png', mimeType: 'image/png', buffer: PNG }, { name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 plan') },
  ]);
  await expect(bullet(app, 'Pack').locator('img')).toBeVisible();
  await menu(app, 'Pack', 'Collapse all');
  await bullet(app, 'Weekend').locator('.bullet').click();
  await app.locator('.title .more').click();
  const [saved] = await Promise.all([app.waitForEvent('download'), app.getByRole('menuitem', { name: 'Share as a file' }).click()]);
  expect(saved.suggestedFilename()).toBe('Weekend.html');
  await expect(app.locator('.toast')).toContainText('File prepared. Check your downloads. Any browser opens it');

  const file = info.outputPath(saved.suggestedFilename());
  await saved.saveAs(file);

  // Somebody else, without a connection or a sign-in.
  const other = await browser.newContext({ ...devices['Pixel 7'], offline: true });
  const page = await other.newPage();
  const problems: string[] = [];
  page.on('console', (m) => problems.push(m.text()));
  await page.goto(`file://${file}`);
  await expect(page).toHaveTitle('Weekend');
  await expect(page.getByRole('heading', { name: 'Weekend' })).toBeVisible();
  await expect(page.getByText('Tent')).toBeVisible();
  await expect(page.getByRole('link', { name: '555-010-9999' })).toHaveAttribute('href', 'tel:5550109999');
  await expect(page.getByRole('link', { name: 'the site' })).toHaveAttribute('href', 'https://example.com/camp');
  await expect(page.getByRole('checkbox', { name: 'Pack' })).not.toBeChecked();
  expect(await page.getByRole('img', { name: 'map.png' }).evaluate((img: HTMLImageElement) => [img.naturalWidth, img.src.slice(0, 22)])).toEqual([10, 'data:image/jpeg;base64']);
  const [plan] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'plan.pdf' }).tap()]);
  expect(plan.suggestedFilename()).toBe('plan.pdf');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(problems).toEqual([]);
  await other.close();
});

test('years with somebody: everything in full size, in a folder with a page that shows it', async ({ app, device, server, browser }, info) => {
  await write(app, 'Not for Kim');
  await attach(app, 'Not for Kim', { name: 'secret.png', mimeType: 'image/png', buffer: PNG });
  await press(app, 'Add a page…');
  await app.getByLabel('Moments').fill('Kim');
  await app.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(app.locator('.title .text')).toHaveText('Kim');
  await press(app, 'Write one down');
  await app.keyboard.type('First tooth');
  await app.keyboard.press('ControlOrMeta+Enter');
  const photo = { name: '100% #1?.png', mimeType: 'image/png', buffer: PNG };
  await attach(app, 'First tooth', [
    photo, { ...photo, buffer: Buffer.concat([PNG, Buffer.from('not the same')]) },
    { name: 'laugh.wav', mimeType: 'audio/wav', buffer: song(1) }, { name: '../plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 plan') },
  ]);
  await expect(bullet(app, 'First tooth').locator('img')).toHaveCount(2);
  await synced(app);

  const everything = 'Everything in full size (.zip)';
  const save = async (on: Page) => {
    await on.locator('.title .more').click();
    await Promise.all([on.waitForEvent('download'), on.getByRole('menuitem', { name: 'Share as a file' }).click()]);
    await expect(on.locator('.toast')).toContainText('The originals can tell where a photo was taken.');
    const [zip] = await Promise.all([on.waitForEvent('download'), press(on, everything)]);
    expect(zip.suggestedFilename()).toBe('Kim.zip');
    const folder = info.outputPath(`unpacked-${on === app ? 1 : 2}`);
    const names: string[] = [];
    for (const { name, read } of await readZip(new Blob([await readFile(await zip.path())]))) {
      const path = resolve(folder, name);
      expect(path.startsWith(folder + sep)).toBe(true);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, new Uint8Array(await (await read()).arrayBuffer()));
      names.push(name);
    }
    return { folder, names };
  };
  const { folder, names } = await save(app);
  await expect(app.locator('.toast')).toHaveText('File prepared. Check your downloads. Unpack it, then open the page in it.');
  const today = formatDate(new Date());
  expect(names).toEqual(['Kim.html', `files/${today} 001 100% #1_.png`, `files/${today} 002 100% #1_.png`, `files/${today} 003 laugh.wav`, `files/${today} 004 .._plan.pdf`]);
  // The photo is the one that was taken, not a smaller copy.
  expect(await readFile(resolve(folder, names[1]!))).toEqual(PNG);

  // On another computer, years later.
  const other = await browser.newContext({ offline: true });
  const page = await other.newPage();
  const problems: string[] = [];
  page.on('console', (m) => problems.push(m.text()));
  await page.goto(`file://${folder}/Kim.html`);
  await expect(page.getByText('First tooth')).toBeVisible();
  await expect.poll(() => page.locator('img').evaluateAll((all: HTMLImageElement[]) => all.map((img) => img.naturalWidth))).toEqual([10, 10]);
  await expect.poll(() => page.locator('audio').evaluate((a: HTMLAudioElement) => a.duration)).toBe(1);
  await expect(page.getByRole('link', { name: '../plan.pdf' })).toHaveAttribute('href', `files/${today}%20004%20.._plan.pdf`);
  const [plan] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: '../plan.pdf' }).click()]);
  expect(await readFile(await plan.path(), 'utf8')).toBe('%PDF-1.4 plan');
  expect(problems).toEqual([]);
  await other.close();

  // What another device can't get at is counted, and the page says what it is. What is hidden there is not in it either.
  const laptop = await device();
  await inMenu(laptop, 'Kim').click();
  const o = new Outline();
  await exchange(o, laptop, server);
  const { drafts, ids } = addTo(o, ROOT, fromText('- Movies'));
  o.run([...drafts, ...addTo(o, new URL(laptop.url()).hash.slice(2), fromText('- [x] Learned to swim')).drafts]);
  o.run([{ t: 'file+', id: ids[0]!, file: { id: 'movie', hash: 'a'.repeat(64), name: 'movie.mp4', type: 'video/mp4', size: 5e9 } }]);
  await exchange(o, laptop, server);
  await expect(bullet(laptop, 'Learned to swim')).toBeVisible();
  await laptop.keyboard.press('ControlOrMeta+Shift+o');
  await expect(bullet(laptop, 'First tooth').locator('img')).toHaveCount(2);
  await laptop.context().setOffline(true);
  const second = await save(laptop);
  await expect(laptop.locator('.toast')).toHaveText('File prepared. Check your downloads. Unpack it, then open the page in it. 2 files are not in it: not on this device. What is completed is not in it, because it is hidden.');
  expect(second.names).toHaveLength(3);
  const html = await readFile(resolve(second.folder, 'Kim.html'), 'utf8');
  expect(html).toContain('laugh.wav is not included');
  expect(html).not.toContain('swim');

  // More than one .zip can hold is said before anything is read.
  await go(laptop, `#/${ids[0]}`);
  await expect(laptop.locator('.title .text')).toHaveText('Movies');
  await laptop.locator('.title .more').click();
  await laptop.getByRole('menuitem', { name: 'Share as a file' }).click();
  await press(laptop, everything);
  await expect(laptop.locator('.toast')).toHaveText('That is more than 4 GB, too much for one file. Share a part of it.');
});

test('Journal, Trends and Settings still open offline on their first visit', async ({ app }) => {
  await synced(app);
  await app.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await app.context().setOffline(true);
  const heading = (name: string) => app.getByRole('heading', { level: 1, name, exact: true });
  await go(app, '#/journal');
  await expect(heading('Journal')).toBeFocused();
  await press(app, 'Mood');
  // The calendar and the charts bring their own styles, including on the first visit offline.
  await expect(app.locator('.calendar .days')).toHaveCSS('display', 'grid');
  await press(app, 'New check-in');
  const editor = app.getByRole('dialog', { name: 'New check-in' });
  await expect(editor).toBeVisible();
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(app.getByRole('button', { name: 'New check-in' })).toBeFocused();
  await press(app, 'Mood: good');
  await press(app, 'Trends');
  await expect(heading('Trends')).toBeFocused();
  await expect(app.locator('.trend h2')).toHaveText('Mood');
  await expect(app.locator('.trend .plots')).toHaveCSS('display', 'grid');
  await go(app, '#/settings');
  await expect(heading('Settings')).toBeFocused();
  await expect(app.locator('.part > summary').first()).toHaveCSS('flex-wrap', 'wrap');
  await app.getByRole('heading', { name: 'Appearance' }).click();
  await expect(app.getByRole('radiogroup', { name: 'Theme' })).toBeVisible();
  await app.keyboard.press('ControlOrMeta+/');
  await expect(app.getByRole('dialog', { name: 'Keyboard and search help' })).toHaveCSS('display', 'grid');
  await app.keyboard.press('Escape');
  await go(app, '#/journal');
  await expect(app.getByRole('button', { name: 'Mood: good' })).toHaveAttribute('aria-pressed', 'true');
  await app.context().setOffline(false);
  await synced(app);
});
