import type { Page } from '@playwright/test';
import { formatDate } from '@swanflowy/core';
import { bullet, expect, expectOutline, inMenu, menu, outlineOf, test, write } from './fixtures.ts';

const side = (page: Page, name: string | RegExp) => page.locator('aside').getByRole('link', { name });
const day = (n: number) => { const d = new Date(); return formatDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); };
const today = () => new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

test('something that repeats keeps a log of when it was done', async ({ app }) => {
  await write(app, `
    Change the filter @${day(0)} every 3 days
    Once @${day(0)}`);
  await menu(app, 'Change the filter', 'Keep a log');
  await expect(app.locator('.toast')).toContainText('the date is added to “Log”');
  // From Today, where the bullet itself is not on screen.
  await side(app, /^Today/).click();
  await app.getByRole('checkbox', { name: 'Complete Change the filter' }).click();
  await expect(app.locator('.toast')).toContainText('Done. Next:');
  await expect(app.locator('.page')).not.toContainText(today());
  await side(app, 'Home').click();
  const done = `
    Change the filter @${day(3)} every 3 days
      Log
        ${today()}
    Once @${day(0)}`;
  await expectOutline(app, done);
  await app.keyboard.press('Control+z');
  await expectOutline(app, `
    Change the filter @${day(0)} every 3 days
      Log
    Once @${day(0)}`);
  await app.keyboard.press('Control+Shift+z');
  await expectOutline(app, done);
  // One is enough, and what does not repeat has none.
  for (const text of ['Change the filter', 'Once']) {
    await bullet(app, text).locator('> .line').hover();
    await bullet(app, text).locator('> .line .more').click();
    await inMenu(app, 'More…').click();
    await expect(inMenu(app, 'Duplicate')).toBeVisible();
    await expect(inMenu(app, 'Keep a log')).toHaveCount(0);
    await app.keyboard.press('Escape');
  }
});
