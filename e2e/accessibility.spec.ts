import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { devices, type Locator, type Page } from '@playwright/test';
import type axe from 'axe-core';
import { addDays, addTo, CHECK_INS, checkIn, formatDate, GOALS, IDEAS, INBOX, makePlan, MOMENTS, NOTES, Outline, planOf, PRIVATE, ROOT, VALUES, type Tree } from '@swanflowy/core';
import { bullet, caretIn, exchange, expect, inMenu, test, TestServer, part } from './fixtures.ts';

const source = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
/** In the past: a server does not believe a device whose clock is ahead. */
const TODAY = `${new Date().getFullYear() - 1}-06-11`;
const day = (n: number) => formatDate(addDays(new Date(`${TODAY}T12:00`), n));
const go = (page: Page, where: string) => page.evaluate((to) => { location.hash = to; }, where);

/** Something of everything, on each page. */
async function fill(page: Page, server: TestServer) {
  const o = new Outline();
  const add = (list: string, ...trees: (Partial<Tree> & { text: string })[]) => o.run(addTo(o, list, trees.map((t) => ({ children: [], ...t }))).drafts);
  add(CHECK_INS, { text: 'Mood', note: '#mood faces' }, { text: 'Walk', note: '#walk yes or no, at least 3 a week' }, { text: 'Coffee', note: '#coffee count, at most 3 a day' },
    { text: 'Sleep', note: '#sleep number in h, at least 7 a day' }, { text: 'Grateful for', note: '#grateful words: What are you grateful for today?' });
  for (let n = -40; n <= 0; n++) {
    o.run(checkIn(o, day(n), { key: 'mood', kind: 'faces' }, 1 + (Math.abs(n) % 5)));
    if (n % 3) o.run(checkIn(o, day(n), { key: 'walk', kind: 'yes' }, 1));
    if (n % 4) o.run(checkIn(o, day(n), { key: 'coffee', kind: 'count' }, 1 + (Math.abs(n) % 4)));
    if (n % 5 === 0) add(day(n), { text: 'Rain on the roof', note: '#grateful' }, { text: 'A quiet morning' });
  }
  add(ROOT,
    { text: 'House', kind: 'h1', children: [
      { text: `Pay the insurance @${day(-2)}`, kind: 'todo', priority: 1, children: [] },
      { text: `Water the plants @${TODAY} every week`, kind: 'todo', priority: 2, children: [] },
      { text: `Call Ana @${TODAY} 18:30`, note: 'About **the garden**, see https://example.com', kind: 'todo', priority: 3, children: [] },
      { text: `Order firewood @${day(3)} #garden @ana`, kind: 'todo', children: [] },
      { text: 'Paint the door', kind: 'todo', done: 5, children: [] },
      { text: 'A quote with ==marked==, *slanted* and ~~old~~ words', kind: 'quote', children: [] },
      { text: 'npm test', kind: 'code', children: [] },
    ] },
    { text: 'Plan', kind: 'h2', view: 'board', children: [{ text: 'Later', children: [{ text: 'A `small` card', children: [] }] }, { text: 'Done', children: [{ text: 'A done card', done: 5, children: [] }] }] },
    { text: 'Prices', view: 'table', children: [{ text: 'What', children: [{ text: 'Price', children: [] }, { text: 'Where', children: [] }] }, { text: 'Bread', children: [{ text: '3 #food', children: [{ text: 'Or less', children: [] }] }] }] },
    { text: 'Starred', kind: 'h3', starred: 5 }, { text: 'Folded', collapsed: true, children: [{ text: 'Inside', children: [] }] });
  add(INBOX, { text: 'A new lamp', kind: 'todo' });
  add(NOTES, { text: 'Recipe', children: [{ text: 'Flour and water', children: [] }] });
  add(IDEAS, { text: 'A sauna', kind: 'idea' }, { text: '[Pumps](https://example.com/p) #home', kind: 'idea', note: 'A line about it' });
  add(GOALS, { text: 'Mine', kind: 'h2', children: [{ text: 'Read twelve books', kind: 'todo', children: [] }] });
  add(VALUES, { text: 'Mine', kind: 'h2', children: [{ text: 'Curiosity', children: [] }] });
  add(MOMENTS, { text: 'Kim', children: [{ text: 'Asked why the moon follows our car.', children: [] }] });
  o.run(makePlan(o, TODAY));
  add(planOf(TODAY), { text: '6-7:30 Bake a cake' });
  // With that directly in it, it is a page for plans too.
  add(PRIVATE, { text: 'Only for me' }, { text: 'This week', children: [{ text: 'Finish the slides', children: [] }] },
    { text: 'Cards', view: 'board', children: [{ text: 'Working on it', children: [{ text: 'Blue card', children: [{ text: `Is the bonus there? @${day(3)}`, kind: 'todo', children: [] }] }] }, { text: 'Bonus received', children: [] }] });
  await exchange(o, page, server);
}

/** Invalid roles and what axe calls serious or critical, by day and by night, in words that say where it is. */
async function check(page: Page, where: string): Promise<string[]> {
  const found = [];
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    // Halfway through a movement the colors are not those that anybody reads.
    await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
    // Only the colors are different at night.
    const only = colorScheme === 'dark' ? ['color-contrast'] : undefined;
    const violations = await page.evaluate(async (runOnly) => (await (globalThis as unknown as { axe: typeof axe }).axe.run(document, { resultTypes: ['violations'], ...(runOnly && { runOnly }) })).violations, only);
    for (const v of violations) {
      if (v.impact !== 'serious' && v.impact !== 'critical' && v.id !== 'aria-allowed-role') continue;
      for (const n of v.nodes) found.push(`${where}, ${colorScheme}: ${v.id}, ${n.target.join(' ')}: ${(n.any[0] ?? n.all[0] ?? n.none[0])?.message ?? v.help}`);
    }
  }
  return found;
}

for (const [size, options] of Object.entries({ phone: devices['Pixel 7'], wide: {} })) {
  test(`everything has a name, a role and enough contrast: ${size}`, async ({ device, server }) => {
    test.slow();
    const page = await device({ ...options, reducedMotion: 'reduce' });
    // Somebody from the address book is above the search for a mention.
    await page.route('**/api/appointments?*', (r) => r.fulfill({ json: { calendars: [{ id: 'birthdays', name: 'Birthdays', host: 'google.com', read: 1 }], appointments: [], adds: true } }));
    await page.route('**/api/contacts', (r) => r.fulfill({ json: { read: 1, contacts: [{ name: 'Ana Souza', first: 'Ana', phones: [{ value: '330 555 0142', type: 'Mobile' }], mails: [{ value: 'ana@example.com', type: '' }], birthday: { month: 6, day: 12 } }] } }));
    await page.reload();
    await page.clock.setFixedTime(new Date(`${TODAY}T17:30:00`));
    await fill(page, server);
    await page.evaluate(source);
    // It does not judge text above a gradient, and the lines in front of nested bullets are one. No text is on them.
    await page.evaluate(() => {
      const plain = new CSSStyleSheet();
      plain.replaceSync('.row { background-image: none !important; }');
      document.adoptedStyleSheets.push(plain);
    });
    const found: string[] = [];
    const see = async (name: string) => { found.push(...await check(page, name)); };
    for (const [name, where, has] of [
      ['Notes with old Home items', '', 'Pay the insurance'], ['To-dos', 'upcoming', 'Order firewood'], ['Inbox', INBOX, 'A new lamp'], ['Notes', NOTES, 'Recipe'], ['Ideas', 'ideas', 'A sauna'],
      ['Journal', 'journal', 'Rain on the roof'], ['A day', TODAY, 'Rain on the roof'], ['Trends', 'trends', 'Mood'], ['Goals', GOALS, 'Read twelve books'], ['Values', VALUES, 'Curiosity'],
      ['Private', PRIVATE, 'Begin a new week'], ['The plan of a day', planOf(TODAY), 'Bake a cake'], ['Today', 'today', 'until 7:30 PM'],
    ] as const) {
      await go(page, `#/${where}`);
      await expect(page.locator('main')).toContainText(has);
      await see(name);
    }
    await page.getByRole('button', { name: 'Close the day…' }).click();
    await expect(page.getByRole('dialog', { name: 'Close the day' })).toBeVisible();
    await see('Close the day');
    await page.keyboard.press('Escape');
    await go(page, `#/${PRIVATE}`);
    await bullet(page, 'Cards').locator('> .line .bullet').click();
    await page.getByRole('button', { name: 'New card or account' }).click();
    await expect(page.getByRole('dialog', { name: 'New card or account' })).toBeVisible();
    await see('A new card');
    await page.keyboard.press('Escape');
    await see('Cards');
    await go(page, '#/today');
    await page.keyboard.press('ControlOrMeta+j');
    await expect(page.getByRole('dialog', { name: 'Quick add' })).toBeVisible();
    await see('Quick add');
    await page.keyboard.press('Escape');
    await page.locator('.entry').filter({ hasText: 'Call Ana' }).locator('.when').click();
    await expect(page.getByRole('dialog', { name: 'Date' })).toBeVisible();
    await see('A date');
    await page.keyboard.press('Escape');
    if (size === 'phone') {
      await page.getByRole('button', { name: 'Menu', exact: true }).tap();
      await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
      await see('The menu');
      await page.getByRole('button', { name: 'Reorder menu' }).tap();
      await expect(page.getByRole('dialog', { name: 'Reorder menu' })).toBeVisible();
      await see('Reorder menu');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    }

    await go(page, '#/');
    if (size === 'wide') await bullet(page, 'Call Ana').locator('.more').click();
    else {
      await caretIn(page, 'Call Ana');
      await expect(page.getByRole('toolbar')).toBeVisible();
      await see('The buttons for writing');
      await page.getByRole('toolbar').getByRole('button', { name: 'More' }).tap();
    }
    await expect(inMenu(page, 'Priority 1')).toBeVisible();
    await see('The menu of a bullet');
    await inMenu(page, 'Add to Google Calendar…').click();
    await expect(page.getByRole('dialog', { name: 'Add to Google Calendar' }).getByLabel('Title')).toBeFocused();
    await see('An event');
    await page.keyboard.press('Escape');
    await caretIn(page, 'Call Ana');
    await page.keyboard.type(' /');
    await expect(page.getByRole('option').first()).toBeVisible();
    await see('The suggestions');
    await page.keyboard.press('Escape');

    await go(page, '#/');
    await page.locator('[data-tag="@ana"]').click();
    await expect(page.getByRole('region', { name: 'Ana Souza' })).toBeVisible();
    await see('Somebody who is mentioned');

    await go(page, '#/settings');
    // These come in when the server has answered.
    await part(page, 'Other services');
    for (const name of ['Links', 'Weather', 'Calendars', 'Google', 'Voice notes', 'Signing in']) await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    // Without the name, more than one of those to import with can be open.
    await page.locator('details').evaluateAll((all: HTMLDetailsElement[]) => { for (const it of all) Object.assign(it, { name: '', open: true }); });
    await see('Settings');
    expect(found).toEqual([]);
  });
}

test('the main things without a mouse: a page, a to-do, a check-in, quick add, a setting', async ({ app, server }) => {
  await app.clock.setFixedTime(new Date(`${TODAY}T10:00:00`));
  await fill(app, server);
  /** Goes on with Tab until it is there, and it can be seen where that is. */
  const reach = async (it: Locator) => {
    for (let i = 0; i < 60 && !(await it.evaluate((el) => el === document.activeElement)); i++) await app.keyboard.press('Tab');
    await expect(it).toBeFocused();
    await expect(it).toBeInViewport();
    expect(await it.evaluate((el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle), 'a ring around it').toBe('solid');
  };
  const press = async (it: Locator, key = 'Enter') => {
    await reach(it);
    await app.keyboard.press(key);
  };
  await press(app.getByRole('link', { name: 'Today' }));
  await expect(app.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  await press(app.getByRole('checkbox', { name: /^Complete Call Ana/ }), 'Space');
  await expect(app.locator('.toast')).toContainText('Completed');
  // It goes on from there, and not from the top of the page.
  await expect(app.getByRole('checkbox', { name: /^Complete Water/ })).toBeFocused();
  await press(app.getByRole('button', { name: 'Walk', exact: true }));
  await expect(app.getByRole('button', { name: 'Walk', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await app.keyboard.press('ControlOrMeta+j');
  await app.keyboard.type('Buy milk');
  await app.keyboard.press('Enter');
  await press(app.getByRole('link', { name: 'Inbox' }));
  await expect(bullet(app, 'Buy milk')).toBeVisible();

  await press(app.getByRole('link', { name: 'Settings' }));
  await press(app.locator('summary').filter({ hasText: 'Appearance' }));
  await reach(app.getByRole('radio', { name: 'Like the device' }));
  await app.keyboard.press('ArrowLeft');
  await expect(app.getByRole('radio', { name: 'Dark' })).toBeFocused();
  await app.keyboard.press('Space');
  await expect(app.getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true');
});

test('Settings descriptions reach the dividing line, including inside Other services', async ({ app }) => {
  await go(app, '#/settings');
  await part(app, 'Other services');
  await expect(app.getByRole('heading', { name: 'Calendars', exact: true })).toBeVisible();
  await app.locator('.settings .part').evaluateAll((parts: HTMLDetailsElement[]) => {
    for (const part of parts) part.open = true;
  });
  await app.locator('.transfer details').first().locator('summary').click();
  await app.locator('.connectors summary').click();
  await expect(app.locator('.part .part > p').first()).toBeVisible();
  await app.evaluate(() => document.fonts.ready);
  for (const width of [1440, 390]) {
    await app.setViewportSize({ width, height: 850 });
    const paragraphs = app.locator('.settings :is(.part > p, .transfer > p, .transfer details p, .connectors p):visible');
    const short = await paragraphs.evaluateAll((all) => all.filter((p) =>
      Math.abs(p.closest('.part')!.getBoundingClientRect().right - p.getBoundingClientRect().right) > 1,
    ).map((p) => p.textContent?.slice(0, 36)));
    expect(short, `At ${width}px`).toEqual([]);
  }
});
