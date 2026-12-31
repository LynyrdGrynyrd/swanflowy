import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { bullet, choose, day, expect, expectOutline, inMenu, menu, outlineOf, part, test, write } from './fixtures.ts';

const side = (page: Page, name: string | RegExp) => page.locator('aside').getByRole('link', { name });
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
  await side(app, 'Notes').click();
  const done = `
    Change the filter @${day(3)} every 3 days
      Log
        ${today()}
    Once @${day(0)}`;
  await expectOutline(app, done);
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, `
    Change the filter @${day(0)} every 3 days
      Log
    Once @${day(0)}`);
  await app.keyboard.press('ControlOrMeta+Shift+z');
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

test('a search is kept in the menu under a name of its own', async ({ app }) => {
  await write(app, `
    Garden
      Sow peas #outside
      Clean the shed
    Paint the fence #outside`);
  const search = app.locator('.search input');
  const found = ['Garden', '  Sow peas #outside', 'Paint the fence #outside'].map((l) => `    ${l}`).join('\n');
  await search.fill('#outside -shed');
  await app.getByRole('button', { name: 'Keep this search' }).click();
  await expect(app.getByLabel('Name of this search')).toHaveValue('#outside -shed');
  await app.keyboard.type('For a dry day');
  await app.keyboard.press('Enter');
  await expect(app.locator('.toast')).toContainText('“For a dry day” is in the menu now');
  await expect(app.getByRole('button', { name: 'Kept as “For a dry day”' })).toBeVisible();

  // From the menu it opens the search, not the bullet.
  await side(app, /^Today/).click();
  await side(app, 'For a dry day').click();
  await expect(search).toHaveValue('#outside -shed');
  await expectOutline(app, found);
  await expect(app.locator('aside [aria-current]')).toHaveText('For a dry day');
  // And so does *Go to…*.
  await side(app, /^Today/).click();
  await app.keyboard.press('ControlOrMeta+k');
  await app.keyboard.type('dry day');
  await app.keyboard.press('Enter');
  await expect(search).toHaveValue('#outside -shed');
  await expectOutline(app, found);

  // It is an ordinary bullet, and its link opens the search as well.
  await app.getByRole('button', { name: 'Kept as “For a dry day”' }).click();
  await expect(search).toHaveValue('');
  await app.keyboard.press('Escape'); // while it is being edited, its text is only text
  await bullet(app, 'For a dry day').locator('[data-href]').click();
  await expect(search).toHaveValue('#outside -shed');
  await expectOutline(app, found);

  // Without it, the search can be kept again.
  await app.getByRole('button', { name: 'Kept as “For a dry day”' }).click();
  await menu(app, 'For a dry day', 'Unstar');
  await expect(side(app, 'For a dry day')).toHaveCount(0);
  await search.fill('#outside -shed');
  await expect(app.getByRole('button', { name: 'Keep this search' })).toBeVisible();
  // One that finds nothing is not worth a place there.
  await search.fill('#indoors');
  await expect(app.locator('.outline .empty')).toContainText('Nothing matches “#indoors”');
  await expect(app.getByRole('button', { name: 'Keep this search' })).toHaveCount(0);
});

test('a page for plans comes with a to-do for every week', async ({ app }) => {
  await app.getByRole('button', { name: 'Add a page…' }).click();
  await app.getByRole('dialog', { name: 'Add a page' }).getByRole('button', { name: 'Plans' }).click();
  await expect(app.locator('.title .text')).toHaveText('Plans');
  await expect(app.locator('.rows .kind-h2 .text')).toHaveText(['This quarter', 'This week', 'Earlier']);
  await expect(side(app, 'Plans')).toHaveAttribute('aria-current', 'page');
  // On another day it is as easy to change as any date.
  const date = bullet(app, 'Plan the week').locator('> .line .date');
  await expect(date).toContainText('19:00 every sun');
  await date.click();
  await expect(app.getByLabel('Repeat')).toHaveValue('every sun');
  // The quarter comes back too, on its first day.
  await expect(bullet(app, 'Write the quarter').locator('> .line .date')).toContainText('every 3 months');
});

test('the week is planned on one page, and the next one begins there', async ({ app }) => {
  // Made with version 0.14, and changed since.
  await write(app, `
    Plans
      This quarter
      This week
        Finish the slides
        Call Ana @${day(1)} 15:00
      Earlier
    Chores
      Garden @${day(-2)}
      Bins @${day(0)}
      Far away @${day(8)}`);
  for (const text of ['Call Ana', 'Garden', 'Bins', 'Far away']) await menu(app, text, 'To-do');
  // Not on every page.
  await bullet(app, 'Chores').locator('> .line .bullet').click();
  await expect(app.getByRole('button', { name: 'Begin a new week' })).toHaveCount(0);
  await app.goBack();
  await bullet(app, 'Plans').locator('> .line .bullet').click();
  const days = app.getByRole('list', { name: 'The next days' }).getByRole('listitem');
  await expect(days).toHaveCount(8);
  await expect(days.nth(0)).toHaveText('Today Bins');
  await expect(days.nth(1)).toHaveText('Tomorrow Call Ana 3:00 PM');
  await expect(days.nth(2)).toHaveText(/–$/);
  await expect(app.getByRole('link', { name: 'Overdue 1' })).toHaveAttribute('href', '#/today');
  // It keeps up with what is written below it.
  await app.getByRole('checkbox', { name: 'Call Ana' }).click();
  await expect(days.nth(1)).toHaveText('Tomorrow –');
  await app.keyboard.press('ControlOrMeta+z');
  await expect(days.nth(1)).toHaveText('Tomorrow Call Ana 3:00 PM');

  const begin = app.getByRole('button', { name: 'Begin a new week' });
  const written = () => outlineOf(app).then((all) => all.map((line) => line.replace(/ @?(Tomorrow|\d{4}-).*/, '')));
  const before = ['This quarter', 'This week', '  Finish the slides', '  Call Ana', 'Earlier'];
  await expect.poll(written).toEqual(before);
  await begin.click();
  await expect(app.locator('.toast')).toContainText('is under Earlier');
  await expect.poll(written).toEqual(['This quarter', 'This week', '  Call Ana', 'Earlier', `  + Until ${today()}`]);
  await app.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(written).toEqual(before);
  await begin.click();
  await begin.click();
  await expect(app.locator('.toast')).toContainText('There is nothing to put away');
  await expect.poll(written).toHaveLength(5);
});

test('the journal goes to a spreadsheet, and comes back from it', async ({ app, server }) => {
  const settings = async (title: string) => { await app.goto(`${server.url}/#/settings`); await part(app, title); };
  const load = async (csv: string) => {
    await settings('Import and restore');
    await app.locator('summary', { hasText: 'A journal, from a spreadsheet' }).click();
    await choose(app, () => app.getByRole('button', { name: 'Import a journal' }).click(), { name: 'journal.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  };
  const csv = '\ufeffdate,Walk (yes or no),Thanks (words: What was good?),text\r\n2026-03-01,yes,Snow,"\'=1+1 is two\nSoup"\r\n2026-03-02,,,Rain\r\n';
  await load(csv);
  await expect(app.locator('.day p')).toHaveText(['Rain', /Snow$/, '=1+1 is two', 'Soup']);
  await settings('Copy and export');
  const [saved] = await Promise.all([app.waitForEvent('download'), app.getByRole('button', { name: 'Export the journal' }).click()]);
  expect(saved.suggestedFilename()).toMatch(/^swanflowy-journal-\d{4}-\d\d-\d\d\.csv$/);
  expect(readFileSync(await saved.path(), 'utf8')).toBe(csv);
  await load(csv);
  await expect(app.locator('.toast')).toContainText('There is nothing new in that file');
});
