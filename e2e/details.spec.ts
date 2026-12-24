import { devices, type Page } from '@playwright/test';
import { bullet, caretIn, expect, expectOutline, focusedText, inMenu, outlineOf, test, write } from './fixtures.ts';

const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];
const PHONE = { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch };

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
  await phone.locator('.toast').getByRole('button', { name: 'Undo' }).tap();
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
  for (const choice of ['Priority 1', 'Priority 1', 'To-do']) {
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
  await app.locator('aside').getByLabel('Show completed').uncheck();
  await caretIn(app, 'Paint', 0);
  await app.keyboard.type('[x] ');
  await expect(bullet(app, 'Paint').getByRole('checkbox')).toBeChecked();
  await expect.poll(() => focusedText(app)).toBe('|Paint');
  // One Undo gives back what was typed, and it stays that way.
  await app.keyboard.press('Control+z');
  await expect.poll(() => outlineOf(app)).toEqual(['[x] Paint']);
  await expect(bullet(app, 'Paint').getByRole('checkbox')).toHaveCount(0);
  await app.keyboard.press('Control+Shift+z');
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
  await app.keyboard.press('Control+j');
  const chips = app.locator('.chips button');
  await app.getByLabel('What is on your mind?').fill('Pay the rent by 5/1');
  await expect(chips).toHaveText(/5 Jan/);
  await app.getByLabel('What is on your mind?').fill('Oats, 1/2 cup');
  await expect(chips).toHaveCount(0);
});
