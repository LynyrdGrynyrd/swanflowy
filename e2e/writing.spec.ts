import { addTo, formatDate, Outline, ROOT } from '@swanflowy/core';
import { bullet, caretIn, choose, exchange, expect, expectOutline, focusedText, isMac, menu, outlineOf, paste, synced, test, withFiles, write } from './fixtures.ts';

test('type an outline with the keyboard only', async ({ app }) => {
  await app.getByRole('button', { name: /^(Add bullet|Start writing)$/ }).click();
  const k = app.keyboard;
  await k.type('Groceries');
  await k.press('Enter');
  await k.press('Tab');
  await k.type('Milk #shop');
  await k.press('Enter');
  await k.type('Eggs');
  await k.press('Enter');
  await k.press('Enter'); // an empty last bullet moves out
  await k.type('Work');
  await k.press('Shift+Enter');
  await k.type('a note');
  await expectOutline(app, `
    Groceries
      Milk #shop
      Eggs
    Work | a note
  `);
  await app.reload();
  await expectOutline(app, `
    Groceries
      Milk #shop
      Eggs
    Work | a note
  `);
});

test('fast typing loses no letters', async ({ app }) => {
  await app.getByRole('button', { name: /^(Add bullet|Start writing)$/ }).click();
  const words = 'The **quick** brown #fox jumps over ==the== lazy @dog and back again `code` [x](https://example.org) end';
  await app.keyboard.type(words);
  await app.keyboard.press('Enter');
  await app.keyboard.type(words);
  expect(await outlineOf(app)).toEqual([words, words]);
  expect(await focusedText(app)).toBe(`${words}|`);
});

test('Enter splits, Backspace joins', async ({ app }) => {
  await write(app, `
    One two
    Three
      Child
  `);
  await caretIn(app, 'One two', 4);
  await app.keyboard.press('Enter');
  await expectOutline(app, `
    One${' '}
    two
    Three
      Child
  `);
  expect(await focusedText(app)).toBe('|two');
  await app.keyboard.press('Backspace');
  await expectOutline(app, `
    One two
    Three
      Child
  `);
  expect(await focusedText(app)).toBe('One |two');
  await caretIn(app, 'Three', 0);
  await app.keyboard.press('Backspace');
  await expectOutline(app, `
    One twoThree
      Child
  `);
  await caretIn(app, 'One twoThree', 0);
  await app.keyboard.press('Enter');
  await expect.poll(() => outlineOf(app)).toEqual(['', 'One twoThree', '  Child']);
  expect(await focusedText(app)).toBe('|One twoThree');
});

test('Delete at the end joins what is below, also a to-do or a heading', async ({ app }) => {
  await write(app, 'milk\neggs\nPlans\n\u00a0');
  await menu(app, 'eggs', 'To-do');
  await bullet(app, 'eggs').getByRole('checkbox').click();
  await menu(app, 'Plans', 'Heading 1');
  await caretIn(app, 'milk');
  await app.keyboard.press('Delete');
  await expect.poll(async () => (await outlineOf(app)).slice(0, 2)).toEqual(['milkeggs', 'Plans']);
  expect(await focusedText(app)).toBe('milk|eggs');
  await expect(app.locator('.rows').getByRole('checkbox')).toHaveCount(0);
  await app.keyboard.press('ControlOrMeta+z');
  await expect(bullet(app, 'eggs').getByRole('checkbox')).toBeChecked();
  await caretIn(app, 'eggs');
  await app.keyboard.press('Delete');
  await expect.poll(async () => (await outlineOf(app))[1]).toBe('x eggsPlans');
  await expect(bullet(app, 'eggsPlans').getByRole('checkbox')).toBeChecked();
  // From below, Backspace still takes the box away first.
  await caretIn(app, 'eggsPlans', 0);
  await app.keyboard.press('Backspace');
  await expect.poll(async () => (await outlineOf(app)).slice(0, 2)).toEqual(['milk', 'eggsPlans']);
});

test('what is inside of a bullet that is joined stays with it, also when it is mirrored', async ({ app }) => {
  await write(app, `
    Start
    Plan
      Budget
    Other
  `);
  await caretIn(app, 'Other');
  await app.keyboard.type(' ((Budg');
  await app.keyboard.press('Enter');
  const mirrored = ['Other', '~ Budget'];
  await expect.poll(async () => (await outlineOf(app)).slice(-2)).toEqual(mirrored);
  await caretIn(app, 'Start');
  await app.keyboard.press('Delete');
  await expect.poll(() => outlineOf(app)).toEqual(['StartPlan', '  Budget', ...mirrored]);
});

test('Enter puts a new bullet in the place of what is selected, in one step', async ({ app }) => {
  await write(app, 'One two three');
  const undone = async () => {
    await app.keyboard.press('ControlOrMeta+z');
    await expectOutline(app, 'One two three');
  };
  await caretIn(app, 'One', 4);
  for (let i = 0; i < 4; i++) await app.keyboard.press('Shift+ArrowRight');
  await app.keyboard.press('Enter');
  await expect.poll(() => outlineOf(app)).toEqual(['One ', 'three']);
  expect(await focusedText(app)).toBe('|three');
  await undone();
  // At the beginning the new one is above, and with all of it nothing is left.
  await caretIn(app, 'One', 0);
  for (let i = 0; i < 4; i++) await app.keyboard.press('Shift+ArrowRight');
  await app.keyboard.press('Enter');
  await expect.poll(() => outlineOf(app)).toEqual(['', 'two three']);
  await undone();
  await caretIn(app, 'One');
  await app.keyboard.press('ControlOrMeta+a');
  await app.keyboard.press('Enter');
  await expect.poll(() => outlineOf(app)).toEqual(['', '']);
  await undone();
});

test('Enter on an open bullet starts a child', async ({ app }) => {
  await write(app, `
    Parent
      Child
  `);
  await caretIn(app, 'Parent');
  await app.keyboard.press('Enter');
  await app.keyboard.type('First');
  await expectOutline(app, `
    Parent
      First
      Child
  `);
});

test('indent, outdent and move with the keyboard', async ({ app }) => {
  await write(app, `
    A
    B
      B1
    C
  `);
  await caretIn(app, 'C');
  await app.keyboard.press('Tab');
  await expectOutline(app, `
    A
    B
      B1
      C
  `);
  await app.keyboard.press('Alt+Shift+ArrowUp');
  await expectOutline(app, `
    A
    B
      C
      B1
  `);
  // Everything stays on its line. What was below it there goes into it.
  await app.keyboard.press('Shift+Tab');
  await expectOutline(app, `
    A
    B
    C
      B1
  `);
  await app.keyboard.press('Alt+Shift+ArrowUp');
  await expectOutline(app, `
    A
    C
      B1
    B
  `);
  expect(await focusedText(app)).toBe('C|');
});

test('the caret and the selected words stay where they are when their bullet is moved', async ({ app }) => {
  await write(app, 'first\nsecond line');
  await caretIn(app, 'second line', 7);
  for (const key of ['Tab', 'Shift+Tab', 'Alt+Shift+ArrowUp', 'Alt+Shift+ArrowDown']) {
    const before = await outlineOf(app);
    await app.keyboard.press(key);
    await expect.poll(() => outlineOf(app), key).not.toEqual(before);
    expect(await focusedText(app), key).toBe('second |line');
  }
  for (let i = 0; i < 4; i++) await app.keyboard.press('Shift+ArrowRight');
  await app.keyboard.press('Tab');
  await app.keyboard.type('one');
  await expectOutline(app, `
    first
      second one
  `);
});

test('undo and redo', async ({ app }) => {
  await write(app, `
    A
    B
      B1
  `);
  await caretIn(app, 'A');
  await app.keyboard.type(' more words');
  await app.keyboard.press('ControlOrMeta+Shift+Backspace');
  await expectOutline(app, `
    B
      B1
  `);
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, `
    A more words
    B
      B1
  `);
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, `
    A
    B
      B1
  `);
  await app.keyboard.press('ControlOrMeta+Shift+z');
  await expectOutline(app, `
    A more words
    B
      B1
  `);
});

test('undo after deleting the last bullet puts the caret back in it', async ({ app }) => {
  await write(app, 'Read');
  await app.keyboard.press('ControlOrMeta+Shift+Backspace');
  await expect(app.getByRole('button', { name: 'Start writing' })).toBeVisible();
  await app.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => focusedText(app)).toBe('Read|');
  await expect(app.locator('.toast').getByRole('button', { name: 'Show' })).toHaveCount(0);
  await app.keyboard.type(' more');
  await expectOutline(app, 'Read more');
});

test('undo and redo of a deletion in another list still offer to show it', async ({ app }) => {
  await write(app, 'Garden\n  Flowers\nHouse\n  Books');
  const house = await bullet(app, 'House').locator('.bullet').getAttribute('href');
  await bullet(app, 'Garden').locator('.bullet').click();
  await expectOutline(app, 'Flowers');
  await caretIn(app, 'Flowers');
  await app.keyboard.press('ControlOrMeta+Shift+Backspace');
  await expect(app.getByRole('button', { name: 'Start writing' })).toBeVisible();
  await app.evaluate((to) => { location.hash = to!; }, house);
  await expectOutline(app, 'Books');
  const message = app.locator('.toast');
  await app.keyboard.press('ControlOrMeta+z');
  await expect(message).toContainText('Undid deletion in Garden');
  await expectOutline(app, 'Books');
  await app.keyboard.press('ControlOrMeta+Shift+z');
  await expect(message).toContainText('Redid deletion in Garden');
  await expectOutline(app, 'Books');
  await message.getByRole('button', { name: 'Show' }).click();
  await expect(app.locator('.title .text')).toHaveText('Garden');
  await expect(app.getByRole('button', { name: 'Start writing' })).toBeVisible();
});

test('undo puts the caret back where the typing began, and selects again what was typed over', async ({ app }) => {
  await write(app, 'hello world\nend');
  await caretIn(app, 'hello', 6);
  await app.keyboard.type('XYZ');
  await app.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => focusedText(app)).toBe('hello |world');
  await app.keyboard.press('Backspace');
  await app.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => focusedText(app)).toBe('hello |world');
  for (let i = 0; i < 5; i++) await app.keyboard.press('Shift+ArrowRight');
  await app.keyboard.type('all');
  await expectOutline(app, 'hello all\nend');
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, 'hello world\nend');
  await app.keyboard.type('you');
  await expectOutline(app, 'hello you\nend');
});

test('going down and up over a short bullet keeps the place in the line', async ({ app }) => {
  await write(app, 'a line that is long\nab\nanother one that is long');
  await caretIn(app, 'a line', 12);
  const x = () => app.evaluate(() => getSelection()!.getRangeAt(0).getClientRects()[0]!.x);
  const start = await x();
  await app.keyboard.press('ArrowDown');
  expect(await focusedText(app)).toBe('ab|');
  await app.keyboard.press('ArrowDown');
  // To the nearest letter.
  expect(Math.abs(await x() - start)).toBeLessThan(9);
  await app.keyboard.press('ArrowUp');
  await app.keyboard.press('ArrowUp');
  expect(await focusedText(app)).toBe('a line that |is long');
  // Another key begins anew.
  await app.keyboard.press('ArrowDown');
  await app.keyboard.press('ArrowLeft');
  await app.keyboard.press('ArrowDown');
  expect(await focusedText(app)).toMatch(/^an?\|/);
  // So does the short last line of a long bullet.
  await caretIn(app, 'ab');
  await app.keyboard.press('End');
  await app.keyboard.type(` ${'long words that go on '.repeat(12)}`);
  await app.keyboard.press('Shift+Enter');
  await app.keyboard.press('Escape');
  await caretIn(app, 'a line', 12);
  const lines = await app.evaluate(() => Math.round([...document.querySelectorAll('.rows .text')][1]!.getBoundingClientRect().height / 24));
  for (let i = 0; i <= lines; i++) await app.keyboard.press('ArrowDown');
  expect(await focusedText(app)).toContain('another');
  expect(Math.abs(await x() - start)).toBeLessThan(9);
});

test('arrow keys walk through bullets and notes', async ({ app }) => {
  await write(app, `
    First line here
    Second
  `);
  await caretIn(app, 'First', 3);
  await app.keyboard.press('Shift+Enter');
  await app.keyboard.type('note');
  await app.keyboard.press('Shift+Enter');
  expect(await focusedText(app)).toBe('First line here|');
  await app.keyboard.press('Home');
  await app.keyboard.press('ArrowDown');
  expect(await focusedText(app)).toBe('|note');
  await app.keyboard.press('ArrowDown');
  expect(await focusedText(app)).toBe('|Second');
  await app.keyboard.press('ArrowLeft');
  expect(await focusedText(app)).toContain('|');
  await app.keyboard.press('ArrowUp');
  expect(await focusedText(app)).not.toBeNull();
});

test('select whole bullets and act on them together', async ({ app }) => {
  await write(app, `
    A
    B
      B1
    C
    D
  `);
  await caretIn(app, 'B');
  await app.keyboard.press('Shift+ArrowDown');
  await app.keyboard.press('Shift+ArrowDown');
  await expectOutline(app, `
    A
    > B
      B1
    > C
    D
  `);
  await app.keyboard.press('Tab');
  await expectOutline(app, `
    A
      > B
        B1
      > C
    D
  `);
  await app.keyboard.press('Shift+Tab');
  await app.keyboard.press('ControlOrMeta+Enter');
  await expectOutline(app, `
    A
    >x B
      B1
    >x C
    D
  `);
  await app.keyboard.press('Delete');
  await expectOutline(app, `
    A
    D
  `);
  await app.getByRole('button', { name: 'Undo' }).click();
  await expectOutline(app, `
    A
    x B
      B1
    x C
    D
  `);
  // Caps Lock makes no difference.
  await caretIn(app, 'D');
  await app.keyboard.press('Escape');
  await app.keyboard.press('ControlOrMeta+D');
  await expect.poll(async () => (await outlineOf(app)).slice(-2).map((l) => l.trim().at(-1))).toEqual(['D', 'D']);
});

test('selecting with the arrows goes past what is inside of a selected bullet', async ({ app }) => {
  await write(app, `
    A
      a1
      a2
        x
    B
    C
  `);
  const selected = (...texts: string[]) => expect(app.locator('.selected .text')).toHaveText(texts);
  const press = async (...keys: string[]) => { for (const key of keys) await app.keyboard.press(key); };
  await caretIn(app, 'A');
  await press('Shift+ArrowDown');
  await selected('A');
  await press('Shift+ArrowDown');
  await selected('A', 'B');
  await press('Shift+ArrowUp');
  await selected('A');
  await press('Escape');
  await caretIn(app, 'C');
  await press('Escape', 'Shift+ArrowUp', 'Shift+ArrowUp');
  await selected('A', 'B', 'C');
  await press('Shift+ArrowDown');
  await selected('B', 'C');
  // From inside, it takes its neighbors first, and can give them back.
  await press('Escape');
  await caretIn(app, 'a2');
  await press('Escape', 'Shift+ArrowUp');
  await selected('a1', 'a2');
  await press('Shift+ArrowUp');
  await selected('A');
  await press('Shift+ArrowDown');
  await selected('a1', 'a2');
  await press('Shift+ArrowDown');
  await selected('a2');
  await press('Shift+ArrowDown');
  await selected('A', 'B');
});

test('after bullets are deleted or cut, writing goes on in the one above', async ({ app }) => {
  const LIST = `
    one
    two
    three
      inside
    four
  `;
  await write(app, LIST);
  const press = async (...keys: string[]) => { for (const key of keys) await app.keyboard.press(key); };
  await caretIn(app, 'two');
  await press('Escape', 'Shift+ArrowDown', 'Backspace');
  await expectOutline(app, 'one\nfour');
  await app.keyboard.type('!');
  await expectOutline(app, 'one!\nfour');
  await press('ControlOrMeta+z', 'ControlOrMeta+z');
  await expectOutline(app, LIST);
  await caretIn(app, 'two');
  await press('Escape', 'Shift+ArrowDown', 'ControlOrMeta+x');
  await expect.poll(() => focusedText(app)).toBe('one|');
  await press('ArrowDown', 'ControlOrMeta+v');
  await expectOutline(app, `
    one
    four
    two
    three
      inside
  `);
  await menu(app, 'four', 'Delete');
  await expect.poll(() => focusedText(app)).toBe('one|');
  await press('ControlOrMeta+z');
  // Nothing is above the first one.
  await caretIn(app, 'one');
  await press('Escape', 'Delete');
  await expect.poll(() => focusedText(app)).toBe('|four');
  for (let i = 0; i < 3; i++) await press('ControlOrMeta+a');
  await press('Delete');
  await expect(app.getByRole('button', { name: 'Start writing' })).toBeVisible();
});

test('deleting from the start of Notes skips the title and the children that went with their parent', async ({ app }) => {
  await write(app, 'Trip\n  Passport\nGarden\n  Seeds\n  Soil');
  await caretIn(app, 'Trip');
  await app.keyboard.press('ControlOrMeta+Shift+Backspace');
  await expect.poll(() => focusedText(app)).toBe('|Garden');
  // Inside an ordinary list its title is still the line above the first bullet.
  await bullet(app, 'Garden').locator('.bullet').click();
  await expect(app.locator('.title .text')).toHaveText('Garden');
  await caretIn(app, 'Seeds');
  await app.keyboard.press('Escape');
  await app.keyboard.press('Delete');
  await expect.poll(() => focusedText(app)).toBe('Garden|');
});

test('a list is selected with all its levels, from anywhere in it, and copied as a list', async ({ app }) => {
  const LIST = `
    Trip
      Pack
        Coat
      Book
    Home
  `;
  await write(app, LIST);
  await menu(app, 'Coat', 'To-do');
  const middle = async (text: string) => {
    const { x, y, height } = (await bullet(app, text).boundingBox())!;
    return { x, y: y + height / 2 };
  };
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }, steps = 8) => {
    await app.mouse.move(from.x, from.y);
    await app.mouse.down();
    await app.mouse.move(to.x, to.y, { steps });
    await app.mouse.up();
  };
  const [pack, book] = [await middle('Pack'), await middle('Book')];
  const words = (await bullet(app, 'Pack').locator('.text').boundingBox())!.x;
  // Beside the words, and beside the whole list.
  for (const x of [words - 3, pack.x - 40]) {
    await drag({ x, y: pack.y }, { x: words + 60, y: book.y });
    await expectOutline(app, `
      Trip
        > Pack
          Coat
        > Book
      Home
    `);
    await expect(app.locator('.along')).toHaveText(['Coat']);
    await app.keyboard.press('Escape');
    await expect(app.locator('.selected, .along')).toHaveCount(0);
  }
  // From below the list, and again while that is still selected.
  const home = await middle('Home');
  const below = { x: words + 200, y: home.y + 150 };
  await drag(below, { x: words, y: home.y });
  await expect(app.locator('.selected')).toHaveText(['Home']);
  // So fast that the mouse was never seen on the last one.
  await drag(below, { x: words, y: pack.y }, 1);
  await expect(app.locator('.selected')).toHaveText(['Trip', 'Home']);
  // Past the end of the list, just as fast; and in the space there, nothing.
  await drag({ x: words + 20, y: pack.y }, below, 1);
  await expect(app.locator('.selected')).toHaveText(['Trip', 'Home']);
  await drag({ x: pack.x - 40, y: pack.y }, below, 1);
  await expect(app.locator('.selected')).toHaveText(['Trip', 'Home']);
  await drag(below, { x: below.x + 60, y: below.y + 30 });
  await expect(app.locator('.selected')).toHaveCount(0);
  // Sideways, it is about that one.
  await drag({ x: pack.x - 40, y: book.y }, { x: words + 60, y: book.y });
  await expect(app.locator('.selected')).toHaveText(['Book']);
  await app.mouse.click(below.x, below.y);
  await expect(app.locator('.selected')).toHaveCount(0);

  await caretIn(app, 'Coat');
  for (let i = 0; i < 3; i++) await app.keyboard.press('ControlOrMeta+a');
  await expectOutline(app, `
    > Trip
      Pack
        Coat
      Book
    > Home
  `);
  await expect(app.locator('.along')).toHaveText(['Pack', 'Coat', 'Book']);
  await app.evaluate(() => addEventListener('copy', (e) => { (globalThis as { copied?: string[] }).copied = ['text/plain', 'text/html'].map((type) => e.clipboardData!.getData(type)); }, { once: true }));
  await app.keyboard.press('ControlOrMeta+c');
  const [text, html] = (await app.evaluate(() => (globalThis as { copied?: string[] }).copied))! as [string, string];
  expect(text).toBe('- Trip\n  - Pack\n    - [ ] Coat\n  - Book\n- Home');
  expect(html).toContain('<li>Trip<ul><li>Pack<ul><li>☐ Coat</li></ul></li><li>Book</li></ul></li><li>Home</li>');

  // In another browser it is a to-do again.
  await app.keyboard.press('Delete');
  await app.getByRole('button', { name: 'Start writing' }).click();
  await paste(app, text, html);
  await expectOutline(app, LIST);
  await expect(bullet(app, 'Coat').getByRole('checkbox')).toBeVisible();

  // By way of another editor, the levels are only in the list.
  for (let i = 0; i < 3; i++) await app.keyboard.press('ControlOrMeta+a');
  await app.keyboard.press('Delete');
  await app.getByRole('button', { name: 'Start writing' }).click();
  await paste(app, 'Trip\nPack\n☐ Coat\nBook\nHome', html);
  await expectOutline(app, LIST.replace('Coat', '☐ Coat'));

  // A single one is a bullet as well, not words for the line.
  await bullet(app, 'Home').locator('.text').click();
  await app.keyboard.press('Enter');
  await paste(app, '- [ ] Call', '<ul data-swanflowy="10"><li>☐ Call</li></ul>');
  await expect(bullet(app, 'Call').locator('.text')).toHaveText('Call');
  await expect(bullet(app, 'Call').getByRole('checkbox')).toBeVisible();

  // All that the list only shows is in the text.
  await app.keyboard.press('Enter');
  const all = '- # Plans\n  - [x] Pay @2030-01-05\n    > by noon';
  await paste(app, all, `<ul data-swanflowy="${all.length}"><li><b>Plans</b><ul><li>☑ Pay <time>Sat, Jan 5, 2030</time><br>by noon</li></ul></li></ul>`);
  await expect(bullet(app, 'Plans').locator('> .line')).toHaveClass(/kind-h1/);
  await expect(bullet(app, 'Pay').getByRole('checkbox')).toBeChecked();
  await expect(bullet(app, 'Pay').locator('.date')).toBeVisible();
  await expect(bullet(app, 'Pay').locator('[data-field=note]')).toHaveText('by noon');
});

test('all of a long page is selected, also what is not drawn yet', async ({ app, server }) => {
  const o = new Outline();
  o.run(addTo(o, ROOT, Array.from({ length: 400 }, (_, i) => ({ text: `Line ${i}.`, children: [] }))).drafts);
  await exchange(o, app, server);
  await app.reload();
  // Not with `bullet`: looking for one among so many takes long.
  const rows = app.locator('.rows > .row');
  await rows.first().locator('.text').click();
  for (let i = 0; i < 3; i++) await app.keyboard.press('ControlOrMeta+a');
  await expect(rows.nth(1)).toHaveClass(/selected/);
  expect(await rows.count()).toBeLessThan(400);
  // It can be made smaller right away.
  await app.keyboard.press('Shift+ArrowDown');
  await expect(rows.first()).not.toHaveClass(/selected/);
  await app.keyboard.press('Delete');
  await expectOutline(app, 'Line 0.');
});

test('with a box open, keys are for the box and not for the bullets selected behind it', async ({ app }) => {
  const same = `
    A
    B
    C
  `;
  await write(app, same);
  const select = async () => {
    await caretIn(app, 'B');
    await app.keyboard.press('Escape');
  };
  await select();
  await app.keyboard.press('ControlOrMeta+j');
  const box = app.getByRole('dialog');
  await app.keyboard.type('call');
  await app.keyboard.press('ControlOrMeta+z');
  await expect(box.getByRole('textbox')).not.toHaveValue('call');
  for (let i = 0; i < 3; i++) await app.keyboard.press('Tab');
  await app.keyboard.press('Delete');
  await expect(box.locator(':focus')).toBeVisible();
  await box.getByRole('textbox').press('Escape');
  await expect(app.locator('.row.selected')).toHaveCount(1);
  await bullet(app, 'B').locator('.bullet').first().click({ button: 'right' });
  await app.locator('[data-command=date]').click();
  await box.locator('select').focus();
  // On a Mac the arrow opens the list. The first letter chooses there too.
  await app.keyboard.press(isMac ? 'e' : 'ArrowDown');
  await expect(box.locator('select')).not.toHaveValue('');
  await app.keyboard.press('Escape');
  await expect.poll(async () => (await outlineOf(app)).map((l) => l.replace('> ', ''))).toEqual(['A', 'B', 'C']);
});

for (const way of ['keys', 'menu']) test(`copy bullets with the ${way} and paste them elsewhere`, async ({ app }) => {
  await write(app, `
    A
      A1
        A2
    B
  `);
  await caretIn(app, 'A');
  await app.keyboard.press('Escape');
  if (way === 'keys') await app.keyboard.press('ControlOrMeta+c');
  else {
    // For what is selected, it is there at first sight.
    await bullet(app, 'A').locator('> .line .more').click();
    await app.getByRole('menuitem', { name: 'Copy' }).click();
  }
  await expect(app.locator('.toast')).toContainText('Copied');
  await app.keyboard.press('Escape');
  await caretIn(app, 'B');
  await app.keyboard.press('Enter');
  await app.keyboard.press('ControlOrMeta+v');
  await expectOutline(app, `
    A
      A1
        A2
    B
    A
      A1
        A2
  `);
});

test('paste into the middle of a bullet, and a link over a word', async ({ app }) => {
  await write(app, 'Hello world');
  await caretIn(app, 'Hello', 5);
  await paste(app, ' big');
  expect(await outlineOf(app)).toEqual(['Hello big world']);
  await app.keyboard.press('Shift+ArrowLeft');
  await app.keyboard.press('Shift+ArrowLeft');
  await app.keyboard.press('Shift+ArrowLeft');
  await paste(app, 'https://example.org/a');
  expect(await outlineOf(app)).toEqual(['Hello [big](https://example.org/a) world']);
});

test('several lines take the place of the selected words, in one step', async ({ app }) => {
  await write(app, 'buy XXX today\nend');
  const select = async (text: string, from: number, n: number) => {
    await caretIn(app, text, from);
    for (let i = 0; i < n; i++) await app.keyboard.press('Shift+ArrowRight');
  };
  await select('buy', 4, 3);
  await paste(app, '- milk\n  - fresh\n- eggs');
  await expectOutline(app, `
    buy
    milk
      fresh
    eggs
    today
    end
  `);
  expect(await focusedText(app)).toBe('eggs|');
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, 'buy XXX today\nend');
  // The beginning, the end, and all of it.
  await select('buy', 0, 8);
  await paste(app, 'a\nb');
  await expectOutline(app, 'a\nb\ntoday\nend');
  await select('today', 2, 3);
  await paste(app, 'c\nd');
  await expectOutline(app, 'a\nb\nto\nc\nd\nend');
  await caretIn(app, 'to');
  await app.keyboard.press('ControlOrMeta+a');
  await paste(app, 'e\nf');
  await expectOutline(app, 'a\nb\ne\nf\nc\nd\nend');
  // With nothing selected, a bullet stays whole.
  await caretIn(app, 'end', 1);
  await paste(app, 'g\nh');
  await expectOutline(app, 'a\nb\ne\nf\nc\nd\nend\ng\nh');
  // One with others inside can't go, and does not become empty either.
  await caretIn(app, 'h');
  await app.keyboard.press('Tab');
  await caretIn(app, 'g');
  await app.keyboard.press('ControlOrMeta+a');
  await paste(app, 'i\nj');
  await expect.poll(async () => (await outlineOf(app)).slice(-4)).toEqual(['g', '  i', '  j', '  h']);
});

test('where a bullet is mirrored it keeps the words that lines take the place of', async ({ app }) => {
  await write(app, 'one\nend');
  await caretIn(app, 'end');
  await app.keyboard.press('Enter');
  await app.keyboard.type('((on');
  await app.keyboard.press('Enter');
  await expectOutline(app, 'one\nend\n~ one');
  await caretIn(app, 'one');
  await app.keyboard.press('ControlOrMeta+a');
  await paste(app, 'new\nlines');
  await expectOutline(app, 'new\nlines\nend\none');
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, 'one\nend\n~ one');
});

test('a bullet that is cut and pasted is still the same one: links to it, mirrors of it', async ({ app }) => {
  await write(app, `
    target
      inside
    other
    list
      in it
  `);
  const press = async (...keys: string[]) => { for (const key of keys) await app.keyboard.press(key); };
  const cut = async (text: string) => { await caretIn(app, text); await press('Escape', 'ControlOrMeta+x'); };
  await caretIn(app, 'other');
  await app.keyboard.type(' [[targ');
  await press('Enter');
  await app.keyboard.type(' ((insid');
  await press('Enter');
  const follow = async (title: string) => {
    await press('Escape', 'Escape');
    await app.locator('.link').first().click();
    await expect(app.locator('.title .text')).toHaveText(title);
    await app.goBack();
    await expect(bullet(app, 'other')).toBeVisible();
  };
  await follow('target');
  const link = await bullet(app, 'other').locator('.text').textContent();

  await cut('target');
  await caretIn(app, 'in it');
  await press('ControlOrMeta+v');
  await expectOutline(app, `
    ${link}
    ~ inside
    list
      in it
      target
        inside
  `);
  await follow('target');
  await caretIn(app, 'in it');
  await press('ArrowDown', 'ArrowDown', 'End');
  await app.keyboard.type('!');
  await expect(app.locator('.rows .text').filter({ hasText: 'inside!' })).toHaveCount(2);

  // A second time, they are new ones.
  await caretIn(app, 'list');
  await press('ControlOrMeta+v');
  await expect(app.locator('.rows .text').filter({ hasText: /^target$/ })).toHaveCount(2);
  await press('ControlOrMeta+z');
  await expect(app.locator('.rows .text').filter({ hasText: /^target$/ })).toHaveCount(1);
  await follow('target');

  // Taking back the pasting, then the cutting.
  await cut('in it');
  await caretIn(app, 'other');
  await press('ControlOrMeta+v');
  await expect.poll(async () => (await outlineOf(app)).includes('in it')).toBe(true);
  await press('ControlOrMeta+z');
  await expect.poll(async () => (await outlineOf(app)).filter((l) => l.includes('in it'))).toEqual([]);
  await press('ControlOrMeta+z');
  await expect.poll(async () => (await outlineOf(app)).filter((l) => l.includes('in it'))).toEqual(['  in it']);
});

test('what is cut and pasted over some of its own words elsewhere loses none of them', async ({ app }) => {
  await write(app, 'Blue stone\nfirst\nsecond');
  for (const name of ['first', 'second']) {
    await caretIn(app, name);
    await app.keyboard.press('Enter');
    await app.keyboard.type('((Blue');
    await app.keyboard.press('Enter');
  }
  await expectOutline(app, 'Blue stone\nfirst\n~ Blue stone\nsecond\n~ Blue stone');
  await caretIn(app, 'Blue stone');
  await app.keyboard.press('Escape');
  await app.keyboard.press('ControlOrMeta+x');
  await expectOutline(app, 'first\nBlue stone\nsecond\n~ Blue stone');
  await caretIn(app, 'second');
  await app.keyboard.press('ArrowDown');
  await app.keyboard.press('End');
  for (let i = 0; i < 5; i++) await app.keyboard.press('Shift+ArrowLeft');
  await app.keyboard.press('ControlOrMeta+v');
  await expectOutline(app, 'first\nBlue\nsecond\n~ Blue\nBlue stone');
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, 'first\nBlue stone\nsecond\n~ Blue stone');
  // Without a selection no word is touched, and it goes below.
  await app.keyboard.press('End');
  await app.keyboard.press('ControlOrMeta+v');
  await expectOutline(app, 'first\n~ Blue stone\nsecond\n~ Blue stone\nBlue stone');
});

test('lines that are pasted into the middle of a card become the next cards', async ({ app }) => {
  await write(app, `
    Board
      Column
        Left middle right
          inside
  `);
  await menu(app, 'Board', 'Show as board');
  await caretIn(app, 'Left', 5);
  for (let i = 0; i < 6; i++) await app.keyboard.press('Shift+ArrowRight');
  await paste(app, 'AAA\nBBB');
  await expect(app.locator('.card > .line .text, .card .line .text').first()).toHaveText('Left');
  await menu(app, 'Board', 'Show as list');
  await expectOutline(app, `
    Board
      Column
        Left
          inside
        AAA
        BBB
        right
  `);
});

test('a numbered list keeps its numbers, and goes on with the next one', async ({ app }) => {
  await write(app, 'Bread');
  await caretIn(app, 'Bread');
  await paste(app, 'Mix\nBake\nCool\nEat', `<ol><li>Mix<ul><li>well</li><li>slowly</li></ul></li><li>Bake</li></ol><p>Then:</p><ol start="3"><li>Cool</li><li>Eat</li></ol>
    <ol style="list-style: none"><li>Home</li><li>Shop</li></ol>`);
  await expectOutline(app, `
    Bread
    1. Mix
      well
      slowly
    2. Bake
    Then:
    3. Cool
    4. Eat
    Home
    Shop
  `);
  const press = async (...keys: string[]) => { for (const key of keys) await app.keyboard.press(key); };
  await caretIn(app, '4. Eat');
  await press('Enter');
  await app.keyboard.type('Wash up');
  await press('Enter');
  await expect.poll(() => focusedText(app)).toBe('6. |');
  // Enter once more ends it, also behind one more space.
  await press('Space', 'Enter');
  await app.keyboard.type('Rest');
  await expectOutline(app, `
    Bread
    1. Mix
      well
      slowly
    2. Bake
    Then:
    3. Cool
    4. Eat
    5. Wash up
    Rest
    Home
    Shop
  `);
  await caretIn(app, '3. Cool', 5);
  await press('Enter');
  await expect.poll(() => focusedText(app)).toBe('4. |ol');
  await press('ControlOrMeta+z');
  await expect(bullet(app, '3. Cool')).toBeVisible();
  // Inside, and after a heading, no list goes on.
  await caretIn(app, '1. Mix');
  await press('Enter');
  await expect.poll(() => focusedText(app)).toBe('|');
  await menu(app, '2. Bake', 'Heading 1');
  await caretIn(app, '2. Bake');
  await press('Enter');
  await expect.poll(() => focusedText(app)).toBe('|');
});

test('a real copy from a web page keeps its lists and links', async ({ app }) => {
  await write(app, 'Reading');
  const page = await app.context().newPage();
  await page.goto('about:blank');
  await page.setContent(`
    <h1>Tea</h1>
    <p>Dried leaves,   see <a href="https://example.org/Tea_(plant)">the <b>plant</b></a><sup><a href="#n1">[1]</a></sup>.</p>
    <h2><b>Kinds</b></h2>
    <ul><li>Green<ul><li><i>Sencha</i></li><li>Matcha, <code>5 g</code></li></ul></li><li><p>Black</p><p>with milk</p></li></ul>
    <script>window.x = 1</script>
    <h2>Sources</h2><a href="https://example.org/">example.org</a><br>next line`);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+c');
  await page.close();
  await caretIn(app, 'Reading');
  await app.keyboard.press('Enter');
  await app.evaluate(() => addEventListener('paste', (e) => { (globalThis as { copied?: string }).copied = e.clipboardData!.getData('text/plain'); }, { capture: true, once: true }));
  await app.keyboard.press('ControlOrMeta+v');
  const pasted = `
    Reading
    Tea
      Dried leaves, see [the plant](https://example.org/Tea_(plant)).
      Kinds
        Green
          *Sencha*
          Matcha, \`5 g\`
        Black
          with milk
      Sources
        https://example.org/
        next line`;
  await expectOutline(app, pasted);
  await expect(bullet(app, 'Kinds').locator('> .line')).toHaveClass(/kind-h2/);
  await expect(bullet(app, 'Sencha').locator('.m-i:not(.syn)')).toHaveText('Sencha');
  // As plain text, with Shift.
  await app.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => focusedText(app)).toBe('|');
  // Playwright does not know that key on a Mac.
  if (isMac) await paste(app, await app.evaluate(() => (globalThis as { copied?: string }).copied!));
  else await app.keyboard.press('ControlOrMeta+Shift+v');
  await expect(bullet(app, 'Dried')).toContainText('see the plant');
  await expect(app.locator('.outline a.link')).toHaveCount(0);
});

test('what other programs put on the clipboard', async ({ app }) => {
  await write(app, 'Start');
  await caretIn(app, 'Start');
  // Part of a line stays in the line.
  await paste(app, ' the plan ', ' <a href="https://example.org/plan">the plan</a> ');
  await app.keyboard.type('now');
  await expectOutline(app, 'Start [the plan](https://example.org/plan) now');
  /** Pastes in a new bullet below all others. */
  const add = async (text: string, html: string) => {
    await app.getByRole('button', { name: /^(Add bullet|Start writing)$/ }).click();
    await paste(app, text, html);
  };
  await add('https://example.org/x', '<a href="https://example.org/x">A title</a>');
  // A code editor: the colors say nothing.
  await add('if (a)\n  b()', '<div style="white-space: pre"><div><span style="color: red">if</span> (a)</div><div>  b()</div></div>');
  // Google Docs.
  await add('x\ny', `<b style="font-weight:normal;" id="docs-internal-guid-1"><p><span style="font-weight:700">To</span><span> do</span></p>
    <ul><li role="checkbox" aria-checked="true"><p><span>one</span></p></li><ul><li><p><span style="text-decoration:line-through">deeper</span></p></li></ul><li><p><span>two</span></p></li></ul></b>`);
  // A table stays one. An address that a link should not lead to is left out.
  await add('a\tb\nc\td', '<table><tr><td>a</td><td><a href="javascript:alert(1)">b</a></td></tr><tr><td>c</td><td><div>d</div></td></tr></table>');
  await expect(app.locator('.cell .text')).toHaveText(['a', 'b', 'c', 'd']);
  await expect(app.locator('.cell a.link')).toHaveCount(0);
  await add('one\n  two', '<pre>one\n  two\n</pre>');
  await expect(bullet(app, 'one\n  two').locator('> .line')).toHaveClass(/kind-code/);
  expect(await outlineOf(app)).toEqual([
    'Start [the plan](https://example.org/plan) now', 'https://example.org/x', 'if (a)', '  b()', '**To** do', 'x one', '  ~~deeper~~', 'two', '', 'one\n  two',
  ]);
});

test('formatting keys', async ({ app }) => {
  await write(app, 'make this bold');
  await caretIn(app, 'make', 10);
  for (let i = 0; i < 4; i++) await app.keyboard.press('Shift+ArrowRight');
  await app.keyboard.press('ControlOrMeta+b');
  expect(await outlineOf(app)).toEqual(['make this **bold**']);
  await app.keyboard.press('Escape');
  await expect(bullet(app, 'make').locator('.m-b:not(.syn)')).toHaveText('bold');
  await expect(bullet(app, 'make').locator('.syn').first()).toBeHidden();
});

test('complete, and hide what is completed', async ({ app }) => {
  await write(app, `
    A
    B
      B1
    C
  `);
  await caretIn(app, 'B');
  await app.keyboard.press('ControlOrMeta+Enter');
  await expectOutline(app, `
    A
    x B
      B1
    C
  `);
  await app.keyboard.press('ControlOrMeta+Shift+o');
  await expectOutline(app, `
    A
    C
  `);
  // Moving past hidden bullets works as it looks.
  await caretIn(app, 'C');
  await app.keyboard.press('Alt+Shift+ArrowUp');
  await expectOutline(app, `
    C
    A
  `);
  // Changing visibility has no undo of its own.
  await app.keyboard.press('ControlOrMeta+Shift+o');
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, `
    A
    x B
      B1
    C
  `);
});

for (const line of ['Keep it / remove', 'Call mum yes / no', 'Gate 3 /']) {
  test(`a slash stays in the sentence on Enter: ${line}`, async ({ app }) => {
    await write(app, line);
    await app.keyboard.press('Enter');
    expect(await outlineOf(app)).toEqual([line, '']);
  });
}

test('after a bare slash an arrow chooses Complete, and Undo brings back the slash', async ({ app }) => {
  await write(app, 'Gate 3 /');
  await app.keyboard.press('ArrowDown');
  await app.keyboard.press('Enter');
  await expectOutline(app, 'x Gate 3');
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, 'Gate 3 /');
});

test('one Undo returns all the words after a slash command, and one Redo repeats it', async ({ app }) => {
  await write(app, 'Keep it /remove');
  await app.keyboard.press('Enter');
  await expect(bullet(app, 'Keep it')).toHaveCount(0);
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, 'Keep it /remove');
  await app.keyboard.press('ControlOrMeta+Shift+z');
  await expect(bullet(app, 'Keep it')).toHaveCount(0);
});

for (const command of ['/move', '/mirror', '/date']) {
  test(`one Undo after choosing a place or date restores ${command}`, async ({ app }) => {
    await write(app, 'Call Ana\nWork');
    await caretIn(app, 'Call Ana');
    await app.keyboard.type(' ' + command);
    await app.keyboard.press('Enter');
    if (command === '/date') {
      await app.getByRole('dialog', { name: 'Date' }).getByRole('button', { name: /^Tomorrow/ }).click();
      await expect(bullet(app, 'Call Ana').locator('.date')).toHaveCount(1);
    } else {
      await app.getByRole('dialog').getByRole('combobox').fill('Work');
      await app.keyboard.press('Enter');
      await expectOutline(app, command === '/move' ? 'Work\n  Call Ana' : 'Call Ana\nWork\n  ~ Call Ana');
    }
    const changed = await outlineOf(app);
    await app.keyboard.press('ControlOrMeta+z');
    await expectOutline(app, `Call Ana ${command}\nWork`);
    await app.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(() => outlineOf(app)).toEqual(changed);
  });
}

withFiles('one Undo after choosing files restores /file', async ({ app }) => {
  await write(app, 'Plan /file');
  const files = ['a.txt', 'b.txt'].map((name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(name) }));
  await choose(app, () => app.getByRole('option', { name: /Attach file/ }).click(), files);
  await expect(app.locator('.attachment')).toHaveCount(2);
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, 'Plan /file');
  await expect(app.locator('.attachment')).toHaveCount(0);
  await app.keyboard.press('ControlOrMeta+Shift+z');
  await expectOutline(app, 'Plan');
  await expect(app.locator('.attachment')).toHaveCount(2);
});

test('to-dos, headings and the / list', async ({ app }) => {
  await write(app, 'Plan');
  await app.keyboard.type(' /todo');
  await app.keyboard.press('Enter');
  await expect(bullet(app, 'Plan').getByRole('checkbox')).toBeVisible();
  expect((await outlineOf(app))[0]!.trim()).toBe('Plan');
  await bullet(app, 'Plan').getByRole('checkbox').click();
  await expect(bullet(app, 'Plan').getByRole('checkbox')).toBeChecked();
  await caretIn(app, 'Plan');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Next');
  await expect(bullet(app, 'Next').getByRole('checkbox')).not.toBeChecked();
});

test('nothing is lost when the page closes right after typing', async ({ app }) => {
  await app.getByRole('button', { name: /^(Add bullet|Start writing)$/ }).click();
  for (let i = 1; i <= 5; i++) {
    await app.keyboard.type(`Line ${i}`);
    await app.keyboard.press('Enter');
    await app.reload();
    await expect.poll(async () => (await outlineOf(app)).length).toBe(i + 1);
    await app.locator('.rows .text').last().click();
  }
  expect((await outlineOf(app)).slice(0, 5)).toEqual([1, 2, 3, 4, 5].map((i) => `Line ${i}`));
});

test('on a Mac: its own keys, and its own names for them', async ({ device }) => {
  const mac = await device();
  await mac.addInitScript(() => Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' }));
  await mac.reload();
  await write(mac, `
    A
    B
  `);
  await caretIn(mac, 'B');
  await mac.keyboard.press('Meta+Shift+ArrowUp');
  await expectOutline(mac, `
    B
    A
  `);
  await mac.keyboard.press('Meta+Enter');
  await expectOutline(mac, `
    x B
    A
  `);
  await bullet(mac, 'A').locator('.bullet').first().click({ button: 'right' });
  await mac.getByRole('menuitem', { name: 'More…' }).click();
  await expect(mac.locator('[data-command=duplicate] kbd')).toHaveText('⌘D');
  await expect(mac.locator('[data-command=delete] kbd')).toHaveText('⌘⇧⌫');
});

test('on a Mac: Option and an arrow stay in the text, and other keys go in and out of a bullet', async ({ device }) => {
  const mac = await device();
  await mac.addInitScript(() => Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' }));
  await mac.reload();
  await write(mac, `
    House paint
      Kitchen
  `);
  await caretIn(mac, 'House');
  await mac.keyboard.press('Alt+ArrowLeft');
  if (isMac) await expect.poll(() => focusedText(mac)).toBe('House |paint');
  await mac.keyboard.press('Alt+ArrowRight');
  await expect.poll(() => focusedText(mac)).toBe('House paint|');
  await expect(mac.locator('.title .text')).toHaveText('Notes');
  await mac.keyboard.press('Meta+.');
  await expect(mac.locator('.title .text')).toHaveText('House paint');
  // Not away from what is open on top.
  await mac.keyboard.press('Meta+/');
  await expect(mac.getByRole('dialog')).toBeFocused();
  await mac.keyboard.press('Meta+,');
  await expect(mac.getByRole('dialog')).toBeVisible();
  await mac.keyboard.press('Escape');
  await mac.keyboard.press('Meta+,');
  await expect(mac.locator('.title .text')).toHaveText('Notes');
  // A French keyboard has the period above another key.
  await caretIn(mac, 'House');
  await mac.evaluate(() => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: '.', metaKey: true, shiftKey: true, bubbles: true, cancelable: true })));
  await expect(mac.locator('.title .text')).toHaveText('House paint');
});

test('a date is a word, also while its bullet is edited', async ({ app, browserName }) => {
  await write(app, `
    Dentist @2030-01-03
    Call @2030-01-04 Ana
    Plain
  `);
  const raw = (text: string) => bullet(app, text).locator('.raw').first();
  // Writing goes on in front of a date at the end, and the date stays one.
  await caretIn(app, 'Dentist');
  await expect(raw('Dentist')).toBeHidden();
  await app.keyboard.press('End');
  await app.keyboard.type('at 5');
  await expect.poll(() => focusedText(app)).toBe('Dentist at 5| @2030-01-03');
  await expect(raw('Dentist')).toBeHidden();
  await app.keyboard.press('ArrowRight');
  await expect.poll(() => focusedText(app)).toBe('|Call @2030-01-04 Ana');
  await app.keyboard.press('ArrowLeft');
  await expect.poll(() => focusedText(app)).toBe('Dentist at 5| @2030-01-03');
  await app.keyboard.press('Enter');
  await app.keyboard.type('new');
  // Delete in front of it, or Backspace behind it, takes all of it away.
  await caretIn(app, 'Dentist');
  await app.keyboard.press('End');
  await app.keyboard.press('Delete');
  await caretIn(app, 'Call');
  await app.keyboard.press('Home');
  // Firefox also stops between a date and the space behind it.
  const across = browserName === 'firefox' ? 2 : 1;
  for (let i = 0; i < 5 + across; i++) await app.keyboard.press('ArrowRight');
  await expect.poll(() => focusedText(app)).toBe('Call @2030-01-04 |Ana');
  await app.keyboard.press('Shift+ArrowRight');
  await app.keyboard.type('B');
  for (let i = 0; i < 1 + across; i++) await app.keyboard.press('ArrowLeft');
  await app.keyboard.type('x');
  await expect.poll(() => outlineOf(app)).toEqual([expect.stringMatching(/^Dentist at 5 ?$/), 'new', 'Call x @2030-01-04 Bna', 'Plain']);
  await app.keyboard.press('Delete');
  await expect.poll(async () => (await outlineOf(app))[2]).toBe('Call x Bna');
  await app.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await outlineOf(app))[2]).toBe('Call x @2030-01-04 Bna');
  // All of the text is with its date.
  await app.keyboard.press('ControlOrMeta+a');
  await app.keyboard.type('Call Jo');
  await expect.poll(async () => (await outlineOf(app))[2]).toBe('Call Jo');
  // Typed by hand, it is shown as it is written until the caret leaves it.
  await caretIn(app, 'Plain');
  await app.keyboard.press('End');
  await app.keyboard.type(' @2030-01-05');
  await expect(raw('Plain')).toBeVisible();
  await app.keyboard.type(' 09:00');
  await expect(raw('Plain')).toHaveText('@2030-01-05 09:00');
  await app.keyboard.type(' more');
  await expect(raw('Plain')).toBeHidden();
  await app.keyboard.press('Enter');
  await expect.poll(async () => (await outlineOf(app)).slice(3)).toEqual(['Plain @2030-01-05 09:00 more', '']);
});

test('a bullet with a date is called by it in words, and a link to it leaves the date out', async ({ app }) => {
  await write(app, `
    Dentist @2031-01-03
    See
  `);
  await app.keyboard.press('ControlOrMeta+k');
  await app.keyboard.type('dentist');
  await expect(app.locator('.results')).toContainText('Dentist Fri, Jan 3, 2031');
  await app.keyboard.press('Escape');
  await caretIn(app, 'See');
  await app.keyboard.press('End');
  await app.keyboard.type(' [[dent');
  await app.keyboard.press('Enter');
  await expect.poll(async () => (await outlineOf(app))[1]).toMatch(/^See \[Dentist\]\(/);
  await menu(app, 'Dentist', 'Delete');
  await app.locator('aside').getByRole('link', { name: 'Trash' }).click();
  await expect(app.locator('main')).toContainText('Dentist Fri, Jan 3, 2031');
});

test('at midnight the page begins again, and the writing goes on', async ({ app }) => {
  test.slow(); // WebKit on GitHub took 15 to 30 seconds for it.
  await app.clock.install({ time: new Date(new Date().setHours(23, 58, 30, 0)) });
  await app.reload();
  const all = Array.from({ length: 200 }, (_, i) => `Line ${i}`);
  all[180] += ` @${formatDate(new Date())}`;
  await write(app, all.join('\n'));
  await caretIn(app, 'Line 180', 8);
  await app.keyboard.type(' late');
  const date = bullet(app, 'Line 180').locator('.date');
  await expect(date).toHaveAttribute('data-label', 'Today');
  const place = () => app.evaluate(() => Math.round(document.activeElement!.getBoundingClientRect().top));
  const before = await place();
  // Within a minute after it.
  await app.clock.fastForward('01:00');
  await app.clock.fastForward('01:00');
  await app.keyboard.type(' at night');
  await expect(bullet(app, 'Line 180')).toContainText('Line 180 late at night');
  expect(await place()).toBe(before);
  await app.keyboard.press('Escape');
  await expect(date).toHaveAttribute('data-label', 'Yesterday');
});

test('a list of suggestions never puts its choice where the text has changed meanwhile', async ({ app, device }) => {
  await write(app, `
    Plan #planning
    Call Bob tomorrow
  `);
  const list = app.getByRole('listbox', { name: 'Suggestions' });
  await synced(app);
  const other = await device();
  await caretIn(app, 'Call Bob', 4);
  await app.keyboard.type(' #pl');
  await expect(list).toBeVisible();
  // Another device writes in front of it.
  await expect.poll(() => outlineOf(other)).toContain('Call #pl Bob tomorrow');
  await caretIn(other, 'Call #pl', 0);
  await other.keyboard.type('URGENT ');
  await expect(bullet(app, 'URGENT Call #pl Bob tomorrow')).toBeVisible();
  await expect(list).toHaveCount(0);
  await app.keyboard.press('Tab');
  await expect.poll(() => outlineOf(app)).toEqual(['Plan #planning', '  URGENT Call #pl Bob tomorrow']);

  await caretIn(app, 'Plan', 4);
  await app.keyboard.type(' #pl');
  await expect(list).toBeVisible();
  await app.keyboard.press('ControlOrMeta+z');
  await expect(bullet(app, 'Plan #planning')).toBeVisible();
  await app.keyboard.press('Enter');
  expect((await outlineOf(app)).join('').replace(/ /g, '')).toBe('Plan#planningURGENTCall#plBobtomorrow');
});

test('a list of suggestions is over once the caret is somewhere else', async ({ app }) => {
  await write(app, 'Plan #planning');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Ask #pl');
  const list = app.getByRole('listbox', { name: 'Suggestions' });
  await expect(list).toBeVisible();
  await caretIn(app, 'Ask', 0);
  await expect(list).toHaveCount(0);
  await app.keyboard.press('Enter');
  expect(await outlineOf(app)).toEqual(['Plan #planning', '', 'Ask #pl']);
});
