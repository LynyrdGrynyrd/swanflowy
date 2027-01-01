import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { devices, type Page } from '@playwright/test';
import { addTo, fromText, INBOX, mirror, NOTES, Outline } from '@swanflowy/core';
import { caretIn, bullet, day, exchange, expect, expectOutline, focusedText, inMenu, menu, outlineOf, part, PASSWORD, paste, synced, test, write } from './fixtures.ts';

const box = (page: Page) => page.getByRole('dialog', { name: 'Quick add' });
const field = (page: Page) => box(page).getByRole('textbox');
const sheet = (page: Page) => page.getByRole('dialog', { name: 'To-do' });
const side = (page: Page, name: string) => page.locator('aside').getByRole('link', { name });
const entries = (page: Page) => page.locator('.entry .what span').allTextContents();
const openSide = async (page: Page) => { if (!(await page.locator('aside.open').count())) await page.getByRole('button', { name: 'Menu', exact: true }).click(); };

test('quick add reads dates and priorities, and files in the inbox', async ({ app }) => {
  await app.keyboard.press('ControlOrMeta+j');
  await expect(field(app)).toBeFocused();
  await app.keyboard.type('call Ana tomorrow at 9 p1');
  await expect(box(app).locator('.chips button')).toHaveText(['Priority 1', /^Tomorrow 9:00/]);
  await app.keyboard.press('Shift+Enter');
  await app.keyboard.type('watch Friday Night Lights');
  await expect(box(app).locator('.chips button')).toHaveCount(3);
  await box(app).locator('.chips button').last().click();
  await app.keyboard.press('ControlOrMeta+Enter');
  await expect(box(app)).toHaveCount(0);
  // Notes is for the owner's own lists.
  await expectOutline(app, '');
  await openSide(app);
  await expect(side(app, 'Inbox').locator('small')).toHaveText('2');
  await side(app, 'Inbox').click();
  await expectOutline(app, `
    call Ana @${day(1)} 09:00
    watch Friday Night Lights`);
  await expect(bullet(app, 'call Ana').locator('> .line')).toHaveClass(/kind-todo.* p1/);
  // Quick notes and to-dos share the Inbox. Ideas have their own page.
  await app.keyboard.press('ControlOrMeta+j');
  await expect(box(app).locator('.place')).toHaveText('Goes to Inbox');
  await box(app).getByRole('radio', { name: 'Note' }).click();
  await expect(box(app).locator('.place')).toHaveText('Goes to Inbox');
  await box(app).getByRole('radio', { name: 'Idea' }).click();
  await expect(box(app).locator('.place')).toHaveText('Goes to Ideas');
});

test('quick add shows the destination before saving at double text size on a small phone', async ({ device }) => {
  const phone = await device({ ...devices['Pixel 7'], viewport: { width: 320, height: 568 } });
  await expect(phone.locator('.outline')).toBeVisible();
  await phone.evaluate(() => document.documentElement.style.setProperty('--size', '32px'));
  await phone.keyboard.press('ControlOrMeta+j');
  await field(phone).fill('Draft the proposal tomorrow 9am');
  await expect(box(phone)).toContainText('Draft saved on this device');
  await expect(box(phone)).toContainText('Reopen Quick add');
  const place = box(phone).getByRole('button', { name: 'Goes to Inbox' });
  await expect(place).toBeInViewport({ ratio: 1 });
  expect(await place.locator('span').evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
  await expect(box(phone).getByRole('button', { name: 'Add', exact: true })).toBeInViewport({ ratio: 1 });
});

test('quick add keeps the date, destination and Add in view above a phone keyboard with large text', async ({ device }) => {
  const phone = await device({ ...devices['Pixel 7'], viewport: { width: 320, height: 640 } });
  await phone.evaluate(() => document.documentElement.style.setProperty('--size', '32px'));
  await phone.getByRole('button', { name: 'Quick add' }).last().tap();
  await phone.setViewportSize({ width: 320, height: 340 });
  await field(phone).fill('Call Sam next Friday at 9');
  const add = box(phone).getByRole('button', { name: 'Add', exact: true });
  // Check before tapping. A tap can scroll a hidden button into view.
  await expect(add).toBeInViewport({ ratio: 1 });
  await expect(box(phone).getByRole('button', { name: 'Goes to Inbox' })).toBeInViewport({ ratio: 1 });
  await expect(box(phone).locator('.chips button')).toBeInViewport({ ratio: 1 });
  await expect(field(phone)).toBeInViewport({ ratio: 1 });
  await expect(field(phone)).toBeFocused();
  await add.tap();
  await expect(box(phone).getByRole('status')).toContainText('Added to Inbox');
});

test('quick add keeps the active end of a draft in sight when the keyboard comes and goes', async ({ device }) => {
  const phone = await device({ ...devices['Pixel 7'], viewport: { width: 320, height: 720 } });
  await phone.evaluate(() => document.documentElement.style.setProperty('--size', '32px'));
  await phone.getByRole('button', { name: 'Quick add' }).last().tap();
  const draft = field(phone);
  const resize = (height: number) => phone.setViewportSize({ width: 320, height });
  const text = 'Register the children for the winter swimming club and pay by Friday 5pm';
  await draft.fill(text);
  const atEnd = () => draft.evaluate((el) => el.scrollTop > 0 && el.scrollHeight - el.scrollTop - el.clientHeight <= 1);
  await resize(408);
  await expect.poll(atEnd).toBe(true);
  await expect(draft).toHaveJSProperty('selectionStart', text.length);
  const add = box(phone).getByRole('button', { name: 'Add', exact: true });
  await expect(add).toBeInViewport({ ratio: 1 });
  await resize(720);
  await expect.poll(() => draft.evaluate((el) => el.scrollTop)).toBe(0);
  // The same space left by a keyboard that overlays the page.
  await phone.evaluate(() => document.documentElement.style.setProperty('--lift', '312px'));
  await expect.poll(atEnd).toBe(true);
  expect(await add.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(408);
  await phone.evaluate(() => document.documentElement.style.removeProperty('--lift'));
  await expect.poll(() => draft.evaluate((el) => el.scrollTop)).toBe(0);

  // A backward selection ends on the fourth line. Scrolling to the bottom would hide it.
  await draft.fill('one\ntwo\nthree\nfour\nfive\nsix');
  await draft.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(14, 25, 'backward'));
  await resize(408);
  await expect.poll(() => draft.evaluate((el) => {
    const style = getComputedStyle(el);
    const line = parseFloat(style.lineHeight);
    const top = parseFloat(style.paddingTop) + 3 * line - el.scrollTop;
    return top >= 0 && top + line <= el.clientHeight;
  })).toBe(true);
  await expect(draft).toHaveJSProperty('selectionDirection', 'backward');
  await phone.keyboard.type('z');
  await expect(draft).toHaveValue('one\ntwo\nthree\nzix');
});

test('quick add says which date it understood once the typing is over, and at once where it went', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await phone.getByRole('button', { name: 'Quick add' }).last().tap();
  const region = box(phone).getByRole('status');
  await expect(region, 'there before it has something to say').toHaveText('');
  const said = await region.evaluateHandle((el) => {
    const all: string[] = [];
    new MutationObserver(() => all.push(el.textContent!)).observe(el, { childList: true, characterData: true, subtree: true });
    return all;
  });
  await phone.keyboard.type('Call Ana tomorrow 9am p1', { delay: 20 });
  await expect(region).toHaveText('Priority 1, Tomorrow 9:00 AM. Draft saved here.');
  await phone.keyboard.press('Enter');
  await expect(region).toHaveText('Added to Inbox, for tomorrow 9:00 AM');
  await phone.keyboard.type('Milk');
  await phone.keyboard.press('Enter');
  await expect(region).toHaveText('Added to Inbox');
  // Nothing in the middle of a word, and the same message again for the next one.
  expect(await said.jsonValue()).toEqual(['Priority 1, Tomorrow 9:00 AM. Draft saved here.', 'Added to Inbox, for tomorrow 9:00 AM', '', 'Added to Inbox']);
  const close = box(phone).getByRole('button', { name: 'Close', exact: true });
  await expect(close).toBeInViewport({ ratio: 1 });
  await close.tap();
  await expect(box(phone)).toBeHidden();
});

test('a quick note waits in Inbox and can move to Notes and back', async ({ app, device }) => {
  await write(app, 'Projects');
  await openSide(app);
  await side(app, 'Notes').click();
  await expect(app).toHaveURL(/#\/notes$/);
  await expectOutline(app, 'Projects');
  await app.keyboard.press('ControlOrMeta+j');
  await box(app).getByRole('radio', { name: 'Note' }).click();
  await expect(box(app).locator('.place')).toHaveText('Goes to Inbox');
  await app.keyboard.type('Paint');
  await app.keyboard.press('Enter');
  await app.keyboard.type('green in the kitchen');
  await app.keyboard.press('ControlOrMeta+Enter');
  await expectOutline(app, 'Projects');
  await side(app, 'Inbox').click();
  await expectOutline(app, '+ Paint');
  await menu(app, 'Paint', 'Move to');
  await expect(app.getByRole('option')).toHaveText(['Inbox', 'Notes', 'Ideas', 'Projects']);
  await app.getByRole('option', { name: 'Notes', exact: true }).click();
  await expectOutline(app, '');
  await app.locator('.toast').getByRole('button', { name: 'Show' }).click();
  await expectOutline(app, '+ Paint\nProjects');
  await menu(app, 'Paint', 'Move to');
  await app.keyboard.type('inb');
  await app.keyboard.press('Enter');
  await expectOutline(app, 'Projects');
  await app.locator('.toast').getByRole('button', { name: 'Show' }).click();
  await expectOutline(app, '+ Paint');
  await side(app, 'Notes').click();
  await expectOutline(app, 'Projects');
  // A bullet in Inbox cannot become the parent of one in Notes.
  await bullet(app, 'Projects').locator('.text').click();
  await app.keyboard.press('Tab');
  await expectOutline(app, '    Projects');
  await app.getByRole('searchbox').fill('green');
  await expect.poll(async () => (await outlineOf(app)).map((l) => l.trim())).toEqual(['Inbox', 'Paint', 'green in the kitchen']);
  // Another device has the same lists.
  await synced(app);
  const other = await device();
  await side(other, 'Inbox').click();
  await expectOutline(other, '    + Paint');
});

test('notes, ideas, choosing a place, and a box closed by accident', async ({ app }) => {
  await write(app, 'Projects');
  await app.getByRole('button', { name: 'Quick add' }).click();
  await box(app).getByRole('radio', { name: 'Note' }).click();
  await field(app).fill('Paint\ngreen\nblue');
  await app.keyboard.press('Escape');
  await app.keyboard.press('ControlOrMeta+j');
  await app.keyboard.type(' tomorrow');
  await expect(field(app)).toHaveValue('Paint\ngreen\nblue tomorrow');
  await box(app).getByRole('radio', { name: 'Note' }).click();
  await box(app).locator('.place').click();
  await app.getByLabel('Add to…').last().fill('proj');
  await app.keyboard.press('Enter');
  await expect(box(app).locator('.place')).toHaveText('Goes to Projects');
  await box(app).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(bullet(app, 'Paint').locator('.first-line')).toHaveText('green');
  await bullet(app, 'Paint').getByRole('button', { name: 'Expand' }).click();
  await expectOutline(app, `
    Projects
      Paint
        green
        blue tomorrow`);
  await openSide(app);
  await side(app, 'Ideas').click();
  await expect(app.locator('.page')).toContainText('for what you are curious about');
  await app.getByRole('button', { name: 'Add idea' }).click();
  await app.keyboard.type('a small boat #outdoors');
  await expect(field(app)).toHaveValue('a small boat #outdoors');
  await app.keyboard.press('Enter');
  await app.keyboard.press('ControlOrMeta+j');
  await app.keyboard.type('learn welding');
  await app.keyboard.press('Enter');
  await expect.poll(() => entries(app)).toEqual(['learn welding', 'a small boat #outdoors']);
  await app.getByRole('group', { name: 'Tags' }).getByRole('button').click();
  await expect.poll(() => entries(app)).toEqual(['a small boat #outdoors']);
  await app.goto(`${app.url().split('#')[0]}#/add?as=idea&text=from%20outside`);
  await expect(field(app)).toHaveValue('from outside');
});

const menuOf = async (page: Page, entry: string, command: string) => {
  await page.getByRole('button', { name: `Actions for ${entry}` }).click();
  await inMenu(page, command).click();
};

test('Today, To-dos and catching up', async ({ app }) => {
  await write(app, `
    late @${day(-3)}
    meeting @${day(0)} 23:58
    soon @${day(2)}
    whenever`);
  for (const name of ['late', 'soon', 'whenever']) await menu(app, name, 'To-do');
  await openSide(app);
  await expect(side(app, 'Today').locator('small')).toHaveText('2');
  await side(app, 'Today').click();
  await expect.poll(() => entries(app)).toEqual(['late', 'meeting']);
  await app.getByRole('button', { name: 'Move all to today' }).click();
  await expect(app.locator('.overdue')).toHaveCount(0);
  await expect.poll(() => entries(app)).toEqual(['meeting', 'late']);
  await app.getByRole('button', { name: 'Add to-do' }).click();
  await expect(box(app).locator('.chips')).toHaveText('Today');
  await app.keyboard.type('stretch');
  await app.keyboard.press('Enter');
  await expect.poll(() => entries(app)).toEqual(['meeting', 'stretch', 'late']);

  // The menu works here too, and so does changing the date.
  await app.getByRole('button', { name: 'Actions for late' }).click();
  await inMenu(app, 'Priority 1').click();
  await expect.poll(() => entries(app)).toEqual(['meeting', 'late', 'stretch']);
  await app.getByRole('button', { name: 'Date of late' }).click();
  await app.getByLabel('Type a date').fill('tomorrow');
  await app.keyboard.press('Enter');
  await expect.poll(() => entries(app)).toEqual(['meeting', 'stretch']);
  await app.getByRole('checkbox', { name: 'Complete stretch' }).click();
  await expect.poll(() => entries(app)).toEqual(['meeting']);
  await app.locator('.toast button').click();
  await expect.poll(() => entries(app)).toEqual(['meeting', 'stretch']);

  // A day that is finished says so, and what was done can still be found.
  await app.getByRole('button', { name: 'Date of stretch' }).click();
  await app.locator('.soon').getByRole('button', { name: 'Tomorrow' }).click();
  await expect.poll(() => entries(app)).toEqual(['meeting']);
  await menuOf(app, 'meeting', 'Complete');
  await expect(app.getByText('All done for today')).toBeVisible();
  await app.getByText('Done today (1)').click();
  await app.getByRole('checkbox', { name: 'Reopen meeting' }).click();
  await expect(app.getByText('Done today')).toHaveCount(0);
  await expect.poll(() => entries(app)).toEqual(['meeting']);

  await side(app, 'To-dos').click();
  await expect(app.locator('.page h2')).toHaveText(['Today', 'Later', 'Without a date (1)']);
  await expect(app.locator('.page h3')).toHaveText([/Tomorrow/, /./]);
  await expect.poll(() => entries(app)).toEqual(['meeting', 'late', 'stretch', 'soon', 'whenever']);
  await app.getByText('Without a date (1)').click();
  await expect.poll(() => entries(app)).toEqual(['meeting', 'late', 'stretch', 'soon']);
  await app.locator('.what', { hasText: 'soon' }).click();
  await sheet(app).getByRole('button', { name: /^Show in/ }).click();
  await expect(app.locator('.outline')).toBeVisible();
});

test('a deadline is typed next to the day to work on it, and shows on Today in time', async ({ app }) => {
  await app.keyboard.press('ControlOrMeta+j');
  await app.keyboard.type('pay the taxes in 9 days deadline in 2 days');
  const chips = box(app).locator('.chips button');
  await expect(chips).toHaveCount(2);
  await expect(chips.first()).toHaveText(/^Work date /);
  await expect(chips.last()).toHaveText(/^Deadline /);
  const warning = box(app).getByText('The work date is after the deadline.', { exact: true });
  await expect(warning).toBeVisible();
  // Left as text, and with that also its day.
  await box(app).getByTitle('Keep “deadline in 2 days” as text').click();
  await expect(chips).toHaveCount(1);
  await expect(chips).not.toHaveText(/Deadline/);
  await expect(warning).toHaveCount(0);
  await field(app).fill('pay the taxes tomorrow, deadline tomorrow');
  await expect(chips).toHaveCount(2);
  await expect(warning).toHaveCount(0);
  await field(app).fill('pay the taxes in 9 days, deadline tomorrow');
  await app.keyboard.press('Enter');
  await expect(app.locator('.toast')).toContainText('Deadline tomorrow. Planned for');
  await app.keyboard.press('ControlOrMeta+j');
  await app.keyboard.type('renew the passport deadline in 5 days');
  await app.keyboard.press('Enter');
  await expect(app.locator('.toast')).toContainText('Added to Inbox. Deadline');
  await expect(app.locator('.toast')).not.toContainText('Planned for');
  await expect(box(app)).toHaveCount(0);

  await openSide(app);
  await side(app, 'Today').click();
  const near = app.locator('section', { has: app.getByRole('heading', { name: 'Deadlines' }) });
  await expect(near.locator('.what')).toHaveText([/^pay the taxesDeadline tomorrow/]);
  await expect(app.locator('.overdue')).toHaveCount(0);
  await expect(side(app, 'Today').locator('small')).toHaveCount(0);
  // Another day for the work leaves the deadline, and one box for the work and the deadline takes one step back.
  await app.getByRole('button', { name: 'Work date for pay the taxes' }).click();
  await app.locator('.soon').getByRole('button', { name: 'Today' }).click();
  await expect(near).toHaveCount(0);
  await expect(app.locator('.entry .what')).toHaveText([/^pay the taxesDeadline tomorrow/]);
  await side(app, 'Inbox').click();
  await expectOutline(app, `
    renew the passport | Deadline @${day(5)}
    pay the taxes @${day()}  | Deadline @${day(1)}`);
});

test('the date box sets, changes and removes a deadline without the day to work on it', async ({ app }) => {
  await write(app, 'First');
  await paste(app, `\n- [ ] Pay the taxes\n- [ ] Call Ana @${day(3)}\n- Milk\n- [ ] Dentist (@${day(2)}), call`);
  const dates = app.getByRole('dialog', { name: 'Date' });
  const deadline = dates.getByLabel('Deadline', { exact: true });
  const [save, status] = [dates.getByRole('button', { name: 'Save' }), dates.getByRole('status')];
  await menu(app, 'Pay the taxes', 'Date or reminder…');
  await expect(status).toHaveText('Today');
  await deadline.fill(day(6));
  await expect(status).toHaveText(/^Deadline /);
  await expect(dates.locator('.grid [aria-pressed=true]')).toHaveCount(0);
  await save.click();
  await expectOutline(app, `
    First
    Pay the taxes | Deadline @${day(6)}
    Call Ana @${day(3)}
    Milk
    Dentist (@${day(2)}), call`);
  // Both at once are one step for Undo.
  await menu(app, 'Call Ana', 'Date or reminder…');
  await deadline.fill(day(8));
  await dates.getByLabel('Type a date').fill('in 4 days');
  await expect(status).toHaveText(/ · Deadline /);
  await app.keyboard.press('Enter');
  await expect(bullet(app, 'Call Ana').locator('.line')).toHaveText(new RegExp(`@${day(4)}.*Deadline @${day(8)}`));
  await app.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await outlineOf(app))[2]).toBe(`Call Ana @${day(3)}`);
  // A click on the deadline itself opens the same box, and starts there.
  await bullet(app, 'Pay the taxes').locator('.note .date').click();
  await expect(deadline).toBeFocused();
  await expect(status).toHaveText(/^Deadline /);
  await save.click();
  await expect.poll(async () => (await outlineOf(app))[1]).toBe(`Pay the taxes | Deadline @${day(6)}`);
  await bullet(app, 'Pay the taxes').locator('.note .date').click();
  await deadline.fill(day(7));
  await app.keyboard.press('Enter');
  await expect.poll(async () => (await outlineOf(app))[1]).toBe(`Pay the taxes | Deadline @${day(7)}`);
  await bullet(app, 'Pay the taxes').locator('.note .date').click();
  await dates.getByRole('button', { name: 'Remove deadline' }).click();
  await expect(deadline).toBeFocused();
  await expect(status).toHaveText('No deadline');
  await save.click();
  await expect.poll(async () => (await outlineOf(app))[1]).toBe('Pay the taxes');
  // The words around the other date stay as they are.
  await menu(app, 'Dentist', 'Date or reminder…');
  await deadline.fill(day(4));
  await save.click();
  await expect.poll(async () => (await outlineOf(app)).at(-1)).toBe(`Dentist (@${day(2)}), call | Deadline @${day(4)}`);
  // Writing in the note goes on above it.
  await caretIn(app, 'Dentist');
  await app.keyboard.press('Shift+Enter');
  await app.keyboard.type('Ask for Ana');
  await expect.poll(async () => (await outlineOf(app)).at(-1)).toMatch(new RegExp(`\\| Ask for Ana\nDeadline @${day(4)}$`));
  await caretIn(app, 'Dentist');
  await app.keyboard.press('Shift+Enter');
  await app.keyboard.press('Enter');
  await app.keyboard.type('or Bob');
  await expect.poll(async () => (await outlineOf(app)).at(-1)).toMatch(new RegExp(`\\| Ask for Ana\nor Bob\nDeadline @${day(4)}$`));
  // Only a to-do can have one.
  await menu(app, 'Milk', 'Date or reminder…');
  await expect(status).toBeVisible();
  await expect(deadline).toHaveCount(0);
});

test('on a small phone the deadline comes into sight, Save stays there, and a long date leaves room for the menu', async ({ device }) => {
  const phone = await device({ ...devices['Pixel 7'], viewport: { width: 360, height: 600 } });
  await write(phone, 'First');
  // In another year, so that the date is written in full.
  await paste(phone, `\n- [ ] Order the cake @2035-12-30\n  > Deadline @${day(1)}`);
  const dates = phone.getByRole('dialog', { name: 'Date' });
  await bullet(phone, 'Order the cake').locator('.date').first().tap();
  await expect(dates.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });
  await dates.getByRole('button', { name: 'Cancel' }).tap();
  await bullet(phone, 'Order the cake').locator('.note .date').tap();
  await expect(dates.getByLabel('Deadline', { exact: true })).toBeInViewport({ ratio: 1 });
  await dates.getByRole('button', { name: 'Cancel' }).tap();
  await phone.evaluate(() => { location.hash = '#/today'; });
  const middle = async (name: string) => { const b = (await phone.getByRole('button', { name }).boundingBox())!; return b.y + b.height / 2; };
  await expect(phone.getByText('Deadline tomorrow')).toBeVisible();
  expect(await phone.locator('.entry small').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(Math.abs(await middle('Actions for Order the cake') - await middle('Work date for Order the cake'))).toBeLessThan(3);
});

test('a deadline survives what is written in the note next to it, also on another device', async ({ app, device }) => {
  await write(app, 'First');
  await paste(app, `\n- [ ] Pay the taxes @${day()}\n  > Ask Ana`);
  await synced(app);
  await caretIn(app, 'Pay the taxes');
  const heard = () => app.evaluate(() => document.getElementById(document.activeElement!.getAttribute('aria-describedby') ?? '')?.textContent);
  await expect.poll(heard).toBe('To-do, Today');
  await app.evaluate(() => { location.hash = '#/today'; });
  await app.locator('.entry .what').click();
  const [note, dates] = [sheet(app).getByRole('textbox', { name: 'Note' }), app.getByRole('dialog', { name: 'Date' })];
  const deadline = dates.getByLabel('Deadline', { exact: true });
  // It has a button of its own, and is not in the way of the words.
  const button = sheet(app).getByRole('button', { name: /^Deadline / });
  await expect(button).toHaveCount(0);
  await sheet(app).getByRole('button', { name: 'Today' }).click();
  await deadline.fill(day(1));
  await dates.getByRole('button', { name: 'Save' }).click();
  await expect(button).toHaveText('Deadline tomorrow');
  await button.click();
  await expect(deadline).toBeFocused();
  await deadline.fill(day(2));
  await dates.getByRole('button', { name: 'Save' }).click();
  await expect(button).not.toHaveText('Deadline tomorrow');
  await expect(note).toHaveValue('Ask Ana');
  await note.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
  await note.pressSequentially('Do ');
  await expect(note).toHaveValue('Do Ask Ana');
  await synced(app);

  // While the box is open here, another device chooses a later one. That stays, as with any two dates, and there is nothing to undo.
  await sheet(app).getByRole('button', { name: 'Today' }).click();
  await deadline.fill(day(1));
  const before = (await button.textContent())!;
  const other = await device();
  await bullet(other, 'Pay the taxes').locator('.note .date').click();
  await other.getByLabel('Deadline', { exact: true }).fill(day(3));
  await other.keyboard.press('Enter');
  await synced(other);
  await expect(button).not.toHaveText(before);
  await dates.getByRole('button', { name: 'Save' }).click();
  await expect(dates).toHaveCount(0);
  await expect(app.locator('.toast')).toHaveCount(0);
  // Writing goes on where it was when the other device changes it once more.
  await note.focus();
  await note.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(10, 10));
  const third = (await button.textContent())!;
  await bullet(other, 'Pay the taxes').locator('.note .date').click();
  await other.getByLabel('Deadline', { exact: true }).fill(day(4));
  await other.keyboard.press('Enter');
  await expect(button).not.toHaveText(third);
  await app.keyboard.type(' now');
  await expect(note).toHaveValue('Do Ask Ana now');
  await app.keyboard.press('Escape');
  await app.evaluate(() => { location.hash = '#/'; });
  await expect.poll(async () => (await outlineOf(app))[1]).toBe(`Pay the taxes @${day()} | Do Ask Ana now\nDeadline @${day(4)}`);
  await caretIn(app, 'Pay the taxes');
  expect(await heard()).toMatch(/^To-do, Today, Deadline /);
});

test('what another device writes in a note stays apart from what is being written there', async ({ app, device }) => {
  await write(app, 'First');
  await paste(app, `\n- [ ] Pay the taxes @${day()}\n- [ ] Call the bank\n  > Ask Ana @${day()}`);
  await synced(app);
  const other = await device();
  const button = sheet(app).getByRole('button', { name: /^Deadline / });
  const open = async (page: Page, name: string) => {
    await page.keyboard.press('Escape');
    await page.evaluate(() => { location.hash = '#/today'; });
    await page.locator('.entry .what', { hasText: name }).click();
    return sheet(page).getByRole('textbox', { name: 'Note' });
  };
  const setDeadline = async (name: string, on: string) => {
    await open(other, name);
    await sheet(other).getByRole('button', { name: 'Today', exact: true }).click();
    await other.getByLabel('Deadline', { exact: true }).fill(on);
    await other.getByRole('dialog', { name: 'Date' }).getByRole('button', { name: 'Save' }).click();
    await synced(other);
  };
  // In an empty note, just before the first letter.
  let note = await open(app, 'Pay the taxes');
  await note.focus();
  await setDeadline('Pay the taxes', day(1));
  await expect(button).toHaveText('Deadline tomorrow');
  await app.keyboard.type('Call');
  await expect(note).toHaveValue('Call');
  // One that is typed takes its place, and goes when it is taken out there.
  await app.keyboard.type('\nDeadline @2035-12-30');
  await expect(button).toHaveText(/2035/);
  await note.fill('Call');
  await expect(button).toHaveCount(0);
  // On a new line, which is not kept yet next to a date. The deadline is on the same day.
  note = await open(app, 'Call the bank');
  await expect(note).toHaveValue('Ask Ana');
  await note.focus();
  await note.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(7, 7));
  await app.keyboard.press('Enter');
  await setDeadline('Call the bank', day());
  await expect(button).toHaveText('Deadline today');
  await app.keyboard.type('or Bob');
  await expect(note).toHaveValue('Ask Ana\nor Bob');
  await synced(app);
  // What comes in before selected words is not selected with them, also when it begins like them.
  await note.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 3));
  const there = await open(other, 'Call the bank');
  await there.focus();
  await there.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
  await other.evaluate(() => document.execCommand('insertText', false, 'Ask Bob\n'));
  await expect(note).toHaveValue('Ask Bob\nAsk Ana\nor Bob');
  await app.keyboard.type('Tell');
  await expect(note).toHaveValue('Ask Bob\nTell Ana\nor Bob');
  await synced(app);
  await app.keyboard.press('Escape');
  await app.evaluate(() => { location.hash = '#/'; });
  await expect.poll(() => outlineOf(app)).toEqual(['First', `Pay the taxes @${day()} | Call`, `Call the bank | Ask Bob\nTell Ana @${day()}\nor Bob\nDeadline @${day()}`]);
});

test('writing in the note of the sheet leaves the deadline and the other dates as they are', async ({ app }) => {
  await write(app, 'First');
  await paste(app, `\n- [ ] Pay the taxes\n  > Ask Ana @${day()}\n  > Deadline @2035-04-15\n- [ ] Call the bank @${day()}\n  > Deadline @2035-04-15\n  > Asked @2035-04-08\n- [ ] Order the cake @${day()}\n  > Ask Bob\n- [ ] Paint the door\n  > Deadline @${day(1)}\n- [ ] Buy paint\n  > Dad @${day()}`);
  const [note, button] = [sheet(app).getByRole('textbox', { name: 'Note' }), sheet(app).getByRole('button', { name: /^Deadline / })];
  const open = async (name: string) => {
    await app.keyboard.press('Escape');
    await app.evaluate(() => { location.hash = '#/today'; });
    await app.locator('.entry .what', { hasText: name }).click();
    await note.focus();
    await note.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
  };
  await open('Pay the taxes');
  await app.keyboard.type('\nDeadline moved');
  await expect(note).toHaveValue('Ask Ana\nDeadline moved');
  await open('Call the bank');
  await app.keyboard.press('Backspace');
  await app.keyboard.type('9');
  await expect(note).toHaveValue('Asked @2035-04-09');
  // One that is typed gives way to one that is chosen after that.
  await open('Order the cake');
  await app.keyboard.type('\nDeadline @2035-04-15');
  await expect(note).toHaveValue('Ask Bob\nDeadline @2035-04-15');
  await button.click();
  await app.getByLabel('Deadline', { exact: true }).fill('2035-04-20');
  await app.getByRole('dialog', { name: 'Date' }).getByRole('button', { name: 'Save' }).click();
  await expect(note).toHaveValue('Ask Bob');
  await note.focus();
  await note.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(7, 7));
  await app.keyboard.type(' now');
  // So does a day to work on it.
  await open('Paint the door');
  await sheet(app).getByRole('textbox', { name: 'To-do' }).fill(`Paint the door @${day()}`);
  await sheet(app).getByRole('button', { name: 'Today' }).click();
  await app.locator('.soon').getByRole('button', { name: 'Tomorrow' }).click();
  await expect(sheet(app).getByRole('textbox', { name: 'To-do' })).toHaveValue('Paint the door');
  await sheet(app).getByRole('textbox', { name: 'To-do' }).press('End');
  await app.keyboard.type('s');
  // A deadline that is typed below the day to work on it, on the same day.
  await open('Buy paint');
  await app.keyboard.type(`\nDeadline @${day()}`);
  await note.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(3, 3));
  await app.keyboard.type(' red');
  await expect(note).toHaveValue(`Dad red\nDeadline @${day()}`);
  await app.keyboard.press('Escape');
  await app.evaluate(() => { location.hash = '#/'; });
  await expect.poll(() => outlineOf(app)).toEqual(['First', `Pay the taxes | Ask Ana @${day()}\nDeadline moved\nDeadline @2035-04-15`,
    `Call the bank @${day()} | Deadline @2035-04-15\nAsked @2035-04-09`, `Order the cake @${day()} | Ask Bob now\nDeadline @2035-04-20`,
    `Paint the doors @${day(1)} | Deadline @${day(1)}`, `Buy paint | Dad red @${day()}\nDeadline @${day()}`]);
});

test('the old Upcoming link lists all open to-dos by day with their source lists', async ({ app, server }) => {
  const o = new Outline();
  const notes = addTo(o, NOTES, fromText(`- House\n  - [ ] Buy wood @${day(-2)}\n  - [ ] Paint @${day(2)}\n  - [x] Finished\n  - [ ] Choose a rug`));
  o.run(notes.drafts);
  const inbox = addTo(o, INBOX, fromText(`[ ] Read @${day()}`));
  o.run(inbox.drafts);
  o.run(mirror(o, inbox.ids[0]!, NOTES, null).drafts);
  await exchange(o, app, server);
  await app.reload();
  await app.evaluate(() => { location.hash = '#/upcoming'; });
  await expect(app.locator('.page h1')).toHaveText('To-dos');
  await expect(app.locator('.page h2')).toHaveText(['Overdue', 'Today', 'Later', 'Without a date (1)']);
  await expect.poll(() => entries(app)).toEqual(['Buy wood', 'Read', 'Paint', 'Choose a rug']);
  await expect(app.locator('.entry .what small')).toHaveText([/House$/, 'Inbox', /House$/, /House$/]);
  await app.getByRole('checkbox', { name: 'Complete Read' }).click();
  await expect.poll(() => entries(app)).toEqual(['Buy wood', 'Paint', 'Choose a rug']);
  await expect(app.locator('.page h2')).toHaveText(['Overdue', 'Later', 'Without a date (1)']);
  await app.locator('.toast button').click();
  await expect.poll(() => entries(app)).toEqual(['Buy wood', 'Read', 'Paint', 'Choose a rug']);
});

test('undated steps are visible even when their parent has a date', async ({ app }) => {
  await write(app, 'First');
  await paste(app, `\n- [ ] Plan the week @${day(3)} every week\n  - [ ] Empty the inbox\n- Meeting @${day(-3)}\n  - [ ] Send the notes\n- [ ] Paint the door`);
  await openSide(app);
  await side(app, 'To-dos').click();
  await expect(app.getByText('Without a date (3)')).toBeVisible();
  await expect.poll(() => entries(app)).toEqual(['Plan the week', 'Empty the inbox', 'Send the notes', 'Paint the door']);
});

test('a to-do is changed without leaving Today', async ({ app }) => {
  await write(app, `
    House
      Buy milk
  `);
  await app.keyboard.press('ControlOrMeta+ArrowDown');
  await bullet(app, 'Buy milk').click();
  await app.keyboard.press('End');
  await app.keyboard.type(` @${day(0)} 17:00`);
  await app.keyboard.press('Escape');
  await side(app, 'Today').click();
  await app.locator('.entry .what').click();
  const text = sheet(app).getByRole('textbox', { name: 'To-do' });
  await expect(text).toBeFocused();
  await expect(text).toHaveValue('Buy milk');
  await text.fill('Buy bread');
  await expect(app.getByRole('button', { name: 'Buy bread House', exact: true })).toBeVisible();
  await sheet(app).getByRole('textbox', { name: 'Note' }).fill('two\nof them');
  await expect(app.locator('.entry .what span')).toHaveText('Buy bread');
  // That there is a note is seen, and heard.
  await expect(app.getByRole('button', { name: 'Buy bread Has a note House', exact: true }).locator('svg')).toBeVisible();
  // The date lies over it, and gives it back.
  await sheet(app).getByRole('button', { name: 'Today 5:00 PM' }).click();
  await app.getByRole('button', { name: /^Tomorrow/ }).click();
  await expect(sheet(app).getByRole('button', { name: 'Tomorrow 5:00 PM' })).toBeVisible();
  await expect(app.locator('.entry')).toHaveCount(0);
  await app.keyboard.press('Escape');
  await expect(sheet(app)).toHaveCount(0);
  await side(app, 'Notes').click();
  await expect.poll(() => outlineOf(app)).toEqual(['House', `  Buy bread @${day(1)} 17:00  | two\nof them`]);

  await side(app, 'To-dos').click();
  await app.locator('.entry .what').click();
  await sheet(app).getByRole('button', { name: 'Delete' }).click();
  await expect(app.locator('.entry')).toHaveCount(0);
  await expect(app.getByText('No open to-dos')).toBeVisible();
  await app.locator('.toast button').click();
  await expect(app.getByRole('button', { name: 'Buy bread Has a note House', exact: true })).toBeVisible();
  await app.locator('.entry .what').click();
  await sheet(app).getByRole('checkbox', { name: 'Complete' }).click();
  await expect(sheet(app)).toHaveCount(0);
  await expect(app.locator('.entry')).toHaveCount(0);

  // Opened again, it stays there to be changed.
  await side(app, 'Today').click();
  await app.getByText('Done today (1)').click();
  await app.locator('.entry .what').click();
  await sheet(app).getByRole('checkbox', { name: 'Reopen' }).click();
  await expect(sheet(app).getByRole('checkbox', { name: 'Complete' })).toBeVisible();
  await expect(app.getByText('Done today')).toHaveCount(0);
});

test('a to-do that is deleted on another device takes its box along, and Undo is for the page again', async ({ app, device }) => {
  await write(app, `
    Call Ana @${day(0)}
    Pay the rent @${day(0)}`);
  const other = await device();
  await app.evaluate(() => { location.hash = '#/upcoming'; });
  await app.evaluate(() => { location.hash = '#/today'; });
  await app.locator('.entry .what', { hasText: 'Call Ana' }).click();
  await expect(sheet(app)).toBeVisible();
  await menu(other, 'Call Ana', 'Delete');
  await expect(sheet(app)).toHaveCount(0);
  const left = app.locator('.entry .what span');
  await expect(left).toHaveText(['Pay the rent']);
  await app.locator('.entry .check').click();
  await expect(left).toHaveCount(0);
  await app.keyboard.press('ControlOrMeta+z');
  await expect(left).toHaveText(['Pay the rent']);
});

test('an idea opens as its own page, and leads back to all of them', async ({ app }) => {
  await app.keyboard.press('ControlOrMeta+j');
  await app.getByRole('radio', { name: 'Idea' }).click();
  await app.keyboard.type('Learn to sail');
  await app.keyboard.press('Enter');
  await synced(app);
  await app.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await app.context().setOffline(true);
  await side(app, 'Ideas').click();
  await app.locator('.entry .what').click();
  await expect(app.locator('.title .text')).toHaveText('Learn to sail');
  await app.locator('.trail').getByRole('link', { name: 'Ideas' }).click();
  await expect(app).toHaveURL(/#\/ideas$/);
  await expect(app.locator('.entry')).toHaveCount(1);
  await app.context().setOffline(false);
});

test('repeating: typed, chosen, completed and undone', async ({ app }) => {
  await write(app, 'Water plants');
  await app.keyboard.press('End');
  await app.keyboard.type(' @every 3 days');
  await expect(app.locator('.suggest button').first()).toContainText('Today, every 3 days');
  await app.keyboard.press('Enter');
  await expect.poll(async () => (await outlineOf(app))[0]?.trim()).toBe(`Water plants @${day(0)} every 3 days`);
  await app.keyboard.press('ControlOrMeta+Enter');
  await expect(app.locator('.toast')).toContainText('Done. Next:');
  await expect.poll(async () => (await outlineOf(app))[0]?.trim()).toBe(`Water plants @${day(3)} every 3 days`);
  await app.locator('.toast button').click();
  await expect.poll(async () => (await outlineOf(app))[0]?.trim()).toBe(`Water plants @${day(0)} every 3 days`);
  await app.locator('.title, .topbar').first().click();
  await app.evaluate(() => (document.activeElement as HTMLElement).blur());
  await app.locator('.date').click();
  await expect(app.getByLabel('Repeat')).toHaveValue('every 3 days');
  await app.getByLabel('Repeat').selectOption('every week');
  await app.locator('.dates .primary').click();
  await expect.poll(async () => (await outlineOf(app))[0]?.trim()).toBe(`Water plants @${day(0)} every week`);
});

test('an agent with a key: its work shows up at once, signed, and can be undone', async ({ app, server }) => {
  await write(app, 'Mine');
  await synced(app);
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Agents');
  await app.getByRole('button', { name: 'New key' }).click();
  await expect(app.locator('form.banner')).toContainText('Give every agent or chat a key of its own');
  await app.getByLabel('Name').fill('Robo');
  await expect(app.getByRole('radio', { name: 'Read and add' })).toBeChecked();
  await expect(app.getByRole('radio', { name: 'Read and add' })).toHaveAccessibleDescription(/add bullets/);
  await expect(app.getByRole('radio', { name: 'Only read' })).toHaveAccessibleDescription(/open their files/);
  await expect(app.getByRole('radio', { name: 'Read and change' })).toHaveAccessibleDescription(/delete existing bullets/);
  await app.getByRole('button', { name: 'Create key' }).click();
  await expect(app.locator('.copy', { hasText: 'Claude Code' })).toContainText('--scope user');
  await expect(app.locator('.copy code').first()).toHaveText(`${server.url}/mcp`);
  const key = (await app.locator('.copy code').nth(1).textContent())!;
  expect(key).toMatch(/^swan_/);
  await app.getByRole('button', { name: 'Done' }).click();
  await expect(app.locator('.page')).not.toContainText(key);
  await expect(app.getByLabel('What Robo may do')).toHaveAccessibleDescription(/Journal hidden/);
  await expect(app.getByLabel('May see the journal and moments')).toHaveAccessibleDescription(/daily plans/);
  // This one can't move anything.
  await expect(app.locator('.page')).not.toContainText('Sort my inbox');
  await app.goto(`${server.url}/#/`);
  const answer = await fetch(`${server.url}/api/v1/add`, {
    method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'A boat', kind: 'idea', to: 'top' }),
  });
  expect(answer.status).toBe(200);
  await expectOutline(app, `
    Mine
    A boat`);
  await expect(bullet(app, 'A boat').locator('.idea')).toBeVisible();
  await bullet(app, 'A boat').locator('> .line').hover();
  await bullet(app, 'A boat').locator('> .line .more').click();
  await expect(app.locator('.menu p')).toContainText('Added by Robo.');
  await app.keyboard.press('Escape');
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Agents');
  await expect(app.locator('.entry', { hasText: 'Added “A boat”' })).toContainText('Robo');
  await app.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(app.locator('.undone')).toHaveText('Undone');
  await app.goto(`${server.url}/#/`);
  await expectOutline(app, 'Mine');
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Agents');
  const remove = app.locator('.entry', { hasText: 'Robo' }).first().getByRole('button', { name: 'Remove' });
  // The list must arrive before the connection drops.
  await expect(remove).toBeVisible();
  await app.context().setOffline(true);
  await remove.click();
  await expect(app.locator('.toast')).toContainText('Can’t reach the server');
  await expect(remove).toBeVisible();
  await app.context().setOffline(false);
  await remove.click();
  await expect(app.locator('.toast')).toContainText('no access any more');
});

test('all that an agent did in one go can be undone with one tap', async ({ app, server }) => {
  await write(app, Array.from({ length: 12 }, (_, i) => `line ${i}`).join('\n'));
  await synced(app);
  const headers = { 'x-swanflowy': '1' };
  const { token } = await (await app.request.post(`${server.url}/api/agents`, { data: { name: 'Wild', access: 'write' }, headers })).json();
  const ids = await app.evaluate(() => [...document.querySelectorAll('.rows > .row')].map((r) => r.getAttribute('data-key')));
  const wild = async (tool: string, args: unknown) => {
    const answer = await fetch(`${server.url}/api/v1/${tool}`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(args),
    });
    expect(answer.status, await answer.text()).toBe(200);
  };
  for (const id of ids) await wild('update', { id, text: 'gone' });
  await expect.poll(async () => new Set(await outlineOf(app))).toEqual(new Set(['gone']));
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Agents');
  await expect(app.locator('.page')).toContainText('Say “Sort my inbox, and ask me first”');
  const run = app.getByRole('button', { name: '12 changes' });
  await run.click();
  await expect(app.locator('.run .entry')).toHaveCount(12);
  await app.locator('.run').getByRole('button', { name: 'Undo', exact: true }).first().click();
  await app.getByRole('button', { name: 'Undo the other 11' }).click();
  await expect(app.locator('.toast')).toContainText('Took back 11 changes by Wild');
  await expect(app.locator('.run .undone')).toHaveCount(12);
  await app.goto(`${server.url}/#/`);
  await expect.poll(() => outlineOf(app)).toEqual(ids.map((_, i) => `line ${i}`));
  // What I went on with stays.
  for (const text of ['Tent', 'Stove']) await wild('add', { text, to: 'top' });
  await caretIn(app, 'Tent');
  await app.keyboard.type(' for two');
  await synced(app);
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Agents');
  await app.getByRole('button', { name: 'Undo the other 2' }).click();
  await expect(app.locator('.toast')).toHaveText('Took back 1 change by Wild. One stays, because it was changed since');
  await expect(app.locator('.page')).toContainText('One stays, because it was changed since');
  await app.goto(`${server.url}/#/`);
  await expect.poll(async () => (await outlineOf(app)).at(-1)).toBe('Tent for two');
  expect(await outlineOf(app)).toHaveLength(13);
});

test('a program connects through the browser', async ({ app, server }) => {
  await synced(app);
  const program = createServer((req, res) => { got(new URL(req.url!, 'http://x')); res.setHeader('content-type', 'text/html').end('You can close this'); });
  let got: (u: URL) => void = () => {};
  const answered = new Promise<URL>((r) => { got = (u) => u.pathname === '/callback' && r(u); });
  await new Promise<void>((r) => program.listen(0, r));
  const redirect = `http://localhost:${(program.address() as AddressInfo).port}/callback`;
  const client = await (await fetch(`${server.url}/oauth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirect] }),
  })).json() as { client_id: string };
  const ask = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: redirect, state: 's', code_challenge: 'x'.repeat(43), code_challenge_method: 'S256' });
  // The service worker of the app must not answer this with the app itself.
  await app.waitForFunction(() => navigator.serviceWorker.ready.then(() => true));
  await app.goto(`${server.url}/oauth/authorize?${ask}`);
  await expect(app.getByRole('heading')).toHaveText('Connect to your outline?');
  await app.getByLabel('Your Swanflowy password').fill('wrong');
  await app.getByRole('radio', { name: 'Only read' }).check();
  await app.getByRole('button', { name: 'Connect' }).click();
  await expect(app.getByRole('alert')).toHaveText('Wrong password');
  await expect(app.getByRole('radio', { name: 'Only read' })).toBeChecked();
  await app.getByLabel('Your Swanflowy password').fill(PASSWORD);
  await app.getByRole('button', { name: 'Connect' }).click();
  await expect(app.locator('body')).toHaveText('You can close this');
  expect((await answered).searchParams.get('code')).toBeTruthy();
  program.close();
});

test('a phone starts on Today, and says what to tap', async ({ device, server }) => {
  const phone = await device(devices['Pixel 7']);
  await expect(phone.locator('.hints')).toContainText('makes it a to-do');
  await expect(phone.locator('.hints kbd')).toHaveCount(0);
  await phone.goto('about:blank');
  await phone.goto(server.url);
  await expect(phone.locator('.page h1')).toHaveText('Today');
  await phone.getByRole('button', { name: 'Add to-do' }).tap();
  await phone.keyboard.type('Call Ana');
  await phone.keyboard.press('Enter');
  // The box stays for the next one.
  await expect(box(phone).getByRole('status')).toHaveText('Added to Inbox, for today');
  await expect(field(phone)).toHaveValue('');
  await expect(field(phone)).toBeFocused();
  await phone.goBack();
  await expect(box(phone)).toHaveCount(0);
  await expect.poll(() => entries(phone)).toEqual(['Call Ana']);
  // A finger can miss the box a little.
  const check = (await phone.locator('.entry .check').boundingBox())!;
  expect(check.width).toBeGreaterThanOrEqual(24);
  await phone.touchscreen.tap(check.x + check.width / 2, check.y - 9);
  await expect(phone.getByText('Done today (1)')).toBeVisible();
  // Notes is one tap further, and stays when the page is loaded again.
  await openSide(phone);
  await side(phone, 'Notes').tap();
  await phone.reload();
  await expect(phone.getByRole('button', { name: 'Start writing' })).toBeVisible();
  // Written down from somewhere else, there is Today behind the box.
  await phone.goto('about:blank');
  await phone.goto(`${server.url}/#/add?as=note&text=hello`);
  await expect(field(phone)).toHaveValue('hello');
  await expect(phone.locator('.page h1')).toHaveText('Today');
});

test('on a phone', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await phone.getByRole('button', { name: 'Quick add' }).tap();
  await phone.keyboard.type('buy milk today');
  await box(phone).getByRole('button', { name: 'Add', exact: true }).tap();
  await phone.goBack();
  await openSide(phone);
  await side(phone, 'Today').tap();
  await expect.poll(() => entries(phone)).toEqual(['buy milk']);
  await phone.getByRole('button', { name: 'Actions for buy milk' }).tap();
  // All of the menu fits, down to the last line.
  await expect(inMenu(phone, 'Delete')).toBeInViewport({ ratio: 1 });
  await inMenu(phone, 'Priority 2').tap();
  await expect(phone.locator('.entry')).toHaveClass(/p2/);
});

test('on a phone, one thing comes after another, whatever kind it is', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await phone.getByRole('button', { name: 'Quick add' }).last().tap();
  for (const [kind, text, list] of [['To-do', 'Buy milk', 'Inbox'], ['Note', 'Paint: green', 'Inbox'], ['Idea', 'A sauna', 'Ideas']] as const) {
    await box(phone).getByRole('radio', { name: kind }).tap();
    await field(phone).fill(text);
    await box(phone).getByRole('button', { name: 'Add', exact: true }).tap();
    await expect(box(phone).locator('.added')).toHaveText(`Added to ${list}`);
    await expect(field(phone)).toHaveValue('');
  }
  await phone.goBack();
  await expect(box(phone)).toHaveCount(0);
});

test('from Today to where a to-do is: the caret is in front of the date, and the buttons are there', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await phone.getByRole('button', { name: 'Quick add' }).last().tap();
  await phone.keyboard.type('buy milk today');
  await phone.keyboard.press('Enter');
  await phone.goBack();
  await openSide(phone);
  await side(phone, 'Today').tap();
  await phone.locator('.entry .what').tap();
  await sheet(phone).getByRole('button', { name: 'Show in Inbox' }).tap();
  await expect.poll(() => focusedText(phone)).toBe(`buy milk| @${day(0)}`);
  await expect(phone.getByRole('toolbar').getByRole('button', { name: 'Date' })).toBeVisible();
  await phone.keyboard.type(' and bread');
  await expectOutline(phone, `buy milk and bread @${day(0)}`);
});

test('swiping on Today: to the right it is done, to the left it is for tomorrow', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await openSide(phone);
  await side(phone, 'Today').tap();
  await phone.getByRole('button', { name: 'Add to-do' }).tap();
  for (const text of ['Buy milk today 5pm', 'Call Ana']) {
    await phone.keyboard.type(text);
    await phone.keyboard.press('Enter');
  }
  await phone.goBack();
  await expect.poll(() => entries(phone)).toEqual(['Buy milk', 'Call Ana']);
  const finger = await phone.context().newCDPSession(phone);
  const swipe = async (text: string, by: number) => {
    const at = (await phone.locator('.entry', { hasText: text }).boundingBox())!;
    const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', dx?: number) =>
      finger.send('Input.dispatchTouchEvent', { type, touchPoints: dx === undefined ? [] : [{ x: x + dx, y }] });
    await touch('touchStart', 0);
    for (let i = 1; i <= 5; i++) await touch('touchMove', (by * i) / 5);
    await touch('touchEnd');
  };
  // Not far enough is nothing, not even a tap.
  await swipe('Buy milk', 50);
  await expect(phone.locator('.entry[data-swipe]')).toHaveCount(0);
  await expect(sheet(phone)).toHaveCount(0);
  await swipe('Buy milk', -150);
  await expect(phone.locator('.toast')).toContainText('Moved to tomorrow');
  await expect.poll(() => entries(phone)).toEqual(['Call Ana']);
  await phone.locator('.toast button').tap();
  await expect.poll(() => entries(phone)).toEqual(['Buy milk', 'Call Ana']);
  await swipe('Call Ana', 150);
  await expect.poll(() => entries(phone)).toEqual(['Buy milk']);
  await expect(phone.getByText('Done today (1)')).toBeVisible();
});
