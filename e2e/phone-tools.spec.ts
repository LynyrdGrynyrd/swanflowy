import { devices } from '@playwright/test';
import { caretIn, expect, expectOutline, focusedText, outlineOf, test, write } from './fixtures.ts';

const PHONE = { ...devices['Pixel 7'], viewport: { width: 320, height: 568 } };

test('phone tools insert a tag and link at the caret and redo without leaving the editor', async ({ device }) => {
  const phone = await device(PHONE);
  const start = 'Visit #museum\nHours\nCheck';
  await write(phone, start);
  await caretIn(phone, 'Check');
  const bar = phone.getByRole('toolbar', { name: 'Edit bullet' });
  const tap = async (name: string) => bar.getByRole('button', { name }).tap();
  await bar.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await expect(bar.getByRole('button', { name: 'Redo' })).toBeInViewport();
  await tap('Tag');
  await expect.poll(() => focusedText(phone)).toBe('Check #|');
  await phone.getByRole('option', { name: /#museum/ }).tap();
  await expect.poll(() => focusedText(phone)).toBe('Check #museum |');
  await tap('Undo');
  await expectOutline(phone, start);
  await tap('Redo');
  await expect.poll(() => focusedText(phone)).toBe('Check #museum |');
  await tap('Link to a bullet');
  await expect.poll(() => focusedText(phone)).toBe('Check #museum [[|');
  await phone.getByRole('option', { name: /Hours/ }).tap();
  await expect.poll(async () => (await outlineOf(phone))[2]).toMatch(/^Check #museum \[Hours\]\(#\/[^)]+\)/);
  await tap('Undo');
  await expect.poll(() => focusedText(phone)).toBe('Check #museum |');
});

test('a phone can open Go to and look up search words without a keyboard', async ({ device }) => {
  const phone = await device(PHONE);
  const go = phone.getByRole('banner').getByRole('button', { name: 'Go to…' });
  await expect(go).toBeInViewport({ ratio: 1 });
  await go.tap();
  const picker = phone.getByRole('combobox', { name: 'Go to…' });
  await expect(picker).toBeFocused();
  await picker.fill('Today');
  await phone.getByRole('option', { name: /Today/ }).first().tap();
  await expect(phone.locator('.page h1')).toHaveText('Today');
  await phone.getByRole('button', { name: 'Menu', exact: true }).tap();
  await phone.getByRole('button', { name: 'Search help' }).tap();
  const help = phone.getByRole('dialog', { name: 'Search help' });
  await expect(help).toContainText('date:overdue');
  await expect(help).toContainText('yesterday');
  await expect(help.locator('kbd')).toHaveCount(0);
  expect(await help.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await help.getByRole('button', { name: 'Close' }).tap();
  await expect(help).toHaveCount(0);
});

test('search completes tags and people while preserving the rest of the query', async ({ app }) => {
  await write(app, 'Tea #garden @Maya\nMilk #grocery @Maya');
  const search = app.getByRole('searchbox');
  const list = app.getByRole('listbox', { name: 'Suggestions' });
  await search.fill('Tea #g');
  await expect(list.getByRole('option')).toHaveText([/^#garden/, /^#grocery/]);
  await expect(search).toHaveAttribute('aria-controls', 'suggestions');
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(search).toHaveValue('Tea #grocery ');
  await expect(search).toBeFocused();
  await search.fill('@ma');
  await expect(list.getByRole('option')).toHaveText([/^@Maya/]);
  await search.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(search).toHaveValue('@ma');
  await search.fill('@m');
  await list.getByRole('option', { name: /Maya/ }).click();
  await expect(search).toHaveValue('@Maya ');
  await search.press('Escape');
  await expectOutline(app, 'Tea #garden @Maya\nMilk #grocery @Maya');
});

test('a tap in phone search completes a mention without changing the outline', async ({ device }) => {
  const phone = await device(PHONE);
  await write(phone, 'Book @Maya\nOther');
  await phone.locator('.search').tap();
  const search = phone.getByRole('searchbox');
  await expect(search).toBeFocused();
  await phone.keyboard.insertText('@');
  await expect(search).toHaveJSProperty('selectionStart', 1);
  const option = phone.getByRole('option', { name: /Maya/ });
  await expect(option).toBeInViewport({ ratio: 1 });
  await option.tap();
  await expect(search).toHaveValue('@Maya ');
  await expect(search).toBeFocused();
  await expectOutline(phone, 'Book @Maya');
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('phone tools wait for a word that the keyboard is still composing', async ({ device }) => {
  const phone = await device(PHONE);
  await write(phone, 'A #trip\nPlan');
  await caretIn(phone, 'Plan');
  const keys = await phone.context().newCDPSession(phone);
  await keys.send('Input.imeSetComposition', { text: 'ning', selectionStart: 4, selectionEnd: 4 });
  const bar = phone.getByRole('toolbar');
  await bar.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await bar.getByRole('button', { name: 'Tag' }).tap();
  await keys.send('Input.insertText', { text: 'ning' });
  await expect.poll(() => focusedText(phone)).toBe('Planning #|');
  await phone.getByRole('option', { name: /#trip/ }).tap();
  await expect.poll(() => focusedText(phone)).toBe('Planning #trip |');
});
