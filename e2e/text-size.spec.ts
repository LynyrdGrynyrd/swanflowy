import type { Page } from '@playwright/test';
import { bullet, caretIn, expect, expectOutline, focusedText, part, synced, test, write } from './fixtures.ts';

async function appearance(page: Page) {
  await page.getByRole('link', { name: 'Settings' }).click();
  await part(page, 'Appearance');
}

const size = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'Text size' })
  .getByRole('radio', { name, exact: true });

test('the arrows change the text preview in light and dark, and Standard restores the original size', async ({ app }) => {
  await write(app, 'Packing list');
  const text = bullet(app, 'Packing list').locator('.text');
  await expect(text).toHaveCSS('font-size', '16px');
  await appearance(app);
  const themes = app.getByRole('radiogroup', { name: 'Theme' });
  const preview = app.getByRole('group', { name: 'Text preview' });
  const heading = preview.locator('.heading');
  const sample = preview.locator('.sample-bullet');
  const note = preview.locator('.sample-note');
  for (const line of [heading, sample, note]) await expect(line).toBeVisible();
  const headingSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const original = await headingSize();
  const check = async (name: string, px: number) => {
    await expect(size(app, name)).toBeFocused();
    await expect(size(app, name)).toBeChecked();
    await expect(sample).toHaveCSS('font-size', `${px}px`);
    await expect(sample).toHaveCSS('line-height', `${px * 1.5}px`);
    await expect(note).toHaveCSS('font-size', `${px * 0.875}px`);
    expect(await headingSize()).toBeCloseTo(original * px / 16, 1);
  };
  await themes.getByRole('radio', { name: 'Like the device' }).press('ArrowRight');
  await expect(app.locator('html')).toHaveAttribute('data-theme', 'light');
  await app.keyboard.press('Tab');
  await check('Standard', 16);
  await app.keyboard.press('ArrowRight');
  await check('Large', 18);
  await app.keyboard.press('ArrowDown');
  await check('Extra large', 20);
  const light = await sample.evaluate((el) => getComputedStyle(el).color);
  await app.keyboard.press('Shift+Tab');
  await expect(themes.getByRole('radio', { name: 'Light' })).toBeFocused();
  await app.keyboard.press('ArrowRight');
  await expect(app.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(sample).not.toHaveCSS('color', light);
  await app.keyboard.press('Tab');
  await check('Extra large', 20);
  await app.keyboard.press('ArrowRight');
  await check('Standard', 16);
  await app.goBack();
  await expect(text).toHaveCSS('font-size', '16px');
  await expect(text).toHaveCSS('line-height', '24px');
});

test('a deep edit syncs while each device keeps its own text size', async ({ app, device }) => {
  await appearance(app);
  await size(app, 'Extra large').click();
  await app.goBack();
  const list = `
    Trip
      Packing
        Camping
          Kitchen
            Supplies
              Breakfast
                Coffee
                  Filters`;
  await write(app, list);
  await synced(app);
  const other = await device();
  const filters = (page: Page) => bullet(page, 'Filters').locator('.text');
  await expect(filters(other)).toHaveCSS('font-size', '16px');
  await appearance(other);
  await size(other, 'Large').click();
  await other.goBack();
  await expect(filters(other)).toHaveCSS('font-size', '18px');

  await caretIn(app, 'Filters');
  // The space left on a 1280 by 720 screen at 200% zoom.
  await app.setViewportSize({ width: 640, height: 360 });
  await expect(filters(app)).toHaveCSS('font-size', '20px');
  await expect(filters(app)).toHaveCSS('line-height', '30px');
  await expect(app.getByRole('dialog', { name: 'Menu' })).toHaveCount(0);
  await expect(filters(app)).toBeFocused();
  const extra = ' for the small coffee pot and an extra box for the campsite';
  await app.keyboard.type(extra);
  expect(await focusedText(app)).toBe(`Filters${extra}|`);
  await expect.poll(() => app.evaluate(() => {
    const { x, y, height } = getSelection()!.getRangeAt(0).getBoundingClientRect();
    return document.activeElement!.contains(document.elementFromPoint(x, y + height / 2));
  })).toBe(true);
  await expectOutline(other, list + extra);
  await expect(filters(other)).toHaveCSS('font-size', '18px');
  await expect(filters(app)).toHaveCSS('font-size', '20px');
  await app.setViewportSize({ width: 1200, height: 800 });
  await expect(app.locator('aside')).toBeVisible();
  await expect(filters(app)).toBeFocused();
});

test('text size survives an offline restart and an invalid setting falls back to Standard', async ({ app }) => {
  await write(app, 'Tickets');
  await synced(app);
  await app.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const context = app.context();
  await context.setOffline(true);
  const url = app.url();
  await appearance(app);
  await size(app, 'Large').click();
  await app.close();
  const next = await context.newPage();
  await next.goto(url);
  const text = bullet(next, 'Tickets').locator('.text');
  await expect(text).toHaveCSS('font-size', '18px');
  await expect(text).toHaveCSS('line-height', '27px');
  await appearance(next);
  await expect(size(next, 'Large')).toBeChecked();
  await next.goBack();
  await next.evaluate(() => localStorage.setItem('swanflowy.textSize', 'unknown'));
  await next.reload();
  await expect(text).toHaveCSS('font-size', '16px');
  await appearance(next);
  await expect(size(next, 'Standard')).toBeChecked();
});
