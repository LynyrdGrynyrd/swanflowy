import { devices, type Page } from '@playwright/test';
import { bullet, caretIn, expect, expectOutline, focusedText, menu, outlineOf, paste, synced, test, write } from './fixtures.ts';

const FOOD = `
  Food
    What
      Price
      Where
    Bread
      3
      Bakery
    Milk
      2
  Later
`;

/** What is in the cells, row by row. One that nothing is stored for is a dot. */
const cells = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.cells tr')].map((tr) =>
  [...tr.children].map((cell) => (cell.matches('.cell') ? cell.querySelector('.text')!.textContent : '·')).join(', ')));
const expectCells = (page: Page, ...rows: string[]) => expect.poll(() => cells(page)).toEqual(rows);
const press = async (page: Page, ...keys: string[]) => { for (const key of keys) await page.keyboard.press(key); };

/** *Delete column* begins like it. */
async function remove(page: Page, text: string) {
  await bullet(page, text).locator('> .line').hover();
  await bullet(page, text).locator('> .line .more').click();
  await page.getByRole('menuitem', { name: /^Delete(?! column)/ }).click();
}

async function food(page: Page) {
  await write(page, FOOD);
  await menu(page, 'Food', 'Show as table');
  await expectCells(page, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, ·');
}

test('a list becomes a table, and a list again', async ({ app }) => {
  await food(app);
  await expectOutline(app, `
    Food
    Later
  `);
  await expect(app.locator('.cells th')).toHaveText(['What', 'Price', 'Where']);
  await app.getByRole('button', { name: 'Write in column 3 of row 3' }).click();
  await app.keyboard.type('Shop');
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, Shop');
  await synced(app);
  await app.reload();
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, Shop');

  // On its own page too, and a search finds what is in it.
  await bullet(app, 'Food').locator('> .line .bullet').click();
  await expect(app.locator('.title .text')).toHaveText('Food');
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, Shop');
  await app.goBack();
  await app.getByRole('searchbox').fill('bakery');
  await expectOutline(app, `
    Food
      Bread
        Bakery
  `);
  await app.getByRole('searchbox').fill('is:table');
  await expect.poll(() => outlineOf(app)).toEqual(['+ Food']);
  await app.getByRole('searchbox').fill('');
  await menu(app, 'Food', 'Show as list');
  await expectOutline(app, FOOD.replace('      2\n', '      2\n      Shop\n'));
});

test('the keys go from cell to cell', async ({ app }) => {
  await food(app);
  await caretIn(app, 'What');
  await press(app, 'Tab', 'Tab', 'Tab');
  expect(await focusedText(app)).toBe('Bread|');
  await press(app, 'Shift+Tab', 'Shift+Tab');
  expect(await focusedText(app)).toBe('Price|');
  // Down in the same column, also out of the table and back.
  await press(app, 'ArrowDown');
  expect(await focusedText(app)).toBe('3|');
  await press(app, 'ArrowDown');
  expect(await focusedText(app)).toBe('2|');
  await press(app, 'ArrowDown');
  expect(await focusedText(app)).toMatch(/^L?\|?ater\|?$/);
  // With a key, as the arrows go on in the column that they set out from.
  await caretIn(app, 'Later', 1);
  await press(app, 'ArrowLeft', 'ArrowUp');
  expect(await focusedText(app)).toMatch(/^\|?M\|?ilk$/);
  await press(app, 'ArrowUp', 'ArrowUp', 'ArrowUp');
  expect(await focusedText(app)).toMatch(/^\|?F?\|?ood\|?$/);
  // Along the row.
  await caretIn(app, 'Bread');
  await press(app, 'ArrowRight');
  expect(await focusedText(app)).toBe('|3');
  await press(app, 'ArrowLeft');
  expect(await focusedText(app)).toBe('Bread|');
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, ·');

  // Tab makes the cell that is missing, and Enter goes down, to a new row in the end.
  await caretIn(app, '2');
  await press(app, 'Tab');
  await app.keyboard.type('Shop');
  await press(app, 'Tab');
  await app.keyboard.type('Eggs');
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, Shop', 'Eggs, ·, ·');
  await caretIn(app, 'Shop', 2);
  await press(app, 'Enter');
  await app.keyboard.type('Farm');
  await press(app, 'Enter');
  await app.keyboard.type('Mill');
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, Shop', 'Eggs, , Farm', ', , Mill');

  // Backspace goes back and takes nothing along, except a row in which there is nothing.
  await press(app, 'Shift+Tab', 'Backspace');
  expect(await focusedText(app)).toBe('|');
  await caretIn(app, 'Mill');
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, Shop', 'Eggs, , Farm', ', , Mill');
  await press(app, 'Tab');
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, Shop', 'Eggs, , Farm', ', , Mill', ', ·, ·');
  await press(app, 'Backspace');
  expect(await focusedText(app)).toBe('|');
  await caretIn(app, 'Bakery', 0);
  await press(app, 'Backspace');
  await caretIn(app, '3');
  await press(app, 'Delete');
  await caretIn(app, 'Later', 0);
  await press(app, 'Backspace');
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, Shop', 'Eggs, , Farm', ', , Mill');
  await expectOutline(app, `
    Food
    Later
  `);
});

test('a new table is ready to write in, and Enter in an empty last row ends it', async ({ app }) => {
  await write(app, 'Trip');
  await app.keyboard.type(' /table');
  await press(app, 'Enter');
  await expectCells(app, ', , ', ', , ');
  await app.keyboard.type('Day');
  await press(app, 'Tab');
  await app.keyboard.type('Place');
  await caretIn(app, 'Day');
  await press(app, 'Enter');
  await app.keyboard.type('Monday');
  await press(app, 'Enter');
  await expectCells(app, 'Day, Place, ', 'Monday, , ', ', ·, ·');
  await press(app, 'Enter');
  await app.keyboard.type('Pack');
  await expectCells(app, 'Day, Place, ', 'Monday, , ');
  await expectOutline(app, `
    Trip
    Pack
  `);
  await app.getByRole('button', { name: 'Row', exact: true }).click();
  await app.keyboard.type('Tuesday');
  await app.getByRole('button', { name: 'Column', exact: true }).click();
  await app.keyboard.type('Cost');
  await expectCells(app, 'Day, Place, , Cost', 'Monday, , , ·', 'Tuesday, ·, ·, ·');
});

test('columns come and go, and a cell that is deleted leaves its place', async ({ app }) => {
  await food(app);
  await menu(app, 'What', 'Add column');
  await app.keyboard.type('Size');
  await expectCells(app, 'What, Size, Price, Where', 'Bread, , 3, Bakery', 'Milk, , 2, ·');
  await menu(app, 'Price', 'Delete column');
  await expectCells(app, 'What, Size, Where', 'Bread, , Bakery', 'Milk, , ·');
  await app.getByRole('button', { name: 'Undo' }).click();
  await expectCells(app, 'What, Size, Price, Where', 'Bread, , 3, Bakery', 'Milk, , 2, ·');

  await remove(app, '3');
  await expectCells(app, 'What, Size, Price, Where', 'Bread, , , Bakery', 'Milk, , 2, ·');
  // A completed one stays, also where those are hidden.
  await app.keyboard.press('ControlOrMeta+Shift+o');
  await menu(app, '2', 'Complete');
  await expect(app.locator('.cell .done .text')).toHaveText('2');
  await app.waitForTimeout(1600);
  await expectCells(app, 'What, Size, Price, Where', 'Bread, , , Bakery', 'Milk, , 2, ·');
  // The whole row.
  await remove(app, 'Bread');
  await expectCells(app, 'What, Size, Price, Where', 'Milk, , 2, ·');
  // What else is in a cell can be reached from there.
  await expect(bullet(app, 'Where').locator('.bullet')).toBeHidden();
  await menu(app, 'Where', 'Open');
  await app.getByRole('button', { name: 'Start writing' }).click();
  await app.keyboard.type('Or the market');
  await app.goBack();
  await expect(bullet(app, 'Where').locator('.count')).toHaveText('1');
  await bullet(app, 'Where').locator('.bullet').click();
  await expect(app.locator('.title .text')).toHaveText('Where');
  await expectOutline(app, 'Or the market');
});

test('joining two cells on the page of their row leaves the others in their columns', async ({ app }) => {
  await food(app);
  await menu(app, 'Where', 'Add column');
  await app.keyboard.type('Open');
  await caretIn(app, 'Bakery');
  await press(app, 'Tab');
  await app.keyboard.type('Late');
  await bullet(app, 'Bread').locator('> .line .bullet').click();
  await expect(app.locator('.title .text')).toHaveText('Bread');
  await caretIn(app, '3');
  await press(app, 'Delete');
  await expect.poll(() => focusedText(app)).toBe('3|Bakery');
  await app.goBack();
  await expectCells(app, 'What, Price, Where, Open', 'Bread, 3Bakery, , Late', 'Milk, 2, ·, ·');
});

test('what was cut is pasted with its words into the row where it was mirrored, also when that is empty by now', async ({ app }) => {
  await food(app);
  await caretIn(app, 'Later');
  await press(app, 'Enter');
  await app.keyboard.type('Eggs');
  await caretIn(app, 'Milk');
  await press(app, 'Enter');
  await app.keyboard.type('((Eggs');
  await press(app, 'Enter');
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, ·', 'Eggs, ·, ·');
  await caretIn(app, 'Later');
  await press(app, 'ArrowDown', 'Escape', 'ControlOrMeta+x');
  await expectOutline(app, 'Food\nLater');
  await caretIn(app, 'Eggs');
  await press(app, 'ControlOrMeta+a', 'Backspace', 'ControlOrMeta+v');
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, ·', 'Eggs, ·, ·');
  await synced(app);
  await expect(app.getByText('The original is in the trash')).toHaveCount(0);
});

test('an empty row between two others', async ({ app }) => {
  await food(app);
  await menu(app, 'Bakery', 'Add row');
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', ', ·, ·', 'Milk, 2, ·');
  await app.keyboard.type('Eggs');
  await press(app, 'Tab');
  await app.keyboard.type('4');
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Eggs, 4, ·', 'Milk, 2, ·');
  await menu(app, 'What', 'Add row');
  await expectCells(app, 'What, Price, Where', ', ·, ·', 'Bread, 3, Bakery', 'Eggs, 4, ·', 'Milk, 2, ·');
  await press(app, 'ControlOrMeta+z');
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Eggs, 4, ·', 'Milk, 2, ·');
});

test('whole rows are moved, by the keys and by their dot', async ({ app }) => {
  await food(app);
  const [up, down] = process.platform === 'darwin' ? ['Meta+Shift+ArrowUp', 'Meta+Shift+ArrowDown'] : ['Alt+Shift+ArrowUp', 'Alt+Shift+ArrowDown'];
  await caretIn(app, 'Bakery');
  await press(app, down!);
  await expectCells(app, 'What, Price, Where', 'Milk, 2, ·', 'Bread, 3, Bakery');
  expect(await focusedText(app)).toBe('Bakery|');
  // It does not leave the table at the end.
  await press(app, down!);
  await expectCells(app, 'What, Price, Where', 'Milk, 2, ·', 'Bread, 3, Bakery');
  await press(app, up!);
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, ·');

  const drag = async (text: string, to: { x: number; y: number }) => {
    const from = (await bullet(app, text).locator('> .line .bullet').boundingBox())!;
    await app.mouse.move(from.x + 9, from.y + 12);
    await app.mouse.down();
    await app.mouse.move(from.x + 30, from.y + 30, { steps: 3 });
    await app.mouse.move(to.x, to.y, { steps: 8 });
    await expect(app.locator('.drop-line')).toBeVisible();
    await app.mouse.up();
  };
  const at = async (text: string) => (await bullet(app, text).boundingBox())!;
  const bread = await at('Bread');
  await drag('Milk', { x: bread.x + 120, y: bread.y + 4 });
  await expectCells(app, 'What, Price, Where', 'Milk, 2, ·', 'Bread, 3, Bakery');
  // One from the list becomes a row, and a row becomes a bullet with its cells inside.
  const milk = await at('Milk');
  await drag('Later', { x: milk.x + 60, y: milk.y + 4 });
  await expectCells(app, 'What, Price, Where', 'Later, ·, ·', 'Milk, 2, ·', 'Bread, 3, Bakery');
  const top = await at('Food');
  await drag('Bread', { x: top.x + 60, y: top.y + 2 });
  await expectCells(app, 'What, Price, Where', 'Later, ·, ·', 'Milk, 2, ·');
  await expectOutline(app, `
    Bread
      3
      Bakery
    Food
  `);
});

test('dragging across a table selects cells of a row, or whole rows, and copies them', async ({ app }) => {
  await food(app);
  const middle = async (text: string) => { const b = (await bullet(app, text).boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] as const; };
  const select = async (from: string, to: string) => {
    await app.mouse.move(...(await middle(from)));
    await app.mouse.down();
    await app.mouse.move(...(await middle(to)), { steps: 8 });
    await app.mouse.up();
  };
  await select('3', 'Bakery');
  await expect(app.locator('.cell.selected .text')).toHaveText(['3', 'Bakery']);
  await select('3', '2');
  await expect(app.locator('.cell.selected .text')).toHaveText(['Bread', 'Milk']);
  await expect(app.locator('.cell.along .text')).toHaveText(['3', 'Bakery', '2']);
  await app.evaluate(() => addEventListener('copy', (e) => { (globalThis as { copied?: string }).copied = e.clipboardData!.getData('text/html'); }, { once: true }));
  await press(app, 'ControlOrMeta+c');
  const html = (await app.evaluate(() => (globalThis as { copied?: string }).copied))!;
  expect(html).toContain('<tr><th>Bread</th><th>3</th><th>Bakery</th></tr><tr><td>Milk</td><td>2</td><td></td></tr></table>');
  // From the bullet below up into the table, that is all of it.
  await select('Later', '3');
  await expect(app.locator('.row.selected > .line .text')).toHaveText(['Food', 'Later']);
  // By the keys: a row at a time.
  await caretIn(app, '3');
  await press(app, 'Escape', 'Shift+ArrowDown');
  await expect(app.locator('.cell.selected .text')).toHaveText(['Bread', 'Milk']);
  await press(app, 'Tab');
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, ·');
  await press(app, 'Backspace');
  await expectCells(app, 'What, Price, Where');
});

test('a column changes places with the one beside it', async ({ app }) => {
  await food(app);
  await menu(app, 'Price', 'Move column right');
  await expectCells(app, 'What, Where, Price', 'Bread, Bakery, 3', 'Milk, , 2');
  await expect.poll(() => focusedText(app)).toBe('Price|');
  // The first one has the rows themselves, so nothing goes in front of it.
  await bullet(app, 'Bakery').locator('> .line').hover();
  await bullet(app, 'Bakery').locator('> .line .more').click();
  await app.getByRole('menuitem', { name: 'More…' }).click();
  await expect(app.getByRole('menuitem', { name: 'Move column right' })).toBeVisible();
  await expect(app.getByRole('menuitem', { name: 'Move column left' })).toHaveCount(0);
  await press(app, 'Escape');
  await menu(app, '3', 'Move column left');
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, ');
  await press(app, 'ControlOrMeta+z', 'ControlOrMeta+z');
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, ·');
});

test('a copied column fills the cells from the caret down', async ({ app }) => {
  const column = (...texts: string[]) => `<table><tbody>${texts.map((t) => `<tr><td>${t}</td></tr>`).join('')}</tbody></table>`;
  await food(app);
  await caretIn(app, '3');
  await paste(app, '4\n\n6\n7', column('4', '', '6', '7'));
  await expectCells(app, 'What, Price, Where', 'Bread, 4, Bakery', 'Milk, , ·', ', 6, ·', ', 7, ·');
  await expect.poll(() => focusedText(app)).toBe('7|');
  await app.getByRole('button', { name: 'Undo' }).first().click();
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, ·');
  // Also where a row has no such cell yet.
  await caretIn(app, 'Bakery');
  await paste(app, 'Shop\nFarm', column('Shop', 'Farm'));
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Shop', 'Milk, 2, Farm');
  // A row that is there twice gets its cell once.
  await menu(app, 'Milk', 'Mirror to');
  await app.getByRole('combobox').fill('Food');
  await app.keyboard.press('Enter');
  await expectCells(app, 'Milk, 2, Farm', 'What, Price, Where', 'Bread, 3, Shop', 'Milk, 2, Farm');
  await bullet(app, 'Milk').first().locator('> .line .text').click();
  await press(app, process.platform === 'darwin' ? 'Meta+Shift+ArrowDown' : 'Alt+Shift+ArrowDown');
  await expectCells(app, 'What, Price, Where', 'Milk, 2, Farm', 'Bread, 3, Shop', 'Milk, 2, Farm');
  await menu(app, 'Where', 'Add column');
  await expect.poll(() => focusedText(app)).toBe('|');
  await paste(app, 'a\nb\nc\nd', column('a', 'b', 'c', 'd'));
  await expectCells(app, 'What, Price, Where, a', 'Milk, 2, Farm, b', 'Bread, 3, Shop, c', 'Milk, 2, Farm, b');
  // Outside of a table it is a list.
  await caretIn(app, 'Later');
  await paste(app, 'Soap\nSalt', column('Soap', 'Salt'));
  await expectOutline(app, `
    Food
    Later
    Soap
    Salt
  `);
});

test('a table of one column that is copied here stays rows, with their notes', async ({ app }) => {
  await write(app, `
    Food
      What
        Price
      Bread
        3
    List
      Eggs
      Salt
  `);
  await menu(app, 'Food', 'Show as table');
  await caretIn(app, 'Eggs');
  await press(app, 'Shift+Enter');
  await app.keyboard.type('six');
  await menu(app, 'List', 'Show as table');
  await caretIn(app, 'List');
  await press(app, ...Array<string>(4).fill('Backspace'), 'Escape', 'ControlOrMeta+c');
  await caretIn(app, '3');
  await press(app, 'ControlOrMeta+v');
  await expect.poll(async () => (await cells(app)).slice(0, 4)).toEqual(['What, Price', 'Bread, 3', 'Eggs, ·', 'Salt, ·']);
  await expect(bullet(app, 'Eggs').first().locator('.note')).toHaveText('six');
});

test('a table from a spreadsheet or a web page', async ({ app }) => {
  const table = '<table><caption>Prices</caption><thead><tr><th>What</th><th colspan="2">Price</th></tr></thead><tbody><tr><td><b>Bread</b></td><td>3</td><td><p>each</p></td></tr><tr><td></td><td>2</td></tr></tbody></table>';
  await app.getByRole('button', { name: 'Start writing' }).click();
  await paste(app, 'What\tPrice\nBread\t3', `<p>Seen today:</p>${table}`);
  await expectOutline(app, `
    Seen today:
    Prices
  `);
  await expectCells(app, 'What, Price, ', '**Bread**, 3, each', ', 2, ·');
  // In a table, it gives its rows, and lines become rows.
  await caretIn(app, '3');
  await paste(app, 'Eggs\t4\nMilk\t5', '<table><tr><td>Eggs</td><td>4</td></tr><tr><td>Milk</td><td>5</td></tr></table>');
  await expectCells(app, 'What, Price, ', '**Bread**, 3, each', 'Eggs, 4, ·', 'Milk, 5, ·', ', 2, ·');
  await caretIn(app, '5');
  await paste(app, '- one\n  - two\n- three');
  await expectCells(app, 'What, Price, ', '**Bread**, 3, each', 'Eggs, 4, ·', 'Milk, 5, ·', 'one, two, ·', 'three, ·, ·', ', 2, ·');
  await caretIn(app, '4');
  await paste(app, ' or more');
  await expect(bullet(app, '4 or more')).toBeVisible();
  // With cells across several rows it is lines, as before.
  await caretIn(app, 'Seen today:');
  await paste(app, 'x', '<table><tr><td rowspan="2">Mon</td><td>9:00</td></tr><tr><td>10:00</td></tr></table>');
  await expectOutline(app, `
    Seen today:
    Mon | 9:00
    10:00
    Prices
  `);
});

test('on a phone: the buttons go from cell to cell, and a wide table scrolls by itself', async ({ device }) => {
  const phone = await device({ ...devices['iPhone SE'], defaultBrowserType: undefined } as Parameters<typeof device>[0]);
  await phone.getByRole('button', { name: 'Start writing' }).tap();
  await paste(phone, FOOD);
  await caretIn(phone, 'Food');
  await phone.keyboard.type(' /table');
  await phone.keyboard.press('Enter');
  await expectCells(phone, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, ·');
  await bullet(phone, 'Bread').locator('.text').tap();
  const bar = phone.getByRole('toolbar', { name: 'Edit bullet' });
  await bar.getByRole('button', { name: 'Next cell' }).tap();
  await expect.poll(() => focusedText(phone)).toBe('3|');
  await bar.getByRole('button', { name: 'Next cell' }).tap();
  await expect.poll(() => focusedText(phone)).toBe('Bakery|');
  await expect(bullet(phone, 'Bakery')).toBeInViewport({ ratio: 0.9 });
  await bar.getByRole('button', { name: 'Previous cell' }).tap();
  await expect.poll(() => focusedText(phone)).toBe('3|');
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('what is heard in a table', async ({ app }) => {
  await food(app);
  for (const [text, name, about] of [['Food', 'Bullet', 'table'], ['Price', 'Header of column 2', ''], ['Bread', 'Bread · What', 'row 2'], ['3', 'Bread · Price', 'row 2']] as const) {
    await caretIn(app, text);
    const field = bullet(app, text).getByRole('textbox');
    await expect(field).toHaveAccessibleName(name);
    await expect(field).toHaveAccessibleDescription(about);
  }
  // Names follow the row and column, even if their titles are cleared.
  const price = bullet(app, '3').getByRole('textbox');
  await bullet(app, 'Bread').locator('.text').fill('Roll');
  await expect(price).toHaveAccessibleName('Roll · Price');
  await bullet(app, 'Roll').locator('.text').fill('');
  await bullet(app, 'Price').locator('.text').fill('');
  await expect(price).toHaveAccessibleName('Row 2 · Column 2');
});

test('the item and column stay in view while editing across a narrow table', async ({ device }) => {
  const app = await device({ viewport: { width: 320, height: 720 } });
  await food(app);
  await app.evaluate(() => document.documentElement.style.setProperty('--size', '32px'));
  await caretIn(app, 'Bread');
  await press(app, 'Tab', 'Tab');
  await expect(bullet(app, 'Bread')).not.toBeInViewport();
  const context = app.locator('.cells .cell-name:visible');
  await expect(context).toHaveText('Bread · Where');
  await expect(context).toBeInViewport({ ratio: 0.99 });
  expect(await context.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(app.getByRole('textbox', { name: 'Bread · Where' })).toBeFocused();
  await press(app, 'Shift+Tab', 'Enter');
  await expect(context).toHaveText('Milk · Price');
  await expect(context).toBeInViewport({ ratio: 0.99 });
  await expect(app.getByRole('textbox', { name: 'Milk · Price' })).toBeFocused();
  expect(await app.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('nothing is lost where a table ends, and in what is hidden', async ({ app }) => {
  await food(app);
  // Delete at the end of the last row does not reach what is below the table.
  await menu(app, 'Later', 'To-do');
  await caretIn(app, 'Milk');
  await app.keyboard.press('Delete');
  await caretIn(app, '2');
  await app.keyboard.press('Delete');
  await expect(bullet(app, 'Later').locator('> .line')).toHaveClass(/kind-todo/);
  // After the last cell of a row is deleted, the caret is in the one before.
  await caretIn(app, 'Bakery');
  await app.keyboard.press('ControlOrMeta+Shift+Backspace');
  expect(await focusedText(app)).toBe('3|');
  await app.keyboard.press('ControlOrMeta+z');
  await expectCells(app, 'What, Price, Where', 'Bread, 3, Bakery', 'Milk, 2, ·');

  // A column can have something in a row that is hidden, and *Undo* is offered for that.
  await app.keyboard.press('ControlOrMeta+Shift+o');
  await menu(app, 'Bread', 'Complete');
  await expectCells(app, 'What, Price, Where', 'Milk, 2, ·');
  await caretIn(app, 'Where', 0);
  await press(app, 'Shift+End', 'Backspace');
  await expectCells(app, 'What, Price, ', 'Milk, 2, ·');
  await app.locator('.cells th').nth(2).hover();
  await app.locator('.cells th').nth(2).locator('.more').click();
  await app.getByRole('menuitem', { name: 'Delete column' }).click();
  await expectCells(app, 'What, Price', 'Milk, 2');
  await app.getByRole('button', { name: 'Undo' }).click();
  await expectCells(app, 'What, Price, ', 'Milk, 2, ·');

  // The title of a table that goes into another one.
  await caretIn(app, 'Milk');
  await paste(app, 'x', '<table><caption>For <b>ten</b></caption><tr><td>Eggs</td><td>4</td></tr><tr><script>no()</script><td>Salt</td><td>1</td></tr></table>');
  await expectCells(app, 'What, Price, ', 'Milk, 2, ·', 'For **ten**, ·, ·', 'Eggs, 4, ·', 'Salt, 1, ·');
});
