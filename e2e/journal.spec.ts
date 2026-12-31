import { devices, type Page } from '@playwright/test';
import { addDays, formatDate } from '@swanflowy/core';
import { bullet, expect, expectOutline, inMenu, menu, outlineOf, part, synced, test, UP, write } from './fixtures.ts';

const ago = (n: number) => formatDate(addDays(new Date(), -n));
const go = (page: Page, where: string) => page.evaluate((to) => { location.hash = to; }, where);
const press = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true }).click();
/** A day in the calendar, which starts with this month. */
async function cell(page: Page, day: string) {
  const it = page.locator(`[data-day="${day}"]`);
  await expect(page.locator('[data-day]').first()).toBeVisible();
  while (!(await it.count())) await press(page, 'Previous month');
  return it;
}
const line = (page: Page) => page.locator('.check-line');
const entries = (page: Page) => page.locator('.day').evaluateAll((all) => all.map((d) => [d.querySelector('h2')!.firstChild!.textContent, d.querySelector('small')!.textContent, ...[...d.querySelectorAll('p')].map((p) => p.textContent)]));
/** A new check-in with the dialog. */
async function make(page: Page, name: string, kind: string, goal?: [string, string, string?], unit?: string) {
  await press(page, /^(New check-in|Something else…)$/);
  const box = page.getByRole('dialog', { name: 'New check-in' });
  await box.getByLabel('Name').fill(name);
  await box.getByRole('radio', { name: kind }).click();
  if (unit) await box.getByLabel('In', { exact: true }).fill(unit);
  if (goal) {
    await box.getByRole('combobox', { name: 'Goal' }).selectOption(goal[0]);
    await box.getByLabel('How many').fill(goal[1]);
    if (goal[2]) await box.getByLabel('How often').selectOption(goal[2]);
  }
  await box.getByRole('button', { name: 'Add' }).click();
  await expect(box).toHaveCount(0);
}

test('check in on Today, write about it, and read it back in the journal', async ({ app }) => {
  await write(app, 'House');
  await go(app, '#/journal');
  await press(app, 'Mood');
  await press(app, 'Walk');
  await expect(app.locator('.empty')).toContainText('on the Today page too');
  await make(app, 'Coffee', 'How many', ['At most', '3', 'a day']);
  await make(app, 'Sleep', 'How much', undefined, 'h');

  await go(app, '#/today');
  await expect(line(app)).toHaveText('awfulbadokaygoodgreatWalk0 of 3 coffeeSleep');
  await press(app, 'Mood: good');
  await press(app, /^One more: .*coffee$/);
  await press(app, /^One more: .*coffee$/);
  await press(app, 'One less: Coffee');
  await press(app, 'Walk');
  await press(app, 'Sleep');
  await app.keyboard.type('7:30');
  await app.keyboard.press('Enter');
  await expect(line(app)).toHaveText('awfulbadokaygoodgreatWalk1 of 3 coffee7.5 h sleep');
  await expect(app.getByRole('button', { name: 'Mood: good' })).toHaveAttribute('aria-pressed', 'true');
  // Something that is not a number changes nothing, nor does Escape.
  await press(app, '7.5 h sleep');
  await app.keyboard.type('a lot');
  await app.keyboard.press('Enter');
  await press(app, '7.5 h sleep');
  await app.keyboard.type('9');
  await app.keyboard.press('Escape');
  await expect(line(app)).toContainText('7.5 h sleep');

  await press(app, 'Write about today…');
  await app.keyboard.type('The boiler works.\nCalled Sam.');
  await app.keyboard.press('ControlOrMeta+Enter');
  await expect(app.locator('.written p')).toHaveText(['The boiler works.', 'Called Sam.']);
  await app.locator('.written').click();
  await expect(app.locator('.title .check-line')).toHaveText('awfulbadokaygoodgreatWalk1 of 3 coffee7.5 h sleep');
  await expect(app.locator('.title .note')).toHaveCount(0);
  await expectOutline(app, `
    The boiler works.
    Called Sam.`);

  await app.locator('nav').getByRole('link', { name: 'Journal' }).click();
  await expect.poll(() => entries(app)).toEqual([['Today', 'walk · 1 coffee · 7.5 h sleep', 'The boiler works.', 'Called Sam.']]);
  await expect(app.locator('.day svg')).toHaveAttribute('aria-label', 'good');
  // The journal is an ordinary bullet. Home leaves it to its own page, but a search finds it.
  await go(app, '#/');
  await expectOutline(app, '    House');
  await app.getByRole('searchbox').fill('Called Sam');
  await expect.poll(async () => (await outlineOf(app)).map((l) => l.trim())).toEqual(['Journal', expect.stringContaining(String(new Date().getFullYear())), 'Called Sam.']);
  // What was checked in can be taken back and undone like anything else.
  await go(app, '#/today');
  await press(app, 'Walk');
  await expect(app.getByRole('button', { name: 'Walk', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await app.keyboard.press('ControlOrMeta+z');
  await expect(app.getByRole('button', { name: 'Walk', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

async function trackSleep(app: Page) {
  await go(app, '#/journal');
  await press(app, 'Mood');
  await make(app, 'Sleep', 'How much', undefined, 'h');
  await go(app, '#/today');
}

test('a number is saved while typing, even before Back, another address or reload, and Escape gives it up', async ({ app }) => {
  await trackSleep(app);
  const field = app.getByLabel('Sleep in h');
  await press(app, 'Sleep');
  await app.keyboard.type('7,');
  await expect(field).toHaveValue('7,');
  await app.keyboard.type('5');
  await app.reload();
  await expect(line(app)).toContainText('7.5 h sleep');

  await press(app, '7.5 h sleep');
  await app.keyboard.type('8:15');
  await app.goBack();
  await expect(app.locator('.day')).toContainText('8.25 h sleep');
  await go(app, '#/today');
  await press(app, '8.25 h sleep');
  await field.fill('0');
  await go(app, '#/journal');
  await expect(app.locator('.day')).toContainText('0 h sleep');

  await go(app, '#/today');
  await press(app, '0 h sleep');
  await field.fill('6.5');
  await field.press('Escape');
  await expect(app.getByRole('button', { name: '0 h sleep' })).toBeFocused();
  await app.reload();
  await expect(line(app)).toContainText('0 h sleep');
});

test('one Undo takes back a whole number, even on the first check-in of the day', async ({ app }) => {
  await app.clock.setFixedTime(new Date());
  await app.reload();
  await trackSleep(app);
  await press(app, 'Sleep');
  await app.keyboard.type('7.5');
  await app.keyboard.press('Enter');
  await expect(line(app)).toContainText('7.5 h sleep');
  // A second visit to the same field starts its own edit, however soon it follows.
  await press(app, '7.5 h sleep');
  await app.keyboard.type('8.5');
  await app.keyboard.press('Enter');
  await app.keyboard.press('ControlOrMeta+z');
  await expect(line(app)).toContainText('7.5 h sleep');
  await app.keyboard.press('ControlOrMeta+z');
  await expect(line(app)).toContainText('Sleep');
});

test('a number reaches another device before blur, and Escape leaves its newer number alone', async ({ app, device }) => {
  await trackSleep(app);
  await synced(app);
  const other = await device();
  await go(other, '#/today');
  await press(app, 'Sleep');
  const field = app.getByLabel('Sleep in h');
  await app.keyboard.type('7:3');
  await expect(field).toHaveValue('7:3');
  await app.keyboard.type('0');
  await expect(line(other)).toContainText('7.5 h sleep');
  await expect(field).toBeFocused();

  await press(other, '7.5 h sleep');
  await other.keyboard.type('8');
  await press(other, 'Mood: good');
  await expect(app.getByRole('button', { name: 'Mood: good' })).toHaveAttribute('aria-pressed', 'true');
  await field.press('Escape');
  await expect(line(app)).toContainText('8 h sleep');
});

test('who wrote first can still choose what to check in, and a deleted bullet can be taken back right there', async ({ app }) => {
  await go(app, '#/journal');
  await press(app, 'Write about today…');
  await app.keyboard.type('It rained.');
  await app.keyboard.press('ControlOrMeta+Enter');
  await press(app, 'Choose what to check in…');
  const box = app.getByRole('dialog', { name: 'New check-in' });
  await box.getByRole('button', { name: 'Mood' }).click();
  await box.getByRole('button', { name: 'Add' }).click();
  await expect(line(app).getByRole('button', { name: 'Mood: good' })).toBeVisible();
  await expect(app.getByRole('button', { name: 'Choose what to check in…' })).toHaveCount(0);

  await app.locator('.day').click();
  await menu(app, 'It rained.', 'Delete');
  await expect(bullet(app, 'It rained.')).toHaveCount(0);
  await app.locator('.toast', { hasText: 'Deleted' }).getByRole('button', { name: 'Undo' }).click();
  await expect(bullet(app, 'It rained.')).toBeVisible();
});

test('look back: fill in a day, colors, a goal, and changing a check-in', async ({ app }) => {
  await go(app, '#/journal');
  await press(app, 'Drinks');
  // It can be changed before there is any day.
  await expect(app.getByRole('button', { name: 'Drinks, change it' })).toBeVisible();
  await go(app, '#/today');
  await press(app, /^One more: .*drinks$/i);
  await go(app, '#/journal');
  await expect(await cell(app, ago(0))).toHaveAttribute('data-level', '5');
  await expect(app.locator('.calendar p')).toHaveText('1 in all, on 1 of 1 day.');
  await (await cell(app, ago(3))).click();
  await press(app, /^One more: .*drinks$/i);
  await press(app, /^One more: .*drinks$/i);
  await press(app, /^(Add bullet|Start writing)$/);
  await app.keyboard.type('Rain all day');
  await app.keyboard.press(UP);
  await expect(app.locator('.page h1')).toHaveText('Journal');
  expect((await entries(app)).map(([, ...rest]) => rest)).toEqual([['1 drinks'], ['2 drinks', 'Rain all day']]);
  await expect(await cell(app, ago(3))).toHaveAttribute('data-level', '5');
  await expect(await cell(app, ago(3))).toHaveAccessibleName(/2 drinks, something written$/);
  await go(app, '#/today');
  await go(app, '#/journal');

  await press(app, 'Drinks, change it');
  const box = app.getByRole('dialog', { name: 'Change Drinks' });
  await box.getByLabel('Name').fill('Glasses of wine');
  await box.getByRole('combobox', { name: 'Goal' }).selectOption('At least');
  await box.getByLabel('How many').fill('2');
  await box.getByRole('button', { name: 'Save' }).click();
  await expect(app.locator('.findings')).toHaveText('1 today. The goal is at least 2 a day.');
  expect((await entries(app))[1]![1]).toBe('2 glasses of wine');

  // More than the goal allows has a color of its own, and is said in words.
  await press(app, 'Glasses of wine, change it');
  const again = app.getByRole('dialog', { name: 'Change Glasses of wine' });
  await again.getByRole('combobox', { name: 'Goal' }).selectOption('At most');
  await again.getByLabel('How many').fill('1');
  await again.getByRole('button', { name: 'Save' }).click();
  await expect(await cell(app, ago(3))).toHaveAttribute('data-level', 'over');
  await expect(await cell(app, ago(3))).toHaveAccessibleName(/2 glasses of wine, over the limit, something written$/);
  await expect(app.locator('.calendar p')).toContainText('Over the limit on 1 day.');
  await go(app, '#/today');
  await go(app, '#/journal');
  await expect(await cell(app, ago(0))).toHaveAttribute('data-level', /^[1-5]$/);

  await press(app, 'Glasses of wine, change it');
  await press(app, 'Remove');
  await expect(app.locator('[data-level]')).toHaveCount(0);
  await expect(app.locator('.day')).toHaveCount(2);
  await app.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(app.locator('.days [data-level]').first()).toBeVisible();
});

test('the calendar: months, a year in colors, and how often each mood was', async ({ app }) => {
  await go(app, '#/journal');
  await press(app, 'Mood');
  await press(app, 'Mood: good');
  await expect(await cell(app, ago(0))).toHaveAttribute('data-mood', '4');
  await expect(app.getByRole('button', { name: 'Next month' })).toBeDisabled();
  await press(app, 'Previous month');
  // With the keyboard, day by day and week by week.
  await app.locator('.days button').first().focus();
  await app.keyboard.press('ArrowRight');
  await app.keyboard.press('ArrowDown');
  await expect(app.locator('.days button').nth(8)).toBeFocused();
  await app.keyboard.press('Enter');
  await press(app, 'Mood: awful');
  await app.keyboard.press(UP);
  await expect(app.locator('.calendar h2')).toHaveText(new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' }));

  await app.getByRole('radio', { name: 'Year' }).click();
  await expect(app.locator('.calendar h2')).toHaveText(String(new Date().getFullYear()));
  await expect(app.locator('.year [data-mood="4"]')).toHaveCount(1);
  await expect(app.locator('.year button')).toHaveCount(12);
  const month = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  await press(app, month);
  await expect(app.locator('.calendar h2')).toHaveText(month);
  await expect(app.locator('.tally')).toHaveText('00010');
});

test('what can be checked in is no place to move things to', async ({ app }) => {
  await write(app, 'An old thought');
  await go(app, '#/journal');
  await press(app, 'Walk');
  await go(app, '#/');
  await bullet(app, 'An old thought').locator('.text').click();
  await app.keyboard.press('ControlOrMeta+Shift+m');
  for (const name of ['check', 'walk']) {
    await app.getByLabel('Move to…').last().fill(name);
    await expect(app.locator('.results')).toContainText('No bullet has that name');
  }
});

test('writing on the journal page, moving something there, and going to it', async ({ app }) => {
  await write(app, 'An old thought');
  await bullet(app, 'An old thought').locator('.text').click();
  await app.keyboard.press('ControlOrMeta+Shift+m');
  await app.getByLabel('Move to…').last().fill('jour');
  await expect(app.locator('.results')).toContainText('No bullet has that name');
  await app.keyboard.press('Escape');
  await go(app, '#/journal');
  await press(app, 'Write about today…');
  await expect(app.getByRole('dialog').getByRole('radio', { name: 'Note' })).toBeChecked();
  await app.keyboard.type('first line');
  await app.keyboard.press('ControlOrMeta+Enter');
  await expect(app.locator('.day p')).toHaveText(['first line']);

  await go(app, '#/');
  await bullet(app, 'An old thought').locator('.text').click();
  await app.keyboard.press('ControlOrMeta+Shift+m');
  await app.getByLabel('Move to…').last().fill('jour');
  await app.keyboard.press('Enter');
  await app.locator('.toast').getByRole('button', { name: 'Show' }).click();
  await expect(app.locator('.title .text')).toContainText(String(new Date().getFullYear()));
  await expectOutline(app, `
    An old thought
    first line`);
  // Going to it by name leads to the page, once.
  await app.keyboard.press('ControlOrMeta+k');
  await app.getByLabel('Go to…').last().fill('journal');
  await expect(app.locator('.results button')).toHaveCount(1);
  await app.keyboard.press('Enter');
  await expect(app.locator('.page h1')).toHaveText('Journal');
});

test('a phone and a laptop without a connection check in on the same day', async ({ device }) => {
  const laptop = await device();
  await go(laptop, '#/journal');
  for (const name of ['Mood', 'Walk']) await press(laptop, name);
  await synced(laptop);
  const phone = await device(devices['Pixel 7']);
  await go(phone, '#/today');
  await expect(line(phone)).toBeVisible();
  await phone.context().setOffline(true);
  await press(phone, 'Mood: great');
  await go(laptop, '#/today');
  await press(laptop, 'Walk');
  await synced(laptop);
  await phone.context().setOffline(false);
  for (const page of [laptop, phone]) {
    await expect(page.getByRole('button', { name: 'Mood: great' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Walk', exact: true })).toHaveAttribute('aria-pressed', 'true');
  }
  await go(phone, '#/journal');
  await expect(phone.locator('.day')).toHaveCount(1);
  // Nothing sticks out of the screen.
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('an agent sees the journal only after it was allowed', async ({ app, server }) => {
  await go(app, '#/today');
  await press(app, 'Write about today…');
  await app.keyboard.type('Nobody has to know this');
  await app.keyboard.press('ControlOrMeta+Enter');
  await synced(app);
  await go(app, '#/settings');
  await part(app, 'Agents');
  await press(app, 'New key');
  await app.getByLabel('Name').fill('Robo');
  await press(app, 'Create key');
  const key = await app.locator('.copy', { hasText: /^Key/ }).locator('code').textContent();
  const found = async () => (await (await app.request.post(`${server.url}/api/v1/search`, { data: { query: 'nobody' }, headers: { authorization: `Bearer ${key}` } })).json()).total;
  const allow = app.getByLabel('May see the journal and moments');
  await expect(allow).not.toBeChecked();
  expect(await found()).toBe(0);
  await allow.click();
  await expect(allow).toBeChecked();
  expect(await found()).toBe(1);
  await allow.click();
  await expect(allow).not.toBeChecked();
  expect(await found()).toBe(0);
});

test('looking at a day leaves nothing behind, and writing there makes it', async ({ app, device }) => {
  await go(app, '#/journal');
  await press(app, 'Mood');
  await (await cell(app, ago(3))).click();
  await expect(app.locator('.title .text')).toBeVisible();
  await go(app, '#/notes');
  await expect(app.locator('.title .text')).toHaveText('Notes');
  await go(app, '#/journal');
  await synced(app);
  const other = await device();
  await go(other, '#/?q=20');
  await expect(other.locator('.rows .row')).toHaveCount(0);
  await (await cell(app, ago(3))).click();
  await line(app).getByRole('button', { name: 'Mood: good' }).click();
  await app.getByRole('button', { name: /^(Add bullet|Start writing)$/ }).click();
  await app.keyboard.type('Snow all day');
  await synced(app);
  // In a search the check-in reads as a word.
  await go(other, '#/?q=snow');
  await expect(other.locator('.rows .row').filter({ hasText: 'Snow all day' })).toHaveCount(1);
  const found = other.locator('.rows .row', { has: other.locator('.hint') });
  await expect(found.locator('.hint')).toHaveText('good');
  await expect(other.locator('.rows')).not.toContainText('#mood');
});

test('a day in the trash comes back with what is checked in, also when it is mirrored', async ({ app }) => {
  const mirror = app.locator('.row').filter({ has: app.locator('> .line.mirror') });
  await write(app, 'Work');
  await go(app, '#/journal');
  await press(app, 'Mood');
  await press(app, 'Walk');
  await press(app, 'Mood: good');
  await go(app, `#/${ago(0)}`);
  await app.locator('.title .more').click();
  await inMenu(app, 'More…').click();
  await inMenu(app, 'Mirror to…').click();
  await app.keyboard.type('work');
  await app.keyboard.press('Enter');
  // The mirror goes first, or the day would take its place.
  await go(app, '#/');
  await mirror.locator('.more').click();
  await inMenu(app, 'Delete').click();
  await app.getByLabel('Search', { exact: true }).fill(String(new Date().getFullYear()));
  await menu(app, String(new Date().getFullYear()), 'Delete');
  await go(app, '#/trash');
  await app.locator('.entry').filter({ hasText: '(mirror)' }).getByRole('button', { name: /^Restore/ }).click();
  await go(app, '#/journal');
  await expect(app.locator('.day')).toHaveCount(0);
  await line(app).getByRole('button', { name: 'Walk' }).click();
  await expect(app.locator('.day small')).toHaveText('walk');
});

test('Escape on a new number leaves a deleted day and its old value in Trash', async ({ app }) => {
  await trackSleep(app);
  await press(app, 'Sleep');
  await app.keyboard.type('7.5');
  await app.keyboard.press('Enter');
  await go(app, '#/');
  const year = String(new Date().getFullYear());
  await app.getByLabel('Search', { exact: true }).fill(year);
  await menu(app, year, 'Delete');
  await go(app, '#/today');
  await press(app, 'Sleep');
  await app.keyboard.type('8');
  await app.keyboard.press('Escape');
  await go(app, '#/trash');
  const day = app.locator('.entry').filter({ hasText: year });
  await expect(day).toBeVisible();
  await day.getByRole('button', { name: /^Restore/ }).click();
  await go(app, '#/today');
  await expect(line(app)).toContainText('7.5 h sleep');
});
