import { devices, type Locator, type Page } from '@playwright/test';
import { formatDate } from '@swanflowy/core';
import { bullet, caretIn, expect, expectOutline, focusedText, menu, outlineOf, test, write } from './fixtures.ts';

const PHONE = devices['Pixel 7'];
const TODAY = formatDate(new Date());
const go = (page: Page, where: string) => page.evaluate((to) => { location.hash = to; }, where);
const press = async (it: Locator, key = 'Enter') => {
  await it.focus();
  await it.page().keyboard.press(key);
};

test('the list of keys fits on a narrow screen, also of one that is enlarged', async ({ device }) => {
  const page = await device({ viewport: { width: 320, height: 640 } });
  await page.keyboard.press('ControlOrMeta+/');
  const help = page.getByRole('dialog', { name: 'Keyboard and search help' });
  await expect(help).toBeVisible();
  await expect(help.getByText('[[recipe', { exact: true })).toBeVisible();
  await expect(help.getByText('Settings → Other services')).toBeVisible();
  expect(await help.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});

for (const [size, options] of Object.entries({ phone: PHONE, wide: {} })) {
  test(`the bullet with the caret is never behind a bar: ${size}`, async ({ device }) => {
    const page = await device(options);
    await write(page, `\n${Array.from({ length: 80 }, (_, i) => `    Line ${i + 1}.`).join('\n')}\n  `);
    // Check the line with the caret directly. Searching through 80 rows after every key can time out.
    const free = (n: number) => expect.poll(() => page.evaluate((line) => {
      const el = document.activeElement;
      if (!el?.matches('.outline .row > .line .text') || !el.textContent?.includes(line)) return false;
      const { left, top, bottom } = el.getBoundingClientRect();
      return [top + 1, bottom - 1].every((y) => el.contains(document.elementFromPoint(left + 5, y)));
    }, `Line ${n}.`), `line ${n}`).toBe(true);
    await caretIn(page, 'Line 60.');
    for (let n = 59; n >= 33; n--) {
      await page.keyboard.press('ArrowUp');
      await free(n);
    }
    for (let n = 34; n <= 60; n++) {
      await page.keyboard.press('ArrowDown');
      await free(n);
    }
    // Scrolled away, writing brings it back.
    await caretIn(page, 'Line 60.');
    for (const to of ['top', 'bottom']) {
      await page.evaluate((to) => {
        const { top, bottom } = document.activeElement!.getBoundingClientRect();
        scrollBy(0, to === 'top' ? top - 10 : bottom - innerHeight + 10);
      }, to);
      await page.keyboard.type('x');
      await expect(bullet(page, 'Line 60.')).toContainText('x');
      await free(60);
    }
    // What is in the bar is there already, and the page stays where it is.
    const at = await page.evaluate(() => scrollY);
    await page.getByRole('button', { name: 'Menu', exact: true }).focus();
    await page.getByRole('searchbox').focus();
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => scrollY)).toBe(at);
  });
}

test('the menu on a phone is a box like the others: the focus goes in, stays in and comes back', async ({ device }) => {
  const phone = await device(PHONE);
  const [button, box] = [phone.getByRole('button', { name: 'Menu', exact: true }), phone.getByRole('dialog', { name: 'Menu' })];
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.tap();
  await expect(box).toHaveAttribute('aria-modal', 'true');
  await expect(box).toBeFocused();
  await phone.keyboard.press('Shift+Tab');
  await expect(box.getByRole('button', { name: 'Reorder menu' })).toBeFocused();
  await phone.keyboard.press('Tab');
  await expect(box.getByRole('link', { name: 'Today' })).toBeFocused();
  await phone.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(button).toBeFocused();
  await button.tap();
  await box.getByRole('link', { name: 'Today' }).tap();
  await expect(phone.getByRole('heading', { name: 'Today', level: 1 })).toBeFocused();
});

test('a delayed page still takes the focus after leaving the phone menu', async ({ device }) => {
  const phone = await device(PHONE);
  // Make the browser ask for the page instead of using its offline copy.
  await phone.addInitScript(() => Reflect.deleteProperty(Navigator.prototype, 'serviceWorker'));
  await phone.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.unregister());
  await phone.reload();
  let release!: () => void;
  const delay = new Promise<void>((resolve) => { release = resolve; });
  await phone.route('**/assets/pages-*.js', async (route) => { await delay; await route.continue(); });
  await press(phone.getByRole('button', { name: 'Menu', exact: true }));
  await press(phone.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name: 'Today' }));
  await expect(phone.getByRole('main')).toContainText('One moment…');
  // Allow the closed menu time to return the focus before the heading arrives.
  await phone.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  release();
  await expect(phone.getByRole('heading', { name: 'Today', level: 1 })).toBeFocused();
});

test('Escape works as soon as the date dialog appears', async ({ app }) => {
  await write(app, 'Trip @2030-05-20');
  await app.evaluate(() => {
    // Observe the first render, before a visibility assertion can wait through another frame.
    const observer = new MutationObserver(() => {
      const dialog = document.querySelector('[role=dialog][aria-label=Date]');
      if (!dialog) return;
      observer.disconnect();
      document.body.dataset.dateReady = String(dialog.contains(document.activeElement));
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await app.locator('.row .date').click();
  await expect(app.locator('body')).toHaveAttribute('data-date-ready', 'true');
  await expect(app.getByRole('dialog', { name: 'Date' })).toHaveCount(0);
});

test('who presses twice at once means one thing', async ({ app, device }) => {
  // What the first press opened stays, and the second changes nothing in it: here it would be on a button of the box.
  await write(app, Array.from({ length: 12 }, (_, i) => `    Line ${i + 1} and some more words @2030-05-20`).join('\n'));
  const box = app.getByRole('dialog', { name: 'Date' });
  const before = await outlineOf(app);
  for (let i = 0; i < 12; i++) {
    await app.locator('.row .date').nth(i).dblclick();
    await expect(box).toBeVisible();
    await app.keyboard.press('Escape');
    await expect(box).toHaveCount(0);
  }
  expect(await outlineOf(app)).toEqual(before);
  // In the box itself two presses are two.
  await app.locator('.row .date').first().click();
  await box.getByRole('button', { name: 'Next month' }).dblclick();
  await expect(box).toContainText('July 2030');
  await app.keyboard.press('Escape');

  const phone = await device(PHONE);
  const menu = (await phone.getByRole('button', { name: 'Menu', exact: true }).boundingBox())!;
  await go(phone, '#/today');
  for (let i = 0; i < 2; i++) await phone.touchscreen.tap(menu.x + menu.width / 2, menu.y + menu.height / 2);
  await expect(phone.getByRole('dialog', { name: 'Menu' })).toBeVisible();
  await expect(phone).toHaveURL(/#\/today$/);
});

test('when nothing has that name, the arrows and Enter do nothing', async ({ app }) => {
  await app.keyboard.press('ControlOrMeta+k');
  await app.keyboard.type('nowhere');
  await expect(app.locator('.results')).toContainText('No bullet has that name');
  for (const key of ['ArrowDown', 'Enter', 'ArrowUp', 'Enter']) await app.keyboard.press(key);
  await expect(app.getByRole('dialog', { name: 'Go to…' })).toBeVisible();
});

test('when a to-do, a button or a page is gone, the focus goes on to what comes next', async ({ app }) => {
  await write(app, `
    Pay the insurance @${TODAY}
    Water the plants @${TODAY}
    Call Ana @${TODAY}
    Return the books @${TODAY}
    Book a table @${TODAY}
  `);
  await go(app, '#/today');
  const check = (name: string) => app.getByRole('checkbox', { name: `Complete ${name}` });
  const row = (name: string) => app.locator('.entry').filter({ hasText: name });
  await press(check('Pay the insurance'));
  await expect(check('Water the plants')).toBeFocused();
  // Put off: the date of the next one.
  await press(row('Water the plants').locator('.when'));
  await app.getByRole('dialog', { name: 'Date' }).getByRole('button', { name: /^Tomorrow/ }).click();
  await expect(row('Water the plants')).toHaveCount(0);
  await expect(row('Call Ana').locator('.when')).toBeFocused();
  // Completed in its sheet.
  await press(row('Call Ana').locator('.what'));
  await press(app.getByRole('dialog', { name: 'To-do' }).getByRole('checkbox', { name: /^Complete/ }));
  await expect(row('Return the books').locator('.what')).toBeFocused();
  // The last one: what stands before the end.
  await press(check('Book a table'));
  await expect(row('Book a table')).toHaveCount(0);
  await expect(app.locator('main :focus')).toHaveCount(1);
  // A click elsewhere takes it away for good.
  await app.locator('main').click({ position: { x: 5, y: 400 } });
  await expect(app.locator('main :focus')).toHaveCount(0);

  await go(app, '#/trash');
  await expect(app.getByRole('heading', { name: 'Trash', level: 1 })).toBeFocused();
});

test('a check-in and a day of the calendar keep the focus', async ({ app }) => {
  await go(app, '#/journal');
  await press(app.getByRole('button', { name: 'Sleep', exact: true }));
  await press(app.locator('.pill').filter({ hasText: 'Sleep' }));
  await app.keyboard.type('7:30');
  await app.keyboard.press('Enter');
  await expect(app.getByRole('button', { name: '7.5 h sleep', exact: true })).toBeFocused();
  await press(app.locator(`.days [data-day="${TODAY}"]`));
  await expect(app.getByRole('heading', { level: 1 }).and(app.locator(':focus'))).toHaveCount(1);
  await expect(app.locator('main')).toContainText('7.5 h sleep');
});

test('a higher priority is drawn heavier, and in the colors of a contrast theme what is chosen still stands out', async ({ app }) => {
  await write(app, `
    House
    Books
    Garden
  `);
  const heavy = [];
  for (const [i, name] of ['House', 'Books', 'Garden'].entries()) {
    await menu(app, name, 'To-do');
    await menu(app, name, `Priority ${i + 1}`);
    heavy.push(await bullet(app, name).locator('.check').evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth)));
  }
  expect(heavy).toEqual([3, 2, 1]);
  await app.emulateMedia({ forcedColors: 'active' });
  const color = (it: Locator) => it.evaluate((el) => getComputedStyle(el).backgroundColor);
  await caretIn(app, 'House');
  await app.keyboard.press('Escape');
  await expect(app.locator('.selected')).toHaveCount(1);
  const chosen = await color(bullet(app, 'House').locator('> .line'));
  expect(chosen).not.toBe(await color(bullet(app, 'Books').locator('> .line')));
  await caretIn(app, 'Garden');
  await app.keyboard.type(' /');
  await expect(app.getByRole('option', { selected: true })).toHaveCount(0);
  await app.keyboard.press('ArrowDown');
  await expect.poll(() => color(app.getByRole('option', { selected: true }))).toBe(chosen);
  await go(app, '#/journal');
  await app.getByRole('button', { name: 'Mood', exact: true }).click();
  const day = app.locator(`.days [data-day="${TODAY}"]`);
  const before = await color(day);
  await app.getByRole('button', { name: 'Mood: good' }).click();
  await expect(app.getByRole('button', { name: 'Mood: good' })).toHaveCSS('background-color', chosen);
  await expect.poll(() => color(day)).not.toBe(before);
});

test('the grid of a month is one stop for Tab, and says its days in full', async ({ app }) => {
  await write(app, 'Call Ana @2035-01-30');
  await bullet(app, 'Call Ana').locator('.date').click();
  const box = app.getByRole('dialog', { name: 'Date' });
  const day = (name: string) => box.getByRole('button', { name, exact: true });
  await box.getByRole('button', { name: 'Next month' }).focus();
  await box.getByRole('button', { name: 'Previous month' }).focus();
  await app.keyboard.press('Tab');
  await app.keyboard.press('Tab');
  await expect(day('Tuesday, January 30, 2035')).toBeFocused();
  await app.keyboard.press('Tab');
  await expect(box.getByLabel('Remind me at')).toBeFocused();
  await app.keyboard.press('Shift+Tab');
  // On into the next month, and back.
  await app.keyboard.press('ArrowDown');
  await expect(day('Tuesday, February 6, 2035')).toBeFocused();
  await expect(box.locator('strong')).toHaveText('February 2035');
  await app.keyboard.press('ArrowLeft');
  await app.keyboard.press('Enter');
  await expect(day('Monday, February 5, 2035')).toHaveAttribute('aria-pressed', 'true');
  await expect(box.getByRole('status')).toHaveText('Mon, Feb 5, 2035');
  await box.getByLabel('Type a date').fill('mar 3 2035');
  await expect(box.getByRole('status')).toHaveText('Sat, Mar 3, 2035');
  await app.keyboard.press('Enter');
  await expect(bullet(app, 'Call Ana')).toContainText('@2035-03-03');
});

test('a message stays while the mouse or the focus is on it, and each button of the trash says what it is for', async ({ app }) => {
  await write(app, `
    Milk
    Bread
  `);
  await caretIn(app, 'Milk');
  await app.clock.install();
  await app.keyboard.press('ControlOrMeta+Shift+Backspace');
  const [message, button] = [app.locator('.toast'), app.locator('.toast button')];
  await expect(message).toBeVisible();
  await message.hover();
  await app.clock.runFor(20_000);
  await expect(message).toBeVisible();
  await button.focus();
  await app.mouse.move(5, 5);
  await app.clock.runFor(20_000);
  await expect(message).toBeVisible();
  await button.blur();
  await app.clock.runFor(2000);
  await expect(message).toHaveCount(0);
  await go(app, '#/trash');
  await expect(app.getByRole('button', { name: 'Restore: Milk' })).toBeVisible();
  await press(app.getByRole('button', { name: 'Delete forever: Milk' }));
  const review = app.getByRole('dialog');
  await expect(review.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(review).toContainText('cannot be undone');
  await app.keyboard.press('Tab');
  await expect(review.getByRole('button', { name: 'Really delete: Milk' })).toBeFocused();
  await app.keyboard.press('Escape');
  await expect(app.getByRole('button', { name: 'Delete forever: Milk' })).toBeFocused();
});

test('tapping Delete forever twice on a phone only opens the review', async ({ app, device }) => {
  const phone = await device(PHONE);
  await write(app, 'Milk');
  await menu(app, 'Milk', 'Delete');
  await go(phone, '#/trash');
  const remove = phone.getByRole('button', { name: 'Delete forever: Milk' });
  await expect(remove).toBeVisible();
  const { x, y, width, height } = (await remove.boundingBox())!;
  for (let i = 0; i < 2; i++) await phone.touchscreen.tap(x + width / 2, y + height / 2);
  await expect(phone.getByRole('button', { name: 'Restore: Milk' })).toBeVisible();
  await expect(phone.getByRole('dialog').getByRole('button', { name: 'Cancel' })).toBeFocused();
  await phone.keyboard.press('Enter');
  await expect(remove).toBeVisible();
});

test('restoring the last one in the trash does not lead to the button that deletes another one', async ({ app }) => {
  await write(app, `
    Milk
    Bread
  `);
  for (const text of ['Milk', 'Bread']) {
    await caretIn(app, text);
    await app.keyboard.press('ControlOrMeta+Shift+Backspace');
  }
  await go(app, '#/trash');
  await press(app.getByRole('button', { name: /^Restore/ }).last());
  await expect(app.getByRole('button', { name: /^Restore/ })).toHaveCount(1);
  await expect(app.getByRole('button', { name: /^Restore/ })).toBeFocused();
});

test('in a search, Tab only goes under what can be seen, and Escape puts the caret back', async ({ app }) => {
  await write(app, `
    Vet
    Household
      Kettle
    Car
    Kettle for the car
  `);
  await caretIn(app, 'Car');
  const search = app.getByRole('searchbox');
  const find = async () => {
    await app.keyboard.press('ControlOrMeta+f');
    await app.keyboard.type('kettle');
    await expect(bullet(app, 'Vet')).toHaveCount(0);
  };
  await find();
  // The ring shows where the keys go, and that is one place.
  await expect(app.locator('.search')).not.toHaveCSS('box-shadow', 'none');
  await app.keyboard.press('Enter');
  await expect.poll(() => focusedText(app)).toContain('Household');
  await expect(app.locator('.search')).toHaveCSS('box-shadow', 'none');
  // The one above is not among the results.
  await app.keyboard.press('Tab');
  await expect.poll(() => focusedText(app)).toContain('Household');
  await caretIn(app, 'Kettle for the car');
  await app.keyboard.press('Tab');
  await expect.poll(() => focusedText(app)).toContain('Kettle for the car');
  await search.focus();
  await app.keyboard.press('Escape');
  await expect.poll(() => focusedText(app)).toContain('Car');
  await expectOutline(app, `
    Vet
    Household
      Kettle
      Kettle for the car
    Car
  `);
  // Also from the results, and when nothing was typed.
  await find();
  await app.keyboard.press('Enter');
  for (let i = 0; i < 3; i++) await app.keyboard.press('Escape');
  await expect.poll(() => focusedText(app)).toContain('Car');
  await app.keyboard.press('ControlOrMeta+f');
  await app.keyboard.press('Escape');
  await expect.poll(() => focusedText(app)).toContain('Car');
});

test('Escape from search restores the note caret, even in an empty note', async ({ app }) => {
  await write(app, 'Booking hostel rooms\nRail tickets');
  await caretIn(app, 'Booking hostel rooms');
  await app.keyboard.press('Shift+Enter');
  const back = async () => {
    await app.keyboard.press('ControlOrMeta+f');
    await app.keyboard.type('rail');
    await expect(bullet(app, 'Booking')).toHaveCount(0);
    await app.keyboard.press('Escape');
    await expect(app.getByRole('textbox', { name: 'Note', exact: true })).toBeFocused();
  };
  await app.keyboard.type('Pay online');
  await caretIn(app, 'Booking', 1, 'note');
  await back();
  expect(await focusedText(app)).toBe('P|ay online');
  await app.keyboard.press('ControlOrMeta+a');
  await app.keyboard.press('Backspace');
  await back();
  await app.keyboard.type('Call first');
  expect(await focusedText(app)).toBe('Call first|');
  await expectOutline(app, 'Booking hostel rooms | Call first\nRail tickets');
});

test('Escape from search returns the selection to the same mirror', async ({ app }) => {
  await write(app, 'Booking hostel rooms\nRail tickets');
  await menu(app, 'Booking', 'Mirror to');
  await app.keyboard.type('rail');
  await app.keyboard.press('Enter');
  const mirror = app.locator('.mirror .text');
  await mirror.focus();
  await app.keyboard.press('Home');
  for (let i = 0; i < 7; i++) await app.keyboard.press('Shift+ArrowRight');
  await app.getByRole('searchbox').click();
  await app.keyboard.type('rail');
  await expect(mirror).toHaveCount(0);
  await app.keyboard.press('Escape');
  await expect(mirror).toBeFocused();
  expect(await app.evaluate(() => getSelection()?.toString())).toBe('Booking');
});
