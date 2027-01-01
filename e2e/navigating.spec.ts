import { devices, type Locator, type Page } from '@playwright/test';
import { addTo, NOTES, Outline, remove, ROOT } from '@swanflowy/core';
import { bullet, caretIn, exchange, expect, expectOutline, focusedText, inMenu, lines, menu, OPEN, outlineOf, paste, pasteFiles, processorTime, synced, test, UP, write } from './fixtures.ts';

const HOUSE = `
  House
    Kitchen #room
      Paint the walls
      New tap
    Garden #room
      Plant tomatoes @sam
  Work
    Report
`;

test('open a bullet, go back, and follow the trail', async ({ app }) => {
  await write(app, HOUSE);
  await bullet(app, 'Kitchen').locator('> .line .bullet').click();
  await expect(app.locator('.title .text')).toHaveText('Kitchen #room');
  await expectOutline(app, `
    Paint the walls
    New tap
  `);
  await expect(app).toHaveTitle(/Kitchen/);
  await app.getByRole('navigation').getByText('House').click();
  await expect(app.locator('.title .text')).toHaveText('House');
  await app.goBack();
  await expect(app.locator('.title .text')).toHaveText('Kitchen #room');
  await app.locator('.title .text').click();
  await app.keyboard.press('End');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Measure');
  await expectOutline(app, `
    Measure
    Paint the walls
    New tap
  `);
  await app.keyboard.press(UP);
  await expect(app.locator('.title .text')).toHaveText('House');
});

test('links in the menu and the trail begin at the top, and open in another tab with Ctrl', async ({ app }) => {
  await write(app, `
    House
      Kitchen
        ${Array.from({ length: 60 }, (_, i) => `Tile ${i + 1}`).join('\n        ')}
  `);
  await bullet(app, 'Kitchen').locator('> .line .bullet').click();
  await app.evaluate(() => scrollTo(0, 900));
  await app.getByRole('navigation').getByText('House').click();
  await expect(app.locator('.title .text')).toHaveText('House');
  expect(await app.evaluate(() => scrollY)).toBe(0);
  const upcoming = app.locator('aside').getByRole('link', { name: 'To-dos' });
  // Asks the browser which tabs it has: a tab that begins in a process of its own is one that Playwright misses now and then.
  const browser = await app.context().browser()!.newBrowserCDPSession();
  const tabs = async () => (await browser.send('Target.getTargets')).targetInfos.filter((x) => x.type === 'page' && x.url.startsWith(new URL(app.url()).origin));
  const before = (await tabs()).length;
  await upcoming.hover();
  await app.keyboard.down('ControlOrMeta');
  await app.mouse.down();
  await app.mouse.up();
  await app.keyboard.up('ControlOrMeta');
  await expect.poll(async () => (await tabs()).map((x) => [new URL(x.url).hash, x.title])).toContainEqual(['#/upcoming', expect.stringContaining('To-dos')]);
  expect(await tabs()).toHaveLength(before + 1);
  await expect(app.locator('.title .text')).toHaveText('House');
  await upcoming.click();
  await expect(app.getByRole('heading', { name: 'To-dos' })).toBeVisible();
});

test('closing the menu in a narrow window does not hide it in a wide one', async ({ app }) => {
  await app.setViewportSize({ width: 800, height: 800 });
  await app.reload();
  await app.getByRole('button', { name: 'Menu', exact: true }).click();
  await app.locator('aside').getByRole('link', { name: 'Today' }).click();
  await expect(app.locator('aside.open')).toHaveCount(0);
  await app.setViewportSize({ width: 1300, height: 800 });
  await app.reload();
  await expect(app.locator('aside.open')).toBeVisible();
  // There it is a choice, which stays.
  await app.getByRole('button', { name: 'Menu', exact: true }).click();
  await app.reload();
  await expect(app.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(app.locator('aside.open')).toHaveCount(0);
});

test('the title can be edited, but not moved, copied, selected or deleted from its own page', async ({ app }) => {
  await write(app, HOUSE);
  await caretIn(app, 'Kitchen');
  await app.keyboard.press(OPEN);
  await expect.poll(() => focusedText(app)).toBe('Kitchen #room|');
  for (const key of ['Tab', 'Shift+Tab', 'Alt+Shift+ArrowUp', 'Alt+Shift+ArrowDown', 'ControlOrMeta+d', 'ControlOrMeta+ArrowUp', 'ControlOrMeta+Shift+Backspace', 'ControlOrMeta+Shift+m']) {
    await app.keyboard.press(key);
  }
  await app.keyboard.type('!');
  await expect.poll(() => focusedText(app)).toBe('Kitchen #room!|');
  await app.keyboard.press('Escape');
  await expect(app.locator('.selected')).toHaveCount(0);
  await app.goBack();
  await expectOutline(app, HOUSE.replace('Kitchen #room', 'Kitchen #room!'));
});

test('open with the keyboard', async ({ app }) => {
  await write(app, HOUSE);
  await caretIn(app, 'Garden');
  await app.keyboard.press(OPEN);
  await expect(app.locator('.title .text')).toHaveText('Garden #room');
  await app.keyboard.press('ControlOrMeta+k');
  await app.keyboard.type('repo');
  await app.keyboard.press('Enter');
  await expect.poll(() => focusedText(app)).toBe('Report|');
});

test('collapse and expand', async ({ app }) => {
  await write(app, HOUSE);
  await bullet(app, 'Kitchen').hover();
  await bullet(app, 'Kitchen').locator('.toggle').click();
  await expectOutline(app, `
    House
      + Kitchen #room
      Garden #room
        Plant tomatoes @sam
    Work
      Report
  `);
  await caretIn(app, 'House');
  await app.keyboard.press('ControlOrMeta+ArrowUp');
  await expectOutline(app, `
    + House
    Work
      Report
  `);
  await app.reload();
  await expect.poll(() => outlineOf(app)).toHaveLength(3);
  await menu(app, 'House', 'Expand all');
  await expectOutline(app, HOUSE);
});

test('search shows matches where they are, and tags can be clicked', async ({ app }) => {
  await write(app, HOUSE);
  await app.getByLabel('Search', { exact: true }).fill('tomato');
  await expectOutline(app, `
    House
      Garden #room
        Plant tomatoes @sam
  `);
  // Editing within the results
  await caretIn(app, 'Plant');
  await app.keyboard.type(' x');
  await expect.poll(async () => (await outlineOf(app)).at(-1)).toBe('    Plant tomatoes @sam x');
  // Escape ends one thing at a time: the menu, and then the search.
  await app.keyboard.press('Escape');
  await bullet(app, 'Plant').locator('> .line').hover();
  await bullet(app, 'Plant').locator('> .line .more').click();
  await expect(app.getByRole('menu')).toBeVisible();
  await app.keyboard.press('Escape');
  await expect(app.getByRole('menu')).toHaveCount(0);
  await expect(app.getByLabel('Search', { exact: true })).toHaveValue('tomato');
  await app.getByRole('button', { name: 'Clear search' }).click();
  await expect.poll(() => outlineOf(app)).toHaveLength(8);
  await app.keyboard.press('Escape');
  await app.locator('h1, body').first().click({ position: { x: 700, y: 700 } });
  await bullet(app, 'Kitchen').locator('.tag').click();
  await expect(app.getByLabel('Search', { exact: true })).toHaveValue('#room ');
  await expect.poll(async () => (await outlineOf(app)).filter((l) => l.includes('#room'))).toHaveLength(2);
  expect(await outlineOf(app)).not.toContain('Work');
  await app.goBack();
  await expect.poll(() => outlineOf(app)).toHaveLength(8);
});

const drag = async (page: import('@playwright/test').Page, from: string, x: number, to: string, part: number) => {
  const a = (await bullet(page, from).locator('> .line .bullet').boundingBox())!;
  const b = (await bullet(page, to).locator('> .line').boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 20, a.y + 20, { steps: 3 });
  const bulletX = (await bullet(page, to).locator('> .line .bullet').boundingBox())!.x + 9;
  await page.mouse.move(bulletX + x, b.y + b.height * part, { steps: 8 });
  await expect(page.locator('.drop-line')).toBeVisible();
  await page.mouse.up();
};

test('dragging to the top while Notes is in Trash keeps Home items outside Trash', async ({ app, server }) => {
  const copy = new Outline();
  copy.run(addTo(copy, NOTES, [{ text: 'Hidden', children: [] }]).drafts);
  copy.run(remove(copy, [NOTES]));
  copy.run(addTo(copy, ROOT, ['House', 'Work'].map((text) => ({ text, children: [] }))).drafts);
  await exchange(copy, app, server);
  await expectOutline(app, 'House\nWork');
  await drag(app, 'Work', 0, 'House', 0.1);
  await expectOutline(app, 'Work\nHouse');
  await synced(app);
  await exchange(copy, app, server);
  expect(copy.isDeleted(NOTES)).toBe(true);
  expect(copy.children(ROOT).map((id) => copy.get(id)?.text)).toEqual(['Work', 'House']);
});

test('drag bullets with the mouse', async ({ app }) => {
  await write(app, HOUSE);
  await drag(app, 'New tap', 0, 'Report', 0.9);
  await expectOutline(app, `
    House
      Kitchen #room
        Paint the walls
      Garden #room
        Plant tomatoes @sam
    Work
      Report
      New tap
  `);
  await drag(app, 'Work', 0, 'House', 0.1);
  await expectOutline(app, `
    Work
      Report
      New tap
    House
      Kitchen #room
        Paint the walls
      Garden #room
        Plant tomatoes @sam
  `);
  await drag(app, 'Garden', 28, 'New tap', 0.9); // to the right: becomes a child
  await expectOutline(app, `
    Work
      Report
      New tap
        Garden #room
          Plant tomatoes @sam
    House
      Kitchen #room
        Paint the walls
  `);
  await app.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await outlineOf(app)).at(-1)).toBe('    Plant tomatoes @sam');
});

test('star, delete, and restore from the trash', async ({ app }) => {
  await write(app, HOUSE);
  await menu(app, 'Garden', 'Star');
  await expect(app.locator('aside').getByText('Garden')).toBeVisible();
  await menu(app, 'Garden', 'Delete');
  await expect(app.locator('aside').getByText('Garden')).toBeHidden();
  await app.locator('aside').getByText('Trash').click();
  await expect(app.getByText('Garden #room')).toBeVisible();
  await app.getByRole('button', { name: 'Restore' }).first().click();
  await app.locator('aside').getByText('Notes').click();
  await expectOutline(app, HOUSE);
});

test('move and mirror through the picker', async ({ app }) => {
  await write(app, HOUSE);
  await menu(app, 'New tap', 'Move to');
  await app.keyboard.type('work');
  await app.keyboard.press('Enter');
  await expect.poll(async () => (await outlineOf(app)).slice(-3)).toEqual(['Work', '  New tap', '  Report']);
  await menu(app, 'Garden', 'Mirror to');
  await app.keyboard.type('work');
  await app.keyboard.press('Enter');
  await expect.poll(async () => (await outlineOf(app)).filter((l) => l.includes('Garden'))).toEqual(['  Garden #room', '  +~ Garden #room']);
  // Editing one edits the other, and so do its children.
  await bullet(app, 'Report').waitFor();
  const mirror = app.locator('.row').filter({ has: app.locator('> .line.mirror') });
  await mirror.locator('.text').click();
  await app.keyboard.press('End');
  await app.keyboard.type(' 2027');
  await expect.poll(async () => (await outlineOf(app)).filter((l) => l.includes('Garden'))).toEqual(['  Garden #room 2027', '  +~ Garden #room 2027']);
  // Deleting the original keeps the mirror alive, as the new original.
  await menu(app, 'Garden', 'Delete');
  await expect.poll(() => outlineOf(app)).toEqual(lines(`
    House
      Kitchen #room
        Paint the walls
    Work
      + Garden #room 2027
      New tap
      Report
  `));
});

/** A mirror in *Work* that came back from the trash, while its original is still in there. */
async function withoutOriginal(app: Page) {
  const mirror = app.locator('.row').filter({ has: app.locator('> .line.mirror') });
  await write(app, `
    Call Ana
      5551234
    Work
  `);
  await menu(app, 'Call Ana', 'To-do');
  await menu(app, 'Call Ana', 'Mirror to');
  await app.keyboard.type('work');
  await app.keyboard.press('Enter');
  await expect(mirror).toHaveCount(1);
  await mirror.locator('.more').click();
  await inMenu(app, 'Delete').click();
  await menu(app, 'Call Ana', 'Delete');
  await app.locator('aside').getByRole('link', { name: 'Trash' }).click();
  await app.locator('.entry').filter({ hasText: '(mirror)' }).getByRole('button', { name: /^Restore/ }).click();
  await app.goBack();
  await expect(mirror.locator('.hint')).toContainText('The original is in the trash.');
  return mirror;
}

test('a mirror whose original is in the trash only shows it, until that is restored', async ({ app, device }) => {
  const mirror = await withoutOriginal(app);
  const box = mirror.getByRole('checkbox');
  const actions = app.getByRole('menuitem').locator('span');
  const left = `
    Work
      +~ Call Ana
  `;
  await expectOutline(app, left);
  await mirror.locator('.more').click();
  await expect(actions).toHaveText(['Move to…', 'More…', 'Delete']);
  await inMenu(app, 'More…').click();
  await expect(actions).toHaveText(['Move to…', 'Copy', 'Delete']);
  await expect(app.getByRole('menu').getByRole('group')).toHaveCount(0);
  await app.keyboard.press('Escape');

  await box.click();
  await expect(app.locator('.toast')).toContainText('The original is in the trash');
  for (const act of [
    () => app.keyboard.press('ControlOrMeta+Enter'), () => app.keyboard.press('ControlOrMeta+b'), () => app.keyboard.press('Enter'), () => app.keyboard.press('Shift+Enter'),
    () => paste(app, 'Bo'), () => pasteFiles(app, 'list.txt'),
  ]) {
    await caretIn(app, 'Call Ana', 4);
    await act();
    await expectOutline(app, left);
  }
  await expect(app.locator('.toast')).toContainText('The original is in the trash');
  await expect(box).not.toBeChecked();
  await expect(app.locator('.attachment, .note')).toHaveCount(0);
  // The buttons of a phone don't offer it either.
  const phone = await device(devices['Pixel 7']);
  await phone.locator('.mirror .text').tap();
  for (const name of ['To-do', 'Date', 'Note', 'Attach']) await expect(phone.getByRole('toolbar').getByRole('button', { name })).toBeDisabled();
  await expect(phone.getByRole('button', { name: 'Move up' })).toBeEnabled();

  // What does not change it goes on, and so does everything once it is back.
  await caretIn(app, 'Call Ana');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Call Bo');
  await expectOutline(app, `${left.trimEnd()}
      Call Bo
  `);
  // Tab must not hide a live bullet inside the mirror's deleted original or restore it on sync.
  await app.keyboard.press('Tab');
  await synced(app);
  await expectOutline(app, `${left.trimEnd()}
      Call Bo
  `);
  await expect(mirror.locator('.hint')).toContainText('The original is in the trash.');
  await mirror.getByRole('button', { name: 'Restore it' }).click();
  await box.click();
  await expect(box).toBeChecked();
});

test('what is in a mirror brings the original back from the trash when it is changed', async ({ app }) => {
  const mirror = await withoutOriginal(app);
  await mirror.getByRole('button', { name: 'Expand' }).click();
  await caretIn(app, '5551234', 3);
  await app.keyboard.press('Enter');
  await expectOutline(app, `
    Work
      ~ Call Ana
        555
        1234
  `);
  await synced(app);
  await expect(mirror.locator('.hint')).toHaveCount(0);
  await expect(bullet(app, 'Call Ana')).toBeVisible();
});

test('the page of something in the trash is like any other', async ({ app }) => {
  const mirror = await withoutOriginal(app);
  await mirror.locator('.bullet').click();
  await expect(app.locator('.title .text')).toHaveText('Call Ana');
  await app.locator('.title').getByRole('checkbox').click();
  await expect(app.locator('.title').getByRole('checkbox')).toBeChecked();
});

test('link to a bullet with [[ and mirror one with ((', async ({ app }) => {
  await write(app, HOUSE);
  await caretIn(app, 'Report');
  await app.keyboard.type(' see [[toma');
  await expect(app.getByRole('option').first()).toContainText('tomatoes');
  await app.keyboard.press('Enter');
  await expect(bullet(app, 'Report').locator('.link').first()).toContainText('Plant tomatoes');
  await app.keyboard.press('Enter');
  await app.keyboard.type('((New t');
  await expect(app.getByRole('option').first()).toContainText('New tap');
  await app.keyboard.press('Enter');
  await expect.poll(async () => (await outlineOf(app)).at(-1)).toBe('  ~ New tap');
  await app.keyboard.press('Escape');
  await app.keyboard.press('Escape');
  await bullet(app, 'Report').locator('.link').first().click();
  await expect(app).toHaveURL(/#\/\w+/);
  // And from there, back to where the link is.
  const linked = app.locator('.linked');
  await expect(linked.locator('summary')).toHaveText('Linked from');
  await expect(linked.locator('button')).toHaveText([/^Report see Plant tomatoes/]);
  await linked.locator('button').click();
  await expect(linked).toHaveCount(0);
  await expect(bullet(app, 'Report')).toBeVisible();
  // What was typed to find them is nowhere, also not in the trash.
  await app.evaluate(() => { location.hash = '#/trash'; });
  await expect(app.locator('.page')).toContainText('The trash is empty');
});

test('[[ makes a page when there is none, and a page shows what mentions it without a link', async ({ app, context }) => {
  await write(app, 'Ask Zoé about the deck\nBuy zoéland cheese\nTrip');
  await caretIn(app, 'Trip');
  await context.setOffline(true);
  await app.keyboard.type(' with [[Zoe Lund');
  await expect(app.getByRole('option')).toHaveText(['New page “Zoe Lund”Notes']);
  await app.keyboard.press('Enter');
  await app.keyboard.type('and Bo');
  await expect(bullet(app, 'Trip')).toContainText(/Trip with \[Zoe Lund\]\(#\/\w+\) and Bo/);
  // It is one step back, for the page too, and one forward.
  await app.keyboard.press('Escape');
  await app.keyboard.press('ControlOrMeta+z');
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, '    Ask Zoé about the deck\n    Buy zoéland cheese\n    Trip with [[Zoe Lund');
  await app.keyboard.press('ControlOrMeta+Shift+z');
  await caretIn(app, 'Buy zoéland');
  await app.keyboard.type(', [[zoe');
  // There is one with this name in it, but none that is called so.
  await expect(app.getByRole('option').first()).toHaveText('Zoe Lund');
  await expect(app.getByRole('option').last()).toHaveText('New page “zoe”Notes');
  await app.keyboard.press('Enter');
  await app.keyboard.press('Escape');
  await caretIn(app, 'Buy zoéland');
  await app.keyboard.type(' [[zoe lund');
  await expect(app.getByRole('option').first()).toHaveText('Zoe Lund');
  await expect(app.getByRole('option').filter({ hasText: 'New page' })).toHaveCount(0);
  await app.keyboard.press('Escape');
  await context.setOffline(false);

  await bullet(app, 'Trip').locator('.link').click();
  await expect(app.locator('.trail')).toContainText('Notes');
  const [linked, mentioned] = ['Linked from', 'Mentioned, without a link'].map((title) => app.locator('.linked').filter({ hasText: title })) as [Locator, Locator];
  await expect(linked.locator('.results > div')).toHaveCount(2);
  await expect(mentioned).toHaveCount(0);
  // Under a shorter name there is more that mentions it.
  await app.locator('.title .text').click();
  await app.keyboard.press('End');
  for (let i = 0; i < 5; i++) await app.keyboard.press('Backspace');
  await mentioned.locator('summary').click();
  await expect(mentioned.locator('.results > div')).toHaveText(['Ask Zoé about the deckLink']);
  await mentioned.getByRole('button', { name: 'Link Ask Zoé about the deck' }).click();
  await expect(mentioned).toHaveCount(0);
  await expect(linked.locator('.results > div')).toHaveCount(3);
  await linked.getByRole('button', { name: 'Ask Zoé about the deck' }).click();
  await expect(bullet(app, 'about the deck').locator('.link')).toContainText('Zoé');
});

test('a link to the list of ideas opens it', async ({ app }) => {
  await write(app, 'Someday');
  await app.keyboard.press('ControlOrMeta+j');
  await app.getByRole('radio', { name: 'Idea' }).click();
  await app.keyboard.type('A boat');
  await app.keyboard.press('Enter');
  await app.keyboard.press('Escape');
  await caretIn(app, 'Someday');
  await app.keyboard.type(' see [[idea');
  await expect(app.getByRole('option').first()).toContainText('Ideas');
  await app.keyboard.press('Enter');
  await app.keyboard.press('Escape');
  await app.keyboard.press('Escape');
  await bullet(app, 'Someday').locator('.link').first().click();
  await expect(app).toHaveURL(/#\/idea-list$/);
  await expect(bullet(app, 'A boat')).toBeVisible();
});

test('a long list stays quick', async ({ app }) => {
  test.slow();
  const many = Array.from({ length: 4000 }, (_, i) => `${i % 10 ? '  ' : ''}Bullet number ${i} #tag${i % 17}`);
  await app.getByRole('button', { name: /^(Add bullet|Start writing)$/ }).click();
  await paste(app, many.join('\n'));
  await expect(app.getByText('Bullet number 3990 ')).toBeInViewport(); // the last one at the top level gets the caret
  await app.reload();
  await app.getByText('Bullet number 5 #tag5').click();
  await app.keyboard.press('End');
  const letter = await processorTime(app, async () => { for (let i = 0; i < 20; i++) await app.keyboard.press('a'); }) / 20;
  await expect(app.getByText('Bullet number 5 #tag5')).toHaveText(`Bullet number 5 #tag5${'a'.repeat(20)}`);
  console.log(`      one letter in an outline of 4000 bullets: ${letter.toFixed(1)} ms`);
  expect(letter).toBeLessThan(100);
  await app.getByLabel('Search', { exact: true }).fill('number 3999');
  await expect.poll(() => outlineOf(app)).toHaveLength(2);
});

test('going back returns to the same place in the page', async ({ app }) => {
  await write(app, Array.from({ length: 120 }, (_, i) => `Bullet number ${i} with some words`).join('\n'));
  const row = app.getByText('Bullet number 60 ');
  await row.scrollIntoViewIfNeeded();
  const before = await app.evaluate(() => scrollY);
  expect(before).toBeGreaterThan(300);
  await app.locator('.row').filter({ hasText: 'Bullet number 60 ' }).locator('.bullet').click();
  await expect(app.locator('.title .text')).toHaveText('Bullet number 60 with some words');
  expect(await app.evaluate(() => scrollY)).toBe(0);
  await app.goBack();
  await expect(row).toBeInViewport();
  await expect.poll(() => app.evaluate((b) => Math.abs(scrollY - b), before)).toBeLessThan(40);
});

test('one box at a time, and back to where the caret was', async ({ app }) => {
  await write(app, HOUSE);
  await caretIn(app, 'Report', 3);
  await app.keyboard.press('ControlOrMeta+k');
  await app.keyboard.press('ControlOrMeta+j');
  await expect(app.getByRole('dialog')).toHaveCount(1);
  await expect(app.getByRole('dialog', { name: 'Quick add' })).toBeVisible();
  // Tab goes round inside the box.
  for (let i = 0; i < 9; i++) await app.keyboard.press('Tab');
  expect(await app.evaluate(() => document.activeElement!.closest('[role=dialog]') !== null)).toBe(true);
  await app.evaluate(() => (document.activeElement as HTMLElement).blur());
  await app.keyboard.press('Escape');
  await expect(app.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => focusedText(app)).toBe('Rep|ort');

  await app.keyboard.press('ControlOrMeta+k');
  await app.keyboard.type('to-d');
  await app.keyboard.press('Enter');
  await expect(app.getByRole('heading', { name: 'To-dos' })).toBeVisible();
  await expect(app).toHaveTitle('To-dos – Swanflowy');
});

const straight = `Don't say "red kite"`;
const curly = 'Don’t say “red kite”';
for (const [title, query] of [[straight, curly], [curly, straight]] as const) {
  test(`apostrophes and quotation marks in search, Go to and [[ match ${title}`, async ({ app }) => {
    await write(app, title + '\nTarget');
    const search = app.getByLabel('Search', { exact: true });
    await search.fill(query);
    await expectOutline(app, title);
    await search.fill('');
    await expect(bullet(app, 'Target')).toBeVisible();

    await app.keyboard.press('ControlOrMeta+k');
    await app.keyboard.insertText(query);
    await expect(app.getByRole('dialog').getByRole('option').first()).toContainText(title);
    await app.keyboard.press('Escape');

    await caretIn(app, 'Target');
    await app.keyboard.insertText(' [[' + query);
    await expect(app.getByRole('option').first()).toContainText(title);
    await expect(app.getByRole('option', { name: /New page/ })).toHaveCount(0);
    await app.keyboard.press('Enter');
    await expect(bullet(app, 'Target').locator('.link').first()).toContainText(title);
  });
}

test('the box to jump takes words with any sign in them', async ({ app }) => {
  await write(app, "Why we don't #walk");
  await app.keyboard.press('ControlOrMeta+k');
  for (const word of ["don't", '#walk']) {
    await app.keyboard.press('ControlOrMeta+a');
    await app.keyboard.type(word);
    await expect(app.getByRole('dialog').getByRole('option', { name: 'Why we' })).toBeVisible();
  }
});

test('words that were searched for are marked', async ({ app }) => {
  await write(app, HOUSE);
  const marked = () => app.evaluate(() => [...(CSS.highlights.get('found') ?? [])].map(String));
  await app.getByLabel('Search', { exact: true }).fill('tap paint');
  await expect(app.locator('.empty')).toBeVisible();
  await app.getByLabel('Search', { exact: true }).fill('tap OR paint');
  await expect.poll(marked).toEqual(['Paint', 'tap']);
  // A combining accent on its own leaves no letters to mark.
  await app.getByLabel('Search', { exact: true }).fill('\u0301 tap');
  await expect.poll(marked).toEqual(['tap']);
  await app.getByLabel('Search', { exact: true }).fill('\u0301');
  await expect.poll(marked).toEqual([]);
  await app.getByLabel('Search', { exact: true }).fill('paint');
  await expect.poll(marked).toEqual(['Paint']);
  await app.getByRole('button', { name: 'Clear search' }).click();
  await expect.poll(marked).toEqual([]);
});

test('Back closes what lies over the page before it leaves the page', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  const box = (name: string) => phone.getByRole('dialog', { name });
  await write(phone, HOUSE);
  await phone.keyboard.press('Escape');
  await phone.evaluate(() => { location.hash = '#/today'; });
  await expect(phone.getByRole('heading', { name: 'Today' })).toBeVisible();
  const add = phone.getByRole('button', { name: 'Quick add' }).last();
  await add.tap();
  await phone.goBack();
  await expect(box('Quick add')).toHaveCount(0);
  await expect(phone).toHaveURL(/#\/today$/);
  // Two on top of each other go one at a time.
  await add.tap();
  await box('Quick add').getByRole('button', { name: /^Goes to/ }).tap();
  await expect(phone.locator('.picker')).toBeVisible();
  await phone.goBack();
  await expect(phone.locator('.picker')).toHaveCount(0);
  await expect(box('Quick add')).toBeVisible();
  await phone.goBack();
  await expect(box('Quick add')).toHaveCount(0);
  await expect(phone).toHaveURL(/#\/today$/);
  // Closed in another way, it takes no extra step to leave the page.
  await add.tap();
  await phone.keyboard.press('Escape');
  await expect(box('Quick add')).toHaveCount(0);
  await phone.goBack();
  await expect(phone).toHaveURL(/#\/$/);
  await expect(bullet(phone, 'House')).toBeVisible();
  // The menu at the side, and a page that was chosen in it.
  await phone.getByRole('button', { name: 'Menu', exact: true }).tap();
  await phone.goBack();
  await expect(phone.locator('aside.open')).toHaveCount(0);
  await expect(bullet(phone, 'House')).toBeVisible();
  await phone.getByRole('button', { name: 'Menu', exact: true }).tap();
  await phone.locator('aside').getByRole('link', { name: 'To-dos' }).tap();
  await expect(phone.getByRole('heading', { name: 'To-dos' })).toBeVisible();
  await phone.goBack();
  await expect(bullet(phone, 'House')).toBeVisible();
});

test('the button to add something is not in front of what one scrolls down to', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await write(phone, Array.from({ length: 60 }, (_, i) => `Line ${i}`).join('\n'));
  await phone.locator('.text').first().evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const add = phone.getByRole('button', { name: 'Quick add' });
  await phone.evaluate(() => scrollTo(0, 0));
  await expect(add).toBeVisible();
  await phone.evaluate(() => scrollTo(0, 500));
  await expect(add).toBeHidden();
  await phone.evaluate(() => scrollTo(0, 440));
  await expect(add).toBeVisible();
});

test('the first start on a slow line shows that something is coming', async ({ app, server }) => {
  await app.route('**/api/status', async (route) => {
    await new Promise((later) => setTimeout(later, 1500));
    await route.continue();
  });
  await app.evaluate(async () => {
    for (const { name } of await indexedDB.databases()) indexedDB.deleteDatabase(name!);
  });
  await app.goto(`${server.url}/#/today`);
  await app.reload();
  await expect(app.getByAltText('Swanflowy is starting')).toBeVisible();
  await expect(app.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(app.getByAltText('Swanflowy is starting')).toHaveCount(0);
});
