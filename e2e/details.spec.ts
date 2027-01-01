import { devices, type Locator, type Page } from '@playwright/test';
import { formatDate } from '@swanflowy/core';
import { bullet, caretIn, expect, expectOutline, focusedText, inMenu, outlineOf, part, pasteFiles, synced, test, write } from './fixtures.ts';

const PHONE = devices['Pixel 7'];

type Point = { x: number; y: number };
/** Fingers that move over the glass: for each step, where they are. */
async function touch(page: Page, steps: Point[][]) {
  const glass = await page.context().newCDPSession(page);
  for (const [i, points] of steps.entries()) {
    await glass.send('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart', touchPoints: points.map((p, id) => ({ ...p, id })) });
  }
  await glass.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const path = (a: Point, b: Point, steps = 8) => Array.from({ length: steps + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps }));

test('a bullet that was dragged with a finger can be put back', async ({ device }) => {
  const phone = await device(PHONE);
  const before = `
    Groceries
      Milk
    Work
  `;
  await write(phone, before);
  const dot = (await bullet(phone, 'Work').locator('.bullet').boundingBox())!;
  const top = (await bullet(phone, 'Groceries').boundingBox())!;
  const from = { x: dot.x + dot.width / 2, y: dot.y + dot.height / 2 };
  // Back where it was: nothing to undo.
  await touch(phone, path(from, { x: from.x, y: from.y + 8 }).map((p) => [p]));
  await expect(phone.locator('.toast')).toHaveCount(0);
  await touch(phone, path(from, { x: from.x, y: top.y + 2 }).map((p) => [p]));
  await expectOutline(phone, `
    Work
    Groceries
      Milk
  `);
  // Right after a drag, Chromium swallows a tap, on any page.
  const message = phone.locator('.toast');
  await expect(async () => {
    if (await message.count()) await message.getByRole('button', { name: 'Undo' }).tap();
    expect(await message.count()).toBe(0);
  }).toPass();
  await expectOutline(phone, before);
});

test('on a phone the writing goes on after choosing a priority', async ({ device }) => {
  const phone = await device(PHONE);
  await write(phone, `
    Bread
    Milk
  `);
  await caretIn(phone, 'Bread', 2);
  const bar = phone.locator('.toolbar');
  for (const choice of ['To-do', 'Priority 1', 'Priority 1']) {
    await bar.getByRole('button', { name: 'More' }).tap();
    await inMenu(phone, choice).tap();
    await expect(bar).toBeVisible();
    await expect.poll(() => focusedText(phone)).toBe('Br|ead');
  }
  await phone.keyboard.type('own b');
  await expect.poll(() => outlineOf(phone)).toEqual(['Brown bead', 'Milk']);
});

test('[x] makes a to-do that is done, and brackets work in a to-do too', async ({ app }) => {
  await write(app, 'Paint');
  await app.keyboard.press('ControlOrMeta+Shift+o');
  await caretIn(app, 'Paint', 0);
  await app.keyboard.type('[x] ');
  await expect(bullet(app, 'Paint').getByRole('checkbox')).toBeChecked();
  await expect.poll(() => focusedText(app)).toBe('|Paint');
  // One Undo gives back what was typed, and it stays that way.
  await app.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => outlineOf(app)).toEqual(['[x] Paint']);
  await expect(bullet(app, 'Paint').getByRole('checkbox')).toHaveCount(0);
  await app.keyboard.press('ControlOrMeta+Shift+z');
  await expect(bullet(app, 'Paint').getByRole('checkbox')).toBeChecked();
  // Backspace takes the box away.
  await caretIn(app, 'Paint', 0);
  await app.keyboard.press('Backspace');
  await expectOutline(app, 'Paint');
  await app.keyboard.type('[ ] ');
  await expect(bullet(app, 'Paint').getByRole('checkbox')).not.toBeChecked();
  await app.keyboard.type('[X] ');
  await expectOutline(app, 'x Paint');
  // Completed ones are hidden here, but not while somebody writes in them.
  await app.waitForTimeout(1700);
  await app.keyboard.type('Oil ');
  await expectOutline(app, 'x Oil Paint');
  await app.keyboard.press('Escape');
  await expectOutline(app, '');
});

test('5/1 is a date in the order that is usual where somebody lives', async ({ device }) => {
  const year = new Date().getFullYear() + (new Date() > new Date(new Date().getFullYear(), 0, 6) ? 1 : 0);
  const app = await device({ locale: 'en-GB' });
  await write(app, 'Rent');
  await caretIn(app, 'Rent');
  await app.keyboard.type(' @5/1');
  await app.getByRole('option').first().click();
  await expect.poll(() => app.evaluate(() => document.querySelector('.rows .text')!.textContent)).toContain(`@${year}-01-05`);
  await app.keyboard.press('Escape');
  await app.keyboard.press('ControlOrMeta+j');
  const chips = app.locator('.chips button');
  await app.getByLabel('What is on your mind?').fill('Pay the rent by 5/1');
  await expect(chips).toHaveText(/5 Jan/);
  await app.getByLabel('What is on your mind?').fill('Oats, 1/2 cup');
  await expect(chips).toHaveCount(0);
});

/** Every font twice as large, also those in px, as the text size of a phone does it in an app. */
const bigText = (page: Page) => page.evaluate(() => {
  const double = (rules: CSSRuleList) => {
    for (const rule of rules as unknown as CSSStyleRule[]) {
      if (rule.cssRules) double(rule.cssRules);
      for (const name of ['font-size', '--size']) {
        const px = rule.style?.getPropertyValue(name).match(/^([\d.]+)px$/);
        if (px) rule.style.setProperty(name, `${Number(px[1]) * 2}px`);
      }
    }
  };
  for (const sheet of document.styleSheets) double(sheet.cssRules);
});

test('the date box fits with text at 200%, and a finished to-do has no line through its date', async ({ device }) => {
  const phone = await device(PHONE);
  await write(phone, 'Paint the shed @2027-01-05 09:00');
  await bigText(phone);
  await bullet(phone, 'Paint').locator('.date').tap();
  const box = phone.getByRole('dialog', { name: 'Date' });
  await box.getByLabel('Repeat').selectOption('every weekday');
  expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await box.getByLabel('Repeat').selectOption('');
  await box.getByRole('button', { name: 'Save' }).tap();
  await caretIn(phone, 'Paint');
  await phone.keyboard.press('ControlOrMeta+Enter');
  await expect(phone.locator('.line.done')).toBeVisible();
  // Lines through a text do not go on in a box inside it.
  await expect(bullet(phone, 'Paint').locator('.date')).toHaveCSS('display', 'inline-block');
});

test('with a keyboard it is two keys to the outline, and a screen reader hears how deep a bullet is', async ({ app }) => {
  await write(app, `
    House
      Kitchen
        Paint
    Work
  `);
  await synced(app);
  await app.reload();
  await app.locator('.rows').waitFor();
  await app.keyboard.press('Tab');
  await expect(app.getByRole('button', { name: 'Skip to the page' })).toBeInViewport({ ratio: 1 });
  await app.keyboard.press('Enter');
  await expect.poll(() => focusedText(app)).toMatch(/^\|?Notes\|?$/);
  await app.keyboard.press('ArrowDown');
  await expect.poll(() => focusedText(app)).toMatch(/^\|?House\|?$/);
  const level = (n: number) => app.getByRole('list').getByRole('listitem').and(app.locator(`[aria-level="${n}"]`)).locator('.text').allTextContents();
  expect([await level(1), await level(2), await level(3)]).toEqual([['House', 'Work'], ['Kitchen'], ['Paint']]);
  // On the other pages it leads to the first thing on them.
  await app.locator('aside').getByText('Settings').click();
  await app.reload();
  await app.locator('.part').first().waitFor();
  await app.keyboard.press('Tab');
  await app.keyboard.press('Enter');
  expect(await app.evaluate(() => document.activeElement!.closest('main') !== null)).toBe(true);
});

test('settings: nothing moves when the server answers, also with large text', async ({ device }) => {
  const phone = await device(PHONE);
  const names = ['Family and friends', 'Work', 'Soccer practice', 'Holidays'];
  let answer = () => {};
  for (const large of [false, true]) {
    const waiting = new Promise<void>((done) => { answer = done; });
    await phone.unrouteAll();
    for (const path of ['services', 'google', 'backups', 'passkeys']) await phone.route(`**/api/${path}`, (r) => waiting.then(() => r.continue()));
    await phone.route('**/api/calendars', (r) => waiting.then(() => r.fulfill({ json: names.map((name) => ({ id: name, name, host: 'example.com', read: 1 })) })));
    await phone.evaluate(() => { location.hash = '#/today'; });
    if (large) await bigText(phone);
    await phone.evaluate(() => { location.hash = '#/settings'; });
    const values = phone.locator('.part > summary small');
    const rows = () => phone.locator('.part > summary').evaluateAll((all) => all.map((row) => [row.querySelector('h3')!.textContent, row.getBoundingClientRect().top]));
    await part(phone, 'Other services');
    await phone.getByRole('heading', { name: 'LubeLogger' }).waitFor();
    const deviceSettings = ['Like the device', 'Off']; // Appearance, Reminders.
    await expect(values.filter({ hasText: /./ })).toHaveText([...deviceSettings, 'Calendars, lookups, weather, voice…']);
    const before = await rows();
    answer();
    await expect(values).toHaveText([...deviceSettings, 'On one disk', 'Calendars, lookups, weather, voice…', names.join(', '), 'Off', 'Off', 'On', 'Off', 'Off', 'Off', 'Off', 'Off', 'Password']);
    expect(await rows()).toEqual(before);
  }
  expect(await phone.locator('.settings').getByRole('heading', { level: 2 }).allTextContents()).toEqual(['This device', 'Your data', 'Who can get in']);
});

test('two fingers make a picture larger', async ({ device }) => {
  const phone = await device(PHONE);
  await write(phone, 'Holiday');
  await caretIn(phone, 'Holiday');
  await pasteFiles(phone, 'red.png');
  // Even a tiny thumbnail must open when tapped in the middle.
  const thumbnail = phone.getByRole('button', { name: 'Enlarge red.png' });
  await thumbnail.tap();
  const large = phone.getByRole('dialog', { name: 'red.png' });
  const picture = async () => (await large.locator('img').boundingBox())!;
  await expect(large.locator('img')).toBeVisible();
  const small = await picture();
  const [x, y] = [small.x + small.width / 2, small.y + small.height / 2];
  const apart = path({ x: 20, y: 0 }, { x: 80, y: 0 }).map((p) => [{ x: x - p.x, y }, { x: x + p.x, y }]);
  await touch(phone, apart);
  await expect.poll(async () => Math.round((await picture()).width / small.width)).toBe(4);
  // One finger moves it, and does not close it.
  const { x: left } = await picture();
  await touch(phone, path({ x, y }, { x: x + 60, y }).map((p) => [p]));
  await expect.poll(async () => Math.round((await picture()).x - left)).toBe(60);
  await touch(phone, apart.reverse());
  await expect.poll(async () => (await picture()).width).toBe(small.width);
  await large.locator('img').tap();
  await expect(large).toHaveCount(0);
  await phone.getByRole('button', { name: 'Remove red.png' }).tap();
  await expect(thumbnail).toHaveCount(0);
});

test('Undo in a message is about what the message says', async ({ app }) => {
  await write(app, `
    Pay the rent @${formatDate(new Date())}
    Milk
  `);
  await app.getByRole('link', { name: 'Today' }).click();
  await app.getByRole('checkbox', { name: 'Complete Pay the rent' }).click();
  const message = app.locator('.toast');
  await expect(message).toContainText('Completed');
  await app.locator('aside').getByRole('link', { name: 'Notes' }).click();
  await caretIn(app, 'Milk');
  await expect(message).toBeVisible();
  // Undo would delete this now, and not open the to-do again.
  await app.keyboard.type(' and eggs');
  await expect(message).toHaveCount(0);
});

test('on a phone the writing buttons do not come along to another page', async ({ device }) => {
  const phone = await device(PHONE);
  await write(phone, `
    Milk
  `);
  await phone.evaluate(() => { location.hash = '#/today'; });
  await expect(phone.getByRole('heading', { name: 'Today' })).toBeVisible();
  await phone.evaluate(() => { location.hash = '#/'; });
  await caretIn(phone, 'Milk');
  await expect(phone.locator('.toolbar')).toBeVisible();
  await phone.goBack();
  await expect(phone.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(phone.locator('.toolbar')).toHaveCount(0);
  await expect(phone.locator('.bubble')).toBeVisible();
});

test('on a narrow phone every button is large enough for a finger', async ({ device }) => {
  const phone = await device({ ...PHONE, viewport: { width: 360, height: 640 } });
  const large = async (button: Locator) => {
    const { width, height } = (await button.boundingBox())!;
    expect(Math.min(width, height), (await button.getAttribute('aria-label'))!).toBeGreaterThanOrEqual(44);
  };
  await write(phone, 'Milk');
  const bar = phone.getByRole('toolbar');
  for (const button of await bar.getByRole('button').all()) await large(button);
  // They do not all fit, so they slide. The two that are needed most stay where they are.
  const stay = async () => { for (const name of ['Undo', 'More']) await expect(bar.getByRole('button', { name })).toBeInViewport({ ratio: 1 }); };
  await stay();
  const { x, y, width, height } = (await bar.boundingBox())!;
  await touch(phone, path({ x: x + width / 2, y: y + height / 2 }, { x, y: y + height / 2 }).map((p) => [p]));
  await expect(bar.getByRole('button', { name: 'Attach' })).toBeInViewport({ ratio: 1 });
  await stay();
  await expect.poll(() => focusedText(phone)).toBe('Milk|');

  await phone.evaluate(() => { location.hash = '#/journal'; });
  await phone.getByRole('button', { name: 'Drinks' }).tap();
  // The two Drinks buttons are almost on top of each other. Go through the menu as a finger would,
  // so that a quick switch of the hash cannot turn this into a double tap.
  await phone.getByRole('button', { name: 'Menu', exact: true }).tap();
  await phone.getByRole('link', { name: 'Today', exact: true }).tap();
  await phone.getByRole('button', { name: 'One more: Drinks' }).tap();
  await large(phone.getByRole('button', { name: 'One less: Drinks' }));
  await phone.evaluate(() => { location.hash = '#/inbox'; });
  await large(phone.locator('.title .more'));
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});

test('a row of Today can be tapped anywhere, and has room for large text', async ({ device }) => {
  const phone = await device(PHONE);
  await write(phone, `
    Pay the insurance before it runs out @${formatDate(new Date())} 23:58
    Water the plants @${formatDate(new Date())}
  `);
  await phone.evaluate(() => { location.hash = '#/today'; });
  const water = phone.getByRole('checkbox', { name: 'Complete Water the plants' });
  await water.tap();
  const [row, text] = [phone.locator('.entry').first(), phone.getByRole('button', { name: 'Pay the insurance before it runs out', exact: true })];
  await row.tap({ position: { x: 120, y: 3 } });
  const sheet = phone.getByRole('dialog', { name: 'To-do' });
  await expect(sheet).toBeVisible();
  // What was said before does not lie on it.
  const message = (await phone.locator('.toast').boundingBox())!;
  expect(message.y + message.height).toBeLessThan((await sheet.boundingBox())!.y);
  await sheet.getByRole('button', { name: 'Close' }).tap();
  // Nor on a box, or on what one writes.
  const clear = async (what: Locator) => expect((await what.boundingBox())!.y).toBeGreaterThan(await phone.locator('.toast').evaluate((el) => el.getBoundingClientRect().bottom));
  await phone.getByRole('button', { name: 'Undo' }).tap();
  // The one that was completed is still fading out.
  await expect(water).toHaveCount(1);
  await water.tap();
  await row.getByRole('button', { name: /^Date of/ }).tap();
  await clear(phone.getByRole('dialog', { name: 'Date' }));
  await phone.goBack();
  await bigText(phone);
  expect((await text.boundingBox())!.width).toBeGreaterThan((await row.boundingBox())!.width / 2);
});
