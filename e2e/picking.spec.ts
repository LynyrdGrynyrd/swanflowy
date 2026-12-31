import { devices, type Locator, type Page } from '@playwright/test';
import { addDays, formatDate, moveDue, NOTES, Outline, remove } from '@swanflowy/core';
import { bullet, caretIn, exchange, expect, expectOutline, focusedText, inMenu, outlineOf, paste, synced, test, write } from './fixtures.ts';

/** Selecting bullets one by one, by touch. */

const HOUSE = `
  Kitchen
    Milk
    Bread
      Rye
    Salt
  Garden
    Soil
    Seeds
  Shed
`;

const bar = (page: Page) => page.getByRole('toolbar', { name: 'Selected bullets' });
const count = (page: Page) => bar(page).getByRole('status');
const act = (page: Page, name: string) => bar(page).getByRole('button', { name }).tap();

/** A finger on a part of the page, whatever it is that takes the tap. */
async function touchAt(part: Locator) {
  const box = (await part.boundingBox())!;
  await part.page().touchscreen.tap(box.x + Math.min(12, box.width / 2), box.y + box.height / 2);
}
const touch = (page: Page, text: string, part = '.text') => touchAt(bullet(page, text).locator(`> .line ${part}`).first());

async function openMenu(page: Page, text: string) {
  await touch(page, text);
  await page.getByRole('toolbar', { name: 'Edit bullet' }).getByRole('button', { name: 'More' }).tap();
}

async function moveTo(page: Page, target: string) {
  await act(page, 'Move to…');
  await page.getByRole('combobox', { name: 'Move to…' }).fill(target);
  await page.keyboard.press('Enter');
}

async function pick(page: Page, first: string, ...others: string[]) {
  await openMenu(page, first);
  await inMenu(page, 'Select several').tap();
  // Wait for the selection toolbar before another tap can be mistaken for editing.
  await expect(count(page)).toHaveText('1 selected');
  for (const [i, text] of others.entries()) {
    await touch(page, text);
    await expect(count(page)).toHaveText(`${i + 2} selected`);
  }
}

/** Undo is with the editing buttons. */
async function undo(page: Page, near: string) {
  await touch(page, near);
  await page.getByRole('button', { name: 'Undo' }).tap();
  await page.locator(':focus').evaluate((el) => el.blur());
}

test('sending Notes to Trash from another device cancels a touch selection', async ({ device, server }) => {
  const phone = await device(devices['Pixel 7']);
  const copy = new Outline();
  await write(phone, 'Train\nTickets');
  await synced(phone);
  await exchange(copy, phone, server);
  await pick(phone, 'Train', 'Tickets');
  copy.run(remove(copy, [NOTES]));
  await exchange(copy, phone, server);
  const restore = phone.getByRole('button', { name: 'Restore Notes' });
  await expect(restore).toBeVisible();
  await expect(bar(phone)).toHaveCount(0);
  await restore.tap();
  await expectOutline(phone, 'Train\nTickets');
});

test('two taps file the selected Inbox items in a list from Notes', async ({ device, server }) => {
  const phone = await device(devices['Pixel 7']);
  await write(phone, 'Kitchen\nGarden');
  await phone.goto(server.url + '/#/inbox');
  await write(phone, 'Seeds\nTea\nSoil');
  await pick(phone, 'Soil', 'Seeds');
  await act(phone, 'Move to…');
  await phone.getByRole('option', { name: 'Garden', exact: true }).tap();
  await expectOutline(phone, 'Tea');
  await synced(phone);
  await phone.goto(server.url + '/#/notes');
  await expectOutline(phone, 'Kitchen\nGarden\n  Seeds\n  Soil');
});

test('bullets that are apart move together, in the order of the page, and one undo brings them back', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await write(phone, HOUSE);
  await touch(phone, 'Milk');
  await expect.poll(() => focusedText(phone)).toMatch(/\|/);
  // Not in the order in which they are.
  await pick(phone, 'Seeds', 'Salt', 'Rye', 'Milk');
  expect(await focusedText(phone)).toBe(null);
  await expect(phone.getByRole('toolbar')).toHaveCount(1);
  await expect(phone.getByRole('button', { name: 'Quick add' })).toHaveCount(0);
  await expectOutline(phone, `
    Kitchen
      > Milk
      Bread
        > Rye
      > Salt
    Garden
      Soil
      > Seeds
    Shed
  `);
  await moveTo(phone, 'Shed');
  await expectOutline(phone, `
    Kitchen
      Bread
    Garden
      Soil
    Shed
      Milk
      Rye
      Salt
      Seeds
  `);
  await expect(bar(phone)).toHaveCount(0);
  await undo(phone, 'Garden');
  await expectOutline(phone, HOUSE);
});

test('a bullet and what is in it, both selected, move and go as one', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await write(phone, HOUSE);
  await pick(phone, 'Rye', 'Bread', 'Soil');
  await moveTo(phone, 'Shed');
  await expectOutline(phone, `
    Kitchen
      Milk
      Salt
    Garden
      Seeds
    Shed
      Bread
        Rye
      Soil
  `);
  await undo(phone, 'Garden');
  await expectOutline(phone, HOUSE);
  await pick(phone, 'Rye', 'Bread', 'Soil');
  await act(phone, 'Delete');
  await expect(phone.locator('.toast')).toContainText('Deleted 3 bullets');
  await expect(bar(phone)).toHaveCount(0);
  await expectOutline(phone, `
    Kitchen
      Milk
      Salt
    Garden
      Seeds
    Shed
  `);
  await phone.locator('.toast').getByRole('button', { name: 'Undo' }).tap();
  await expectOutline(phone, HOUSE);
  // What does nothing to the bullets inside is done to each one that is selected.
  await pick(phone, 'Rye', 'Bread', 'Soil');
  await act(phone, 'More');
  await expect(phone.getByRole('menu').locator('strong')).toHaveText('3 bullets');
  await inMenu(phone, 'Priority 1').tap();
  await expect(phone.locator('.line.p1')).toHaveCount(3);
  await act(phone, 'Complete');
  await expectOutline(phone, `
    Kitchen
      Milk
      x Bread
        x Rye
      Salt
    Garden
      x Soil
      Seeds
    Shed
  `);
});

test('the same bullet selected in a mirror and in its original', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await write(phone, `
    Soup
      Salt
    Lunch
    Shed
  `);
  await openMenu(phone, 'Soup');
  await inMenu(phone, 'More…').tap();
  await inMenu(phone, 'Mirror to…').tap();
  await phone.getByRole('combobox', { name: 'Mirror to…' }).fill('Lunch');
  await phone.keyboard.press('Enter');
  await phone.locator('.row').filter({ has: phone.locator('.mirror') }).getByRole('button', { name: 'Expand' }).tap();
  const both = `
    Soup
      Salt
    Lunch
      ~ Soup
        Salt
    Shed
  `;
  await expectOutline(phone, both);
  const touchLine = (n: number) => touchAt(phone.locator('.rows > .row .text').nth(n));
  await pick(phone, 'Salt');
  await touchLine(4);
  await expect(count(phone)).toHaveText('2 selected');
  await moveTo(phone, 'Shed');
  await expectOutline(phone, `
    Soup
    Lunch
      ~ Soup
    Shed
      Salt
  `);
  await undo(phone, 'Shed');
  await expectOutline(phone, both);
  // The bullet itself and its mirror.
  await pick(phone, 'Soup');
  await touchLine(3);
  await moveTo(phone, 'Shed');
  await expectOutline(phone, `
    Lunch
    Shed
      Soup
        Salt
      ~ Soup
        Salt
  `);
  await undo(phone, 'Lunch');
  await expectOutline(phone, both);
  await pick(phone, 'Soup');
  await touchLine(3);
  await act(phone, 'Delete');
  await expectOutline(phone, `
    Lunch
    Shed
  `);
  await phone.locator('.toast').getByRole('button', { name: 'Undo' }).tap();
  await expectOutline(phone, both);
});

test('copying from the bar: a list for documents, and the same bullets when pasted here', async ({ device }) => {
  const phone = await device({ ...devices['Pixel 7'], viewport: { width: 320, height: 640 } });
  await write(phone, HOUSE);
  await caretIn(phone, 'Rye');
  await phone.keyboard.type(' /quote');
  await phone.keyboard.press('Enter');
  await caretIn(phone, 'Seeds');
  await phone.keyboard.type(' /to-do');
  await phone.keyboard.press('Enter');
  await pick(phone, 'Bread', 'Seeds');
  // Nothing lies on top of another button, also on the smallest phone.
  const edges = await bar(phone).getByRole('button').evaluateAll((all) => all.map((b) => b.getBoundingClientRect()).map(({ left, right }) => [left, right]));
  edges.forEach(([left], i) => i && expect(left).toBeGreaterThanOrEqual(edges[i - 1]![1]! - 1));
  await act(phone, 'Copy');
  await expect(phone.locator('.toast')).toHaveText('Copied');
  const [text, html] = await phone.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return Promise.all(['text/plain', 'text/html'].map(async (type) => (await item!.getType(type)).text()));
  });
  expect(text).toBe('- Bread\n  - > Rye\n- [ ] Seeds');
  expect(html).toContain('<li>Bread<ul><li>Rye</li></ul></li><li>☐ Seeds</li>');
  await bar(phone).getByRole('button', { name: 'Stop selecting' }).tap();
  await caretIn(phone, 'Shed');
  await phone.keyboard.press('Enter');
  await phone.keyboard.press('ControlOrMeta+v');
  await expect.poll(async () => (await outlineOf(phone)).slice(-4)).toEqual(['Shed', 'Bread', '  Rye', 'Seeds']);
  // The browser may take things out of what a page copies. What kind of bullet it was has to stay.
  await expect(phone.locator('.kind-quote')).toHaveCount(2);
  await expect(phone.getByRole('checkbox', { name: /Seeds/ })).toHaveCount(2);
});

test('completing bullets that are apart, and the menu for them', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await write(phone, HOUSE);
  await pick(phone, 'Milk', 'Seeds');
  await act(phone, 'More');
  await expect(phone.getByRole('menu').locator('strong')).toHaveText('2 bullets');
  await expect(inMenu(phone, 'Copy')).toBeVisible();
  // Their copies would all go to the last one. The rest is for one bullet.
  for (const name of ['Duplicate', 'Select several', 'Add note', 'Open']) await expect(phone.getByRole('menuitem', { name })).toHaveCount(0);
  await inMenu(phone, 'Priority 1').tap();
  await expect(phone.locator('.line.p1')).toHaveCount(2);
  await expect(count(phone)).toHaveText('2 selected');
  await act(phone, 'Complete');
  await expect(bar(phone)).toHaveCount(0);
  const done = `
    Kitchen
      x Milk
      Bread
        Rye
      Salt
    Garden
      Soil
      x Seeds
    Shed
  `;
  await expectOutline(phone, done);
  await undo(phone, 'Garden');
  await expectOutline(phone, HOUSE);
  await pick(phone, 'Milk');
  await act(phone, 'Complete');
  // With one that is still open among them, they are all completed.
  await pick(phone, 'Milk', 'Seeds');
  await act(phone, 'Complete');
  await expectOutline(phone, done);
  await pick(phone, 'Seeds', 'Milk');
  await act(phone, 'Reopen');
  await expectOutline(phone, HOUSE);
  // Those of one list can be duplicated.
  await pick(phone, 'Milk', 'Salt');
  await act(phone, 'More');
  await inMenu(phone, 'Duplicate').tap();
  await expect.poll(async () => (await outlineOf(phone)).slice(1, 7)).toEqual(['  Milk', '  Bread', '    Rye', '  Salt', '  Milk', '  Salt']);
  await expect(bar(phone)).toHaveCount(0);
});

test('deleting with the menu does not bring up the keyboard', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await write(phone, HOUSE);
  await openMenu(phone, 'Salt');
  await inMenu(phone, 'Delete').tap();
  await expect(bullet(phone, 'Salt')).toHaveCount(0);
  await expect(phone.locator('[contenteditable]:focus')).toHaveCount(0);
});

test('a tap only selects until that ends, and then edits again', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await write(phone, `
    Kitchen
      Milk #shop
      Bread
    Garden
  `);
  const marks = () => outlineOf(phone);
  await openMenu(phone, 'Milk');
  await inMenu(phone, 'More…').tap();
  await inMenu(phone, 'To-do').tap();
  await pick(phone, 'Garden');
  // The checkbox, a tag and the dot are part of the bullet now.
  for (const part of ['.check', '.tag', '.bullet']) {
    await touch(phone, 'Milk', part);
    await expect(count(phone)).toHaveText('2 selected');
    await touch(phone, 'Milk');
    await expect(count(phone)).toHaveText('1 selected');
  }
  expect(new URL(phone.url()).hash).toBe('#/');
  expect(await marks()).toEqual(['Kitchen', '  Milk #shop', '  Bread', '> Garden']);
  // What is folded away is not part of it, until it is back.
  await touch(phone, 'Bread');
  await phone.getByRole('button', { name: 'Collapse' }).tap();
  await expect(count(phone)).toHaveText('1 selected');
  await touch(phone, 'Garden');
  await expect(count(phone)).toHaveText('0 selected');
  await expect(bar(phone).getByRole('button')).toHaveCount(1);
  await phone.getByRole('button', { name: 'Expand' }).tap();
  await expect(count(phone)).toHaveText('1 selected');

  // Taking out the last one.
  await touch(phone, 'Bread');
  await expect(bar(phone)).toHaveCount(0);
  await touch(phone, 'Bread');
  await expect.poll(() => focusedText(phone)).toMatch(/\|/);
  // The button.
  await pick(phone, 'Bread', 'Garden');
  await act(phone, 'Stop selecting');
  await expect(bar(phone)).toHaveCount(0);
  expect(await marks()).toEqual(['Kitchen', '  Milk #shop', '  Bread', 'Garden']);
  await touch(phone, 'Garden');
  await expect.poll(() => focusedText(phone)).toMatch(/\|/);
  // Started from the / list, and ended with Escape.
  await phone.keyboard.press('End');
  await phone.keyboard.type(' /sel');
  await phone.getByRole('option', { name: 'Select several' }).tap();
  await expect(count(phone)).toHaveText('1 selected');
  expect(await focusedText(phone)).toBe(null);
  await phone.keyboard.press('Escape');
  await expect(bar(phone)).toHaveCount(0);
  // Going somewhere else.
  await pick(phone, 'Bread', 'Garden');
  await phone.evaluate(() => { location.hash = '#/today'; });
  await expect(phone.locator('.page')).toBeVisible();
  await phone.goBack();
  await expect.poll(marks).toEqual(['Kitchen', '  Milk #shop', '  Bread', 'Garden']);
  await expect(bar(phone)).toHaveCount(0);
});

test('cards of different columns, and where selecting several is not offered', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await write(phone, `
    Plan
      Now
        Paint
        Sand
      Later
        Dig
  `);
  await openMenu(phone, 'Plan');
  await inMenu(phone, 'More…').tap();
  await inMenu(phone, 'Show as board').tap();
  const card = (text: string) => phone.locator('.card', { hasText: text });
  await card('Dig').locator('.text').tap();
  await phone.getByRole('button', { name: 'More', exact: true }).tap();
  await inMenu(phone, 'Select several').tap();
  await card('Paint').tap();
  await expect(phone.locator('.card.selected')).toHaveCount(2);
  await moveTo(phone, 'Later');
  await expect(phone.locator('.column').nth(1).locator('.card .text')).toHaveText(['Paint', 'Dig']);
  // In an opened bullet its title cannot be selected.
  await phone.locator('.column-title .bullet').first().tap();
  const title = phone.locator('.title .text');
  await expect(title).toHaveText('Now');
  await title.tap();
  await phone.getByRole('button', { name: 'More', exact: true }).tap();
  await expect(inMenu(phone, 'Complete')).toBeVisible();
  await expect(phone.getByRole('menuitem', { name: 'Select several' })).toHaveCount(0);
  await phone.locator('.veil').tap({ position: { x: 200, y: 20 } });
  await pick(phone, 'Sand');
  await touchAt(title);
  await expect(count(phone)).toHaveText('1 selected');
  expect(await focusedText(phone)).toBe(null);
});

test('with a mouse, and in lists, there is no such line in the menu', async ({ app, device }) => {
  await write(app, `Call Ana @${formatDate(new Date())}`);
  await synced(app);
  await bullet(app, 'Call Ana').locator('> .line').hover();
  await bullet(app, 'Call Ana').locator('.more').click();
  await inMenu(app, 'More…').click();
  await expect(inMenu(app, 'Copy')).toBeVisible();
  await expect(app.getByRole('menuitem', { name: 'Select several' })).toHaveCount(0);
  const phone = await device(devices['Pixel 7']);
  await phone.evaluate(() => { location.hash = '#/today'; });
  await phone.getByRole('button', { name: /^Actions for/ }).tap();
  await inMenu(phone, 'More…').tap();
  await expect(inMenu(phone, 'Copy')).toBeVisible();
  await expect(phone.getByRole('menuitem', { name: 'Select several' })).toHaveCount(0);
});

test('schedule open to-dos together and undo once', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  const tomorrow = formatDate(addDays(new Date(), 1));
  const day = '2025-12-10';
  await phone.getByRole('button', { name: /^(Add bullet|Start writing)$/ }).click();
  await paste(phone, '[ ] Milk @' + day + ' 10:30 every week\n[ ] Bread\nGroceries');
  await pick(phone, 'Milk', 'Bread', 'Groceries');
  await act(phone, 'More');
  await inMenu(phone, 'Schedule open to-dos…').tap();
  const dates = phone.getByRole('dialog', { name: 'Date' });
  await expect(dates).toContainText('Schedule 2 open to-dos');
  await dates.getByRole('button', { name: /^Tomorrow/ }).tap();
  const words = phone.locator('.rows > .row .text');
  await expect(words).toHaveText(['Milk @' + moveDue(day + ' 10:30 every week', tomorrow + ' 10:30'), 'Bread @' + tomorrow, 'Groceries']);
  await phone.locator('.toast').getByRole('button', { name: 'Undo' }).tap();
  await expect(words).toHaveText(['Milk @' + day + ' 10:30 every week', 'Bread', 'Groceries']);
});

test('with a mouse at a touchscreen, a drag selects nothing behind what was picked', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await write(phone, HOUSE);
  await pick(phone, 'Milk');
  const [salt, shed] = [(await bullet(phone, 'Salt').boundingBox())!, (await bullet(phone, 'Shed').boundingBox())!];
  for (const x of [salt.x - 8, salt.x + 200]) {
    await phone.mouse.move(x, salt.y + salt.height / 2);
    await phone.mouse.down();
    await phone.mouse.move(shed.x + 200, shed.y + shed.height / 2, { steps: 8 });
    await phone.mouse.up();
  }
  // A key would be for what cannot be seen.
  await phone.keyboard.press('Delete');
  await expect.poll(async () => (await outlineOf(phone)).map((l) => l.replace('> ', ''))).toEqual(HOUSE.trim().split('\n').map((l) => l.replace(/^ {2}/, '')));
});
