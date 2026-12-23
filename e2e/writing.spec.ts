import { bullet, caretIn, expect, expectOutline, focusedText, outlineOf, paste, test, write } from './fixtures.ts';

test('type an outline with the keyboard only', async ({ app }) => {
  await app.getByRole('button', { name: 'Add bullet' }).click();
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
  await app.getByRole('button', { name: 'Add bullet' }).click();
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
  await app.keyboard.press('Shift+Tab');
  await expectOutline(app, `
    A
    B
      B1
    C
  `);
  await app.keyboard.press('Alt+Shift+ArrowUp');
  await expectOutline(app, `
    A
    C
    B
      B1
  `);
  expect(await focusedText(app)).toBe('C|');
});

test('undo and redo', async ({ app }) => {
  await write(app, `
    A
    B
      B1
  `);
  await caretIn(app, 'A');
  await app.keyboard.type(' more words');
  await app.keyboard.press('Control+Shift+Backspace');
  await expectOutline(app, `
    B
      B1
  `);
  await app.keyboard.press('Control+z');
  await expectOutline(app, `
    A more words
    B
      B1
  `);
  await app.keyboard.press('Control+z');
  await expectOutline(app, `
    A
    B
      B1
  `);
  await app.keyboard.press('Control+Shift+z');
  await expectOutline(app, `
    A more words
    B
      B1
  `);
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
  await app.keyboard.press('Control+Enter');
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
  await app.keyboard.press('Control+j');
  const box = app.getByRole('dialog');
  await app.keyboard.type('call');
  await app.keyboard.press('Control+z');
  await expect(box.getByRole('textbox')).not.toHaveValue('call');
  for (let i = 0; i < 3; i++) await app.keyboard.press('Tab');
  await app.keyboard.press('Delete');
  await expect(box.locator(':focus')).toBeVisible();
  await box.getByRole('textbox').press('Escape');
  await expect(app.locator('.row.selected')).toHaveCount(1);
  await bullet(app, 'B').locator('.bullet').first().click({ button: 'right' });
  await app.locator('[data-command=date]').click();
  await box.locator('select').focus();
  await app.keyboard.press('ArrowDown');
  await expect(box.locator('select')).not.toHaveValue('');
  await app.keyboard.press('Escape');
  await expect.poll(async () => (await outlineOf(app)).map((l) => l.replace('> ', ''))).toEqual(['A', 'B', 'C']);
});

test('copy bullets and paste them elsewhere', async ({ app }) => {
  await write(app, `
    A
      A1
        A2
    B
  `);
  await caretIn(app, 'A');
  await app.keyboard.press('Escape');
  await app.keyboard.press('Control+c');
  await expect(app.locator('.toast')).toContainText('Copied');
  await app.keyboard.press('Escape');
  await caretIn(app, 'B');
  await app.keyboard.press('Enter');
  await app.keyboard.press('Control+v');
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

test('formatting keys', async ({ app }) => {
  await write(app, 'make this bold');
  await caretIn(app, 'make', 10);
  for (let i = 0; i < 4; i++) await app.keyboard.press('Shift+ArrowRight');
  await app.keyboard.press('Control+b');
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
  await app.keyboard.press('Control+Enter');
  await expectOutline(app, `
    A
    x B
      B1
    C
  `);
  await app.getByLabel('Show completed').uncheck();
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
  await app.getByRole('button', { name: 'Add bullet' }).click();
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
  await expect(mac.locator('[data-command=duplicate] kbd')).toHaveText('⌘D');
  await expect(mac.locator('[data-command=delete] kbd')).toHaveText('⌘⇧⌫');
});
