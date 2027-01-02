import { devices, type Locator, type Page } from '@playwright/test';
import { bullet, caretIn, day, expect, focusedText, inMenu, part, test, write } from './fixtures.ts';

const PHONE = { ...devices['Pixel 7'], viewport: { width: 320, height: 640 } };
const tools = (phone: Page) => phone.getByRole('toolbar', { name: 'Edit bullet' });

async function fits(box: Locator) {
  await expect(box).toBeInViewport({ ratio: 1 });
  expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await box.page().evaluate(() => document.documentElement.scrollWidth)).toBe(320);
}

async function tap(button: Locator) {
  // Check before tapping, since a tap can scroll a hidden button into view.
  await fits(button);
  expect(await button.evaluate((el) => Math.min(el.clientWidth, el.clientHeight))).toBeGreaterThanOrEqual(44);
  await button.tap();
}

// An editor can be in the viewport but under the toolbar.
const caretVisible = (phone: Page) => expect.poll(() => phone.evaluate(() => {
  const { left, top, bottom } = getSelection()!.getRangeAt(0).getBoundingClientRect();
  return [top + 1, bottom - 1].every((y) => document.activeElement!.contains(document.elementFromPoint(left - 1, y)));
})).toBe(true);

async function extraLarge(phone: Page) {
  const open = phone.getByRole('button', { name: 'Menu', exact: true });
  const menu = phone.getByRole('dialog', { name: 'Menu' });
  await open.tap();
  await menu.getByRole('link', { name: 'Settings' }).tap();
  await part(phone, 'Appearance');
  const sizes = phone.getByRole('radiogroup', { name: 'Text size' });
  const choice = sizes.getByRole('radio', { name: 'Extra large' });
  await choice.tap();
  await expect(choice).toBeChecked();
  await fits(sizes);
  await open.tap();
  await menu.getByRole('link', { name: 'Notes' }).tap();
  await expect(phone.locator('.outline')).toBeVisible();
  await expect(phone.locator('html')).toHaveCSS('font-size', '20px');
}

test('extra large text leaves the bullet menu and date actions in reach on a phone', async ({ device }) => {
  const phone = await device(PHONE);
  await extraLarge(phone);
  await write(phone, `
    House
      Garden
        Shed
          Supplies
            Paint
              Buy
  `);
  await caretIn(phone, 'Buy');
  await phone.keyboard.type(' a second brush');
  await expect.poll(() => focusedText(phone)).toBe('Buy a second brush|');
  await caretVisible(phone);
  await fits(bullet(phone, 'Buy').locator('.text'));
  await tap(tools(phone).getByRole('button', { name: 'More' }));
  await fits(phone.getByRole('menu', { name: 'Actions' }));
  await expect(inMenu(phone, 'Delete')).toBeInViewport({ ratio: 1 });
  await tap(inMenu(phone, 'Date or reminder…'));

  const date = phone.getByRole('dialog', { name: 'Date' });
  const field = date.getByLabel('Type a date');
  await field.tap();
  // A keyboard covering the bottom 300 px leaves the layout viewport unchanged.
  await phone.evaluate(() => document.documentElement.style.setProperty('--lift', '300px'));
  await phone.keyboard.type('tomorrow');
  await expect(field).toBeFocused();
  await fits(field);
  await fits(date);
  const save = date.getByRole('button', { name: 'Save' });
  await expect.poll(() => save.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(340);
  await tap(save);
  await expect.poll(() => focusedText(phone)).toBe(`Buy a second brush @${day(1)} |`);
});

test('extra large text keeps the draft, date and Add above a phone keyboard', async ({ device }) => {
  const phone = await device({ ...PHONE, colorScheme: 'dark' });
  await extraLarge(phone);
  await tap(phone.getByRole('button', { name: 'Quick add' }).last());
  const box = phone.getByRole('dialog', { name: 'Quick add' });
  const draft = box.getByRole('textbox');
  const text = 'Reserve a table for six tomorrow at 7pm';
  await draft.fill(text);
  await phone.setViewportSize({ width: 320, height: 340 });
  await expect(draft).toBeFocused();
  await expect(draft).toHaveJSProperty('selectionStart', text.length);
  await fits(box);
  await fits(draft);
  await fits(box.locator('.chips button'));
  await fits(box.getByRole('button', { name: 'Goes to Inbox' }));
  await tap(box.getByRole('button', { name: 'Add', exact: true }));
  await expect(box.getByRole('status')).toContainText('Added to Inbox, for tomorrow');
});

test('a phone scrolls a wide table to the cell being edited with extra large text', async ({ device }) => {
  const phone = await device(PHONE);
  await extraLarge(phone);
  await write(phone, `
    Shopping
      Item
        Price
        Where
      Bread
        3
        Market
  `);
  await caretIn(phone, 'Shopping');
  await phone.keyboard.type(' /table');
  await phone.keyboard.press('Enter');
  await bullet(phone, 'Bread').locator('.text').tap();
  const next = tools(phone).getByRole('button', { name: 'Next cell' });
  await tap(next);
  await expect.poll(() => focusedText(phone)).toBe('3|');
  await tap(next);
  await expect.poll(() => focusedText(phone)).toBe('Market|');
  await phone.keyboard.type(' stall');
  const cell = phone.getByRole('textbox', { name: 'Bread · Where' });
  await expect(cell).toBeFocused();
  await expect.poll(() => focusedText(phone)).toBe('Market stall|');
  await caretVisible(phone);
  await fits(cell);
  await fits(phone.locator('.cell-name:visible'));
  await tap(tools(phone).getByRole('button', { name: 'Previous cell' }));
  await expect.poll(() => focusedText(phone)).toBe('3|');
  await expect(cell).toHaveText('Market stall');
});
