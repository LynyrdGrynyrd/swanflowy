import { parseDue } from '@swanflowy/core';
import { attach, bullet, caretIn, choose, expect, expectOutline, focusedText, isMac, menu, outlineOf, paste, synced, test, withFiles, write } from './fixtures.ts';

test('line marks change a plain bullet and Undo gives back the marks', async ({ app }) => {
  await write(app, 'Keep this\nNext');
  for (const [mark, kind] of [['# ', 'h1'], ['## ', 'h2'], ['### ', 'h3'], ['> ', 'quote'], ['```', 'code']] as const) {
    await caretIn(app, 'Keep', 0);
    await app.keyboard.type(mark);
    const line = bullet(app, 'Keep').locator('> .line');
    await expect(line).toHaveClass(new RegExp('kind-' + kind));
    expect(await focusedText(app)).toBe('|Keep this');
    await app.keyboard.press('ControlOrMeta+z');
    await expect(line).toHaveClass(/kind-bullet/);
    expect(await focusedText(app)).toBe(mark + '|Keep this');
    await app.keyboard.press('ControlOrMeta+z');
    await expectOutline(app, 'Keep this\nNext');
  }
  await caretIn(app, 'Keep');
  await app.keyboard.type(' # not a heading');
  await expectOutline(app, 'Keep this # not a heading\nNext');
  await app.keyboard.press('Enter');
  await app.keyboard.type('# A title');
  await expect(bullet(app, 'A title').locator('> .line')).toHaveClass(/kind-h1/);
  expect(await focusedText(app)).toBe('A title|');
});

test('marks typed over a selection keep its words and undo in one step', async ({ app }) => {
  await write(app, 'A word here');
  for (const mark of ['**', '*', '`', '==', '~~', '(']) {
    await caretIn(app, 'word', 2);
    for (let i = 0; i < 4; i++) await app.keyboard.press('Shift+ArrowRight');
    await app.keyboard.type(mark);
    const wrapped = mark + 'word' + (mark === '(' ? ')' : mark);
    expect(await focusedText(app)).toBe('A ' + wrapped + '| here');
    await app.keyboard.press('ControlOrMeta+z');
    await expectOutline(app, 'A word here');
  }
  await caretIn(app, 'word');
  await app.keyboard.press('Shift+Enter');
  await app.keyboard.type('In a note');
  await app.keyboard.press('ControlOrMeta+a');
  await app.keyboard.type('**');
  expect(await focusedText(app)).toBe('**In a note**|');
});

test('selected words open the bullet list with two brackets and survive Undo', async ({ app }) => {
  await write(app, 'Train times\nSee Train.');
  await caretIn(app, 'See', 4);
  for (let i = 0; i < 5; i++) await app.keyboard.press('Shift+ArrowRight');
  await app.keyboard.type('[[');
  await expect(app.getByRole('option', { name: /Train times/ })).toBeVisible();
  await app.keyboard.press('Enter');
  await expect.poll(async () => (await outlineOf(app))[1]).toMatch(/^See \[Train times\]\(#\/[^)]+\)\.$/);
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, 'Train times\nSee Train.');
});

test('linking all the words leaves the reminder in place', async ({ app }) => {
  const source = 'Trip\nCall Ana @2030-03-02 09:00';
  await write(app, source);
  const line = bullet(app, 'Call Ana');
  for (const shortcut of ['ControlOrMeta+k', '[[']) {
    await caretIn(app, 'Call Ana');
    await app.keyboard.press('ControlOrMeta+a');
    if (shortcut === '[[') {
      await app.keyboard.type('[[');
      await expect(app.getByRole('option', { name: /New page “Call Ana”/ })).toBeVisible();
      await app.keyboard.press('Enter');
    } else {
      await app.keyboard.press(shortcut);
      const picker = app.getByRole('combobox', { name: 'Link to…' });
      await picker.fill('Trip');
      await picker.press('Enter');
    }
    await expect(line.locator('.date')).toHaveAttribute('data-date', '2030-03-02 09:00');
    await expect.poll(async () => (await outlineOf(app))[1]).toMatch(/^\[Call Ana\]\(#\/[^)]+\) @2030-03-02 09:00$/);
    await app.keyboard.press('ControlOrMeta+z');
    await expectOutline(app, source);
  }
});

test('linking part of a link changes its address in one Undo', async ({ app }) => {
  const source = 'Read [more here](https://example.org/old) first';
  await write(app, source);
  await caretIn(app, 'Read', 7);
  await app.keyboard.press('Shift+ArrowRight');
  await app.keyboard.press('ControlOrMeta+k');
  const picker = app.getByRole('combobox', { name: 'Link to…' });
  await picker.fill('https://example.org/new');
  await picker.press('Enter');
  await expectOutline(app, source.replace('/old', '/new'));
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, source);
});

test('Ctrl K links the selected words to a web address or a bullet, otherwise it goes to a page', async ({ app }) => {
  await write(app, 'Itinerary\nSee details here');
  const k = app.keyboard;
  for (const target of ['https://example.org/trip', 'Itinerary']) {
    await caretIn(app, 'See', 4);
    for (let i = 0; i < 7; i++) await k.press('Shift+ArrowRight');
    await k.press('ControlOrMeta+k');
    const field = app.getByRole('combobox', { name: 'Link to…' });
    await expect(field).toBeFocused();
    await field.fill(target);
    await k.press('Enter');
    const address = target === 'Itinerary' ? await bullet(app, 'Itinerary').locator('.bullet').getAttribute('href') : target;
    await expectOutline(app, 'Itinerary\nSee [details](' + address + ') here');
    await k.press('ControlOrMeta+z');
    await expectOutline(app, 'Itinerary\nSee details here');
  }
  await caretIn(app, 'See');
  await k.press('ControlOrMeta+k');
  await expect(app.getByRole('combobox', { name: 'Go to…' })).toBeFocused();
});

test('the link picker leaves a selection alone after another device edits the same line', async ({ app, device }) => {
  await write(app, 'Ticket');
  await synced(app);
  const other = await device();
  await caretIn(app, 'Ticket');
  await app.keyboard.press('ControlOrMeta+a');
  await app.keyboard.press('ControlOrMeta+k');
  const field = app.getByRole('combobox', { name: 'Link to…' });
  await field.fill('https://example.org/');
  await caretIn(other, 'Ticket', 0);
  await other.keyboard.type('Buy ');
  await expectOutline(app, 'Buy Ticket');
  await field.press('Enter');
  await expect(field).toBeHidden();
  await expectOutline(app, 'Buy Ticket');
});

test('one pasted heading or to-do gets its kind only in an empty bullet, with one Undo', async ({ app }) => {
  await app.getByRole('button', { name: 'Start writing' }).click();
  const row = app.locator('.rows .row');
  const key = await row.getAttribute('data-key');
  const line = row.locator('.line');
  for (const [text, kind, words, html] of [
    ['# One heading', 'h1', 'One heading'],
    ['- [ ] Call', 'todo', 'Call'],
    ['From a page', 'h2', 'From a page', '<h2>From a page</h2>'],
  ] as const) {
    await paste(app, text, html);
    await expect(line).toHaveClass(new RegExp('kind-' + kind));
    if (kind === 'todo') await expect(line.getByRole('checkbox')).not.toBeChecked();
    await expect(row).toHaveAttribute('data-key', key!);
    await expect.poll(() => focusedText(app)).toBe(words + '|');
    await app.keyboard.press('ControlOrMeta+z');
    await expect(line).toHaveClass(/kind-bullet/);
    await expect(line.locator('.text')).toHaveText('');
  }
  await app.keyboard.type('Literal ');
  await paste(app, '# One heading');
  await expect(line.locator('.text')).toHaveText('Literal # One heading');
  await expect(line).toHaveClass(/kind-bullet/);
});

test('an unchecked to-do reopens a completed empty bullet and keeps its note', async ({ app }) => {
  await app.getByRole('button', { name: 'Start writing' }).click();
  const line = app.locator('.rows .line');
  await app.keyboard.press('Shift+Enter');
  await paste(app, '- [ ] Keep this note');
  await app.keyboard.press('Shift+Enter');
  await app.keyboard.press('ControlOrMeta+Enter');
  await expect(line).toHaveClass(/done/);
  await paste(app, 'Ordinary text');
  await expect(line).toHaveClass(/done/);
  await expect(line.locator('.text')).toHaveText('Ordinary text');
  await app.keyboard.press('ControlOrMeta+z');
  await paste(app, '- [ ] Call');
  await expect(line.getByRole('checkbox', { name: 'Call' })).toHaveAttribute('aria-checked', 'false');
  await expect(line.locator('.note')).toHaveText('- [ ] Keep this note');
  await app.keyboard.press('ControlOrMeta+z');
  await expect(line).toHaveClass(/done kind-bullet/);
  await expect(line.locator('.text')).toHaveText('');
  await expect(line.locator('.note')).toHaveText('- [ ] Keep this note');
});

test('paste as plain text leaves marks alone on one line or several', async ({ app }) => {
  await app.getByRole('button', { name: 'Start writing' }).click();
  const text = app.locator('.rows .text');
  for (const lines of [['# One heading'], ['# One heading', '- [ ] Call']]) {
    await text.dispatchEvent('keydown', { key: 'V', ctrlKey: !isMac, metaKey: isMac, shiftKey: true });
    await paste(app, lines.join('\n'));
    await expect(text).toHaveText(lines);
    await app.keyboard.press('ControlOrMeta+z');
    await expect(text).toHaveText('');
    await expect(text).toBeFocused();
  }
  await paste(app, '# One heading');
  await expect(text).toHaveText('One heading');
});

test('changing the kind of several bullets leaves their children alone and undoes together', async ({ app }) => {
  await app.getByRole('button', { name: 'Start writing' }).click();
  await paste(app, '> Pack\n  Shoes\nRead\nRest');
  await caretIn(app, 'Pack');
  await app.keyboard.press('Escape');
  await app.keyboard.press('Shift+ArrowDown');
  await expect(app.locator('.selected .text')).toHaveText(['Pack', 'Read']);
  await bullet(app, 'Pack').locator('> .line .more').click();
  const kinds = app.getByRole('group', { name: 'Kind' });
  for (const name of ['To-do', 'Idea', 'Heading 1', 'Quote']) {
    await expect(kinds.getByRole('menuitemradio', { name })).toBeVisible();
  }
  await expect(kinds.getByRole('menuitemradio', { checked: true })).toHaveCount(0);
  await kinds.getByRole('menuitemradio', { name: 'Heading 1' }).click();
  const headings = app.locator('.kind-h1 .text');
  await expect(headings).toHaveText(['Pack', 'Read']);
  await app.keyboard.press('ControlOrMeta+z');
  await expect(app.locator('.kind-quote .text')).toHaveText('Pack');
  await expect(app.locator('.kind-bullet .text')).toHaveText(['Shoes', 'Read', 'Rest']);
});

test('a misspelling after [[ offers the existing bullet before making a new page', async ({ app }) => {
  await write(app, 'Vacation planning\nSee');
  await caretIn(app, 'See');
  await app.keyboard.type(' [[vacaton');
  const options = app.getByRole('option');
  await expect(options.first()).toContainText('Vacation planning');
  await expect(options.nth(1)).toContainText('New page “vacaton”');
  await app.keyboard.press('Enter');
  await expect.poll(async () => (await outlineOf(app))[1]).toMatch(/^See \[Vacation planning\]\(/);
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, 'Vacation planning\nSee [[vacaton');
});

withFiles('[[ corrects a word even if a note or a filename has the same typo', async ({ app }) => {
  await write(app, 'Vacation planning\nReceipt\nSee');
  await caretIn(app, 'Receipt');
  await app.keyboard.press('Shift+Enter');
  await app.keyboard.type('vacaton');
  await attach(app, 'Receipt', [{ name: 'vacaton.txt', mimeType: 'text/plain', buffer: Buffer.from('Gate 2') }]);
  await expect(app.locator('.attachment')).toHaveCount(1);
  await caretIn(app, 'See');
  await app.keyboard.type(' [[vacaton');
  await expect(app.getByRole('option').first()).toContainText('Vacation planning');
});

test('a note offers no mirror and only the slash commands that fit it', async ({ app }) => {
  await write(app, 'Source\nPlan');
  await caretIn(app, 'Plan');
  await app.keyboard.press('Shift+Enter');
  await app.keyboard.type('((sou');
  await expectOutline(app, 'Source\nPlan | ((sou');
  await expect(app.getByRole('listbox')).toHaveCount(0);
  await app.keyboard.press('Enter');
  await app.keyboard.type('/');
  await expect(app.getByRole('option').locator('span')).toHaveText(['Date or reminder…', 'Attach file…', 'Time']);
  await app.keyboard.type('date');
  await app.keyboard.press('Enter');
  await app.getByRole('dialog', { name: 'Date' }).getByRole('button', { name: /^Tomorrow/ }).click();
  await expect(bullet(app, 'Plan').locator('.note .date')).toHaveCount(1);
  await app.keyboard.press('ControlOrMeta+z');
  expect(await outlineOf(app)).toEqual(['Source', 'Plan | ((sou\n/date']);
});

withFiles('a note can attach a file with one Undo', async ({ app }) => {
  await write(app, 'Plan');
  await app.keyboard.press('Shift+Enter');
  await app.keyboard.type('See /attach');
  const option = app.getByRole('option', { name: /Attach file/ });
  await expect(option).toBeVisible();
  await choose(app, () => option.click(), [{ name: 'map.txt', mimeType: 'text/plain', buffer: Buffer.from('Gate 2') }]);
  await expect(app.locator('.attachment')).toHaveCount(1);
  await expectOutline(app, 'Plan | See');
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, 'Plan | See /attach');
  await expect(app.locator('.attachment')).toHaveCount(0);
});

for (const field of ['bullet', 'note']) {
  test('/time writes the local time as plain text in a ' + field, async ({ app }) => {
    await app.clock.setFixedTime(new Date('2031-05-06T14:07:00'));
    await write(app, 'Log');
    if (field === 'note') await app.keyboard.press('Shift+Enter');
    await app.keyboard.type(field === 'note' ? 'Reached /time ' : ' /time');
    const before = await outlineOf(app);
    await expect(app.getByRole('option').first()).toContainText('Time');
    await app.keyboard.press('Enter');
    expect((await focusedText(app))?.replace(/\s/g, ' ')).toBe((field === 'note' ? 'Reached' : 'Log') + ' 2:07 PM |');
    await expect(bullet(app, 'Log').locator('.date')).toHaveCount(0);
    await app.keyboard.press('ControlOrMeta+z');
    expect(await outlineOf(app)).toEqual(before);
  });
}

test('typing past an @ date keeps the sentence and one Undo brings back the word', async ({ app }) => {
  await app.getByRole('button', { name: /^(Add bullet|Start writing)$/ }).click();
  await app.keyboard.type('[] Call Ana @friday ');
  const line = bullet(app, 'Call Ana').locator('> .line');
  const friday = parseDue('friday')!;
  await expect(line).toHaveClass(/kind-todo/);
  await expect(line.locator('.date')).toHaveAttribute('data-date', friday);
  await app.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => focusedText(app)).toBe('Call Ana @friday |');
  await app.keyboard.press('ControlOrMeta+Shift+z');
  await app.keyboard.type('about the car');
  await expect.poll(() => focusedText(app)).toBe(`Call Ana @${friday} about the car|`);
  await app.reload();
  await expectOutline(app, `Call Ana @${friday} about the car`);
});

test('automatic dates leave code, tags and the words after a date alone', async ({ app }) => {
  await write(app, 'Names #Friday @Saturday\nSample\nAsk');
  await menu(app, 'Sample', 'Code');
  await caretIn(app, 'Sample');
  await app.keyboard.type(' @tomorrow here');
  await caretIn(app, 'Ask');
  await app.keyboard.type(' @friday and @saturday about `go @today now` @monday please');
  await expectOutline(app, 'Names #Friday @Saturday\nSample @tomorrow here\nAsk @friday and @saturday about `go @today now` @' + parseDue('monday') + ' please');
});

test.extend({ webkitProfile: 'routes' })('a date word that names a contact stays a mention while typing on', async ({ app }) => {
  await app.route('**/api/appointments?*', (r) => r.fulfill({ json: { calendars: [{ id: 'birthdays', name: 'Birthdays', host: 'google.com', read: 1 }], appointments: [] } }));
  await app.route('**/api/contacts', (r) => r.fulfill({ json: { read: 1, contacts: [{ name: 'Friday', phones: [], mails: [] }, { name: 'Tom.', phones: [], mails: [] }] } }));
  const loaded = app.waitForResponse('**/api/appointments?*');
  await app.reload();
  await loaded;
  await write(app, 'Ask @fr');
  await expect(app.getByRole('option', { name: '@Friday' })).toBeVisible();
  await app.keyboard.type('iday about @tomorrow please');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Ask @Tom about it');
  await expectOutline(app, 'Ask @friday about @' + parseDue('tomorrow') + ' please\nAsk @Tom about it');
});

test('typing dates and times in the middle of sentences', async ({ app }) => {
  await write(app, 'Meet at home');
  await caretIn(app, 'Meet at home', 5);
  await app.keyboard.type('@friday ');
  await expect.poll(() => focusedText(app)).toBe('Meet @' + parseDue('friday') + ' |at home');
  await app.keyboard.type('5pm ');
  await expect.poll(() => focusedText(app)).toBe('Meet @' + parseDue('friday 5pm') + ' |at home');
});

for (const words of ['Call @friday, about the car', 'Call (@friday) please']) {
  test(`typing past punctuation keeps the date and caret in “${words}”`, async ({ app }) => {
    await app.getByRole('button', { name: /^(Add bullet|Start writing)$/ }).click();
    await app.keyboard.type(`[] ${words}`);
    const friday = parseDue('friday')!;
    await expect.poll(() => focusedText(app)).toBe(words.replace('friday', friday) + '|');
    await expect(bullet(app, 'Call').locator('.date')).toHaveAttribute('data-date', friday);
  });
}

test('leaving a freshly typed date for another bullet keeps focus there and respects Escape', async ({ app }) => {
  await write(app, 'Call\nNext');
  await caretIn(app, 'Call');
  await app.keyboard.type(' @friday');
  const next = bullet(app, 'Next').locator('.text');
  await next.click();
  await expectOutline(app, 'Call @' + parseDue('friday') + '\nNext');
  await expect(next).toBeFocused();
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, 'Call @friday\nNext');
  await caretIn(app, 'Next');
  await app.keyboard.type(' @tomorrow');
  await app.keyboard.press('Escape');
  await bullet(app, 'Call').locator('.text').click();
  await expectOutline(app, 'Call @friday\nNext @tomorrow');
});
