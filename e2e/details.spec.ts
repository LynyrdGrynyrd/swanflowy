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
