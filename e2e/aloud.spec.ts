import { type Page } from '@playwright/test';
import { attach, bullet, caretIn, expect, expectOutline, focusedText, menu, OPEN, pasteFiles, synced, test, UP, write } from './fixtures.ts';

/** What Chromium hands to a screen reader: its own accessibility tree, and not what the attributes on the page would mean. */
async function treeOf(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  await cdp.detach();
  return nodes;
}

/** What has the focus: its name, what is said about it, the groups that it is in, and what is active in the list that belongs to it. */
async function heard(page: Page) {
  const nodes = await treeOf(page);
  const property = (n: typeof nodes[number], name: string) => n.properties?.find((p) => p.name === name)?.value;
  const at = nodes.findLast((n) => property(n, 'focused')?.value === true)!;
  const groups: string[] = [];
  for (let up = at; up; up = nodes.find((n) => n.nodeId === up.parentId)!) if (up.role?.value === 'group') groups.push(up.name?.value);
  const active = property(at, 'activedescendant')?.relatedNodes?.[0]?.backendDOMNodeId;
  const option = nodes.find((n) => active !== undefined && n.backendDOMNodeId === active);
  return { is: `${at.role?.value} ${at.name?.value}`, about: at.description?.value ?? '', groups, option: option && `${option.role?.value} ${option.name?.value}` };
}
const about = (page: Page) => heard(page).then((it) => it.about);

/** Writes down all that the live region says from now on. What it returns gives that, and begins again. */
async function listen(page: Page) {
  const region = page.locator('[role=status]');
  await expect(region, 'there before it has something to say').toHaveCount(1);
  await region.evaluate((el) => {
    const all: string[] = (window as unknown as { heard: string[] }).heard = [];
    const text = (n: Node) => [...(n as Element).querySelectorAll('span, button')].map((it) => it.textContent).join(', ') || n.textContent!;
    new MutationObserver((list) => { for (const { addedNodes } of list) all.push(...[...addedNodes].map(text)); }).observe(el, { childList: true, subtree: true });
  });
  return () => page.evaluate(() => (window as unknown as { heard: string[] }).heard.splice(0));
}

test('with the arrows one hears what each bullet is, and in which column a card is', async ({ app }) => {
  await write(app, `
    House
      Pay the rent
      Water
        plants
        herbs
    [Pumps](https://example.org)
    Plan
      Doing
        write
      Done
        read
  `);
  await caretIn(app, 'Pay the rent');
  await app.keyboard.type(' /to-do');
  await app.keyboard.press('Enter');
  await app.keyboard.type(' /priority 1');
  await app.keyboard.press('Enter');
  await app.keyboard.press('ControlOrMeta+Enter');
  await caretIn(app, 'Water');
  await app.keyboard.type(' @2030-05-01 /star');
  await app.keyboard.press('Enter');
  await app.keyboard.press('ControlOrMeta+ArrowUp');
  await caretIn(app, 'House', 0);
  // A plain one at the top has nothing to say.
  expect(await heard(app)).toEqual({ is: 'textbox Bullet', about: '', groups: [], option: undefined });
  const next = async () => {
    await app.keyboard.press('ArrowDown');
    return about(app);
  };
  expect(await next()).toBe('To-do, completed, priority 1, level 2');
  expect(await next()).toBe('Wed, May 1, 2030, starred, collapsed, 2 inside, level 2');
  expect(await next()).toBe('1 link');
  expect(await next()).toBe('');

  await menu(app, 'Plan', 'Show as board');
  await caretIn(app, 'Doing');
  expect(await heard(app)).toMatchObject({ about: 'column, 1 inside', groups: ['Doing'] });
  await app.keyboard.press('ArrowDown');
  expect(await heard(app)).toMatchObject({ is: 'textbox Bullet', about: '', groups: ['Doing'] });
  await app.keyboard.press('ArrowDown');
  await app.keyboard.press('ArrowDown');
  expect((await heard(app)).groups).toEqual(['Done']);
  // The name of the column is the one that it has now.
  await caretIn(app, 'Doing');
  await app.keyboard.type(' now');
  await expect.poll(async () => (await heard(app)).groups).toEqual(['Doing now']);

  await app.keyboard.press(OPEN);
  await expect(app.locator('.title .text')).toBeFocused();
  expect(await about(app)).toBe('title of this page');
});

test('what changes where the caret stays is said once, and nothing while one types', async ({ app }) => {
  await write(app, `
    House
      Garden
        plants
    Car
  `);
  const said = await listen(app);
  const after = async (key: string) => {
    await app.keyboard.press(key);
    // Longer than anything waits before it is said again.
    await app.waitForTimeout(60);
    return said();
  };
  await caretIn(app, 'Garden');
  await app.keyboard.type(' and more');
  expect(await about(app)).toBe('level 2');
  expect(await said()).toEqual([]);
  for (const [key, what] of [
    ['ControlOrMeta+Enter', 'Completed'], ['ControlOrMeta+Enter', 'Reopened'], ['ControlOrMeta+ArrowUp', 'Collapsed'], ['ControlOrMeta+ArrowDown', 'Expanded'], ['Shift+Tab', 'Moved out'], ['Tab', 'Moved into House'],
    ['ControlOrMeta+z', 'Undone'], ['Alt+Shift+ArrowDown', 'Moved down'],
  ] as const) expect(await after(key), key).toEqual([what]);
  // It cannot go further, so nothing is said, and what was said about it before is not true any more.
  expect(await after('Alt+Shift+ArrowDown')).toEqual([]);
  await expectOutline(app, `
    House
    Car
    Garden and more
      plants
  `);

  expect(await after('Escape')).toEqual(['Garden and more, 1 selected']);
  expect(await after('Shift+ArrowUp')).toEqual(['Car, 2 selected']);
  expect(await after('Escape')).toEqual(['Nothing selected']);

  await caretIn(app, 'Car');
  await app.keyboard.type(' /heading 2');
  expect(await after('Enter')).toEqual(['Heading 2']);
  const heading = { is: 'textbox Heading 2', about: '' };
  expect(await heard(app), 'NVDA would say it a second time').toMatchObject(heading);
  await app.keyboard.press('ArrowUp');
  await app.keyboard.press('ArrowDown');
  expect(await heard(app)).toMatchObject(heading);

  // A message on the screen is in the same region, and nowhere a second time.
  expect(await after('ControlOrMeta+Shift+Backspace')).toEqual(['Deleted, Undo']);
  await expect(app.getByText('Deleted')).toBeVisible();

  await app.getByLabel('Search', { exact: true }).pressSequentially('plant', { delay: 40 });
  await expect(bullet(app, 'plants')).toBeVisible();
  expect(await said()).toEqual([]);
  await expect.poll(said).toEqual(['1 found']);
  await app.getByRole('button', { name: 'Clear search' }).click();
  await expect(app.getByRole('status').filter({ hasText: '1 found' })).toHaveCount(0);

  await synced(app);
  await app.context().setOffline(true);
  await expect.poll(said).toEqual(['Offline. Your edits are kept here and will sync later.']);
  await caretIn(app, 'plants');
  await app.keyboard.type(' in the train');
  await expect(app.locator('.sync.offline span')).toHaveText('1');
  // It is tried again meanwhile, and that is no news.
  await app.waitForTimeout(2500);
  expect(await said()).toEqual([]);
  await app.context().setOffline(false);
  await expect.poll(said, { timeout: 15_000 }).toEqual(['Everything is synced']);
  await expect(app.locator('.sync span')).toHaveCount(0);
});

test('reconnecting announces an attachment that is still only on this device', async ({ app }) => {
  await write(app, 'Photos');
  await synced(app);
  await app.route('**/api/files/*', (r) => r.fulfill({ status: 413, json: { error: 'Files can be up to 1 MB' } }));
  await attach(app, 'Photos', { name: 'map.txt', mimeType: 'text/plain', buffer: Buffer.from('Hill') });
  const badge = app.locator('.sync');
  await expect(badge).toHaveAttribute('aria-label', /1 attachment is only.*too large/);
  const warning = await badge.getAttribute('aria-label');
  const said = await listen(app);
  await app.context().setOffline(true);
  await expect.poll(said).toEqual(['Offline. Your edits are kept here and will sync later.']);
  await app.context().setOffline(false);
  await expect(badge).toHaveAttribute('aria-label', warning!);
  await expect(app.getByRole('status')).toHaveText(warning!);
  expect(await said()).toEqual([warning]);
});

for (const accepted of [true, false]) {
  test(`reconnecting counts a closed tab’s attachment before saying it is synced (${accepted ? 'accepted' : 'refused'})`, async ({ app }) => {
    await write(app, 'Photos');
    await synced(app);
    const owner = await app.context().newPage();
    await owner.goto(app.url());
    await synced(owner);
    let release!: () => void;
    const held = new Promise<void>((done) => { release = done; });
    await app.context().route('**/api/files/*', async (r) => {
      await held;
      if (accepted) return r.continue();
      await r.fulfill({ status: 413, json: { error: 'Files can be up to 1 MB' } });
    });
    await app.context().route('**/api/sync', (r) => r.abort());
    await attach(owner, 'Photos', { name: 'map.txt', mimeType: 'text/plain', buffer: Buffer.from('Hill') });
    await expect(app.locator('.attachment')).toContainText('map.txt');
    const badge = app.locator('.sync');
    await badge.click();
    await expect(badge).toHaveClass(/offline/);
    await owner.close();
    const said = await listen(app);
    await app.context().unroute('**/api/sync');
    const upload = app.waitForRequest('**/api/files/*');
    await app.evaluate(() => dispatchEvent(new Event('online')));
    await upload;
    try {
      await expect(badge).toHaveAttribute('aria-label', /1 attachment is only/);
      await expect.poll(said).toEqual([expect.stringContaining('1 attachment is only')]);
    } finally {
      release();
    }
    if (accepted) {
      await synced(app);
      await expect.poll(said).toEqual(['Everything is synced']);
    } else {
      await expect(badge).toHaveAttribute('aria-label', /too large/);
      await expect.poll(said).toEqual([expect.stringContaining('too large')]);
    }
  });
}

test('swiping over them, one hears what a bullet is, and which one a button is for', async ({ app }) => {
  await write(app, `
    House
      Garden
    Car @2030-05-01
    Slowly
    Kettle
    Someday
  `);
  for (const [text, kind] of [['Garden', 'Heading 3'], ['Slowly', 'Quote'], ['Kettle', 'Code']] as const) {
    await menu(app, text, kind);
    await expect(bullet(app, text).getByRole('textbox')).toHaveAccessibleName(kind);
  }
  // These say it with their box and their icon.
  await menu(app, 'Car', 'To-do');
  await menu(app, 'Someday', 'Idea');
  for (const text of ['House', 'Car', 'Someday']) await expect(bullet(app, text).getByRole('textbox')).toHaveAccessibleName('Bullet');
  await caretIn(app, 'Someday');
  expect(await about(app)).toBe('Idea');

  const part = (text: string, name: string) => bullet(app, text).locator(`> .line .${name}`);
  await expect(part('House', 'toggle')).toHaveAccessibleName('Collapse House');
  await part('House', 'toggle').click();
  await expect(part('House', 'toggle')).toHaveAccessibleName('Expand House');
  await expect(part('House', 'more')).toHaveAccessibleName('Actions for House');
  await expect(part('Car', 'more')).toHaveAccessibleName('Actions for Car');
  await expect(part('Car', 'bullet')).toHaveAccessibleName('Open Car');
  await menu(app, 'Car', 'Star');
  await expect(part('Car', 'bullet')).toHaveAccessibleName('Open Car, starred');
  await menu(app, 'Car', 'Mirror to');
  await app.keyboard.type('Slowly');
  await app.keyboard.press('Enter');
  await expect(app.locator('.mirror .bullet')).toHaveAccessibleName('Open Car, mirror, starred');
});

test('the suggestions belong to the text, which says what Enter would take', async ({ app }) => {
  await write(app, 'Milk');
  await caretIn(app, 'Milk');
  const field = bullet(app, 'Milk').locator('.text');
  expect((await heard(app)).option).toBeUndefined();
  await app.keyboard.type(' @');
  await expect(app.getByRole('option').first()).toBeVisible();
  expect(await heard(app)).toMatchObject({ is: 'textbox Bullet', option: expect.stringMatching(/^option Today/) });
  await app.keyboard.press('ArrowDown');
  expect((await heard(app)).option).toMatch(/^option Tomorrow/);
  await expect(field).toHaveAttribute('aria-controls', (await app.getByRole('listbox', { name: 'Suggestions' }).getAttribute('id'))!);
  await app.keyboard.press('Escape');
  await expect(app.getByRole('listbox')).toHaveCount(0);
  expect((await heard(app)).option).toBeUndefined();
  await expect(field).not.toHaveAttribute('aria-controls');
});

test('links and photos open without a mouse, and Tab gets out of the list', async ({ app }) => {
  // What is outside of this computer is not asked for.
  await app.context().route('https://example.*/**', (route) => route.fulfill({ body: 'There', contentType: 'text/html' }));
  await write(app, `
    Trip
    Read [this](https://example.org/a) or https://example.com/b today
    Only [one](https://example.org/c) here
    To Trip
    [Away](#/nowhere-any-more)
    Typo https://example.com[/
  `);
  await expect(bullet(app, 'Only').getByRole('link', { name: 'one', exact: true })).toBeVisible();
  const opens = async () => {
    const page = app.waitForEvent('popup');
    await app.keyboard.press('Alt+Enter');
    const there = await page;
    await there.waitForURL(/example/);
    const url = there.url();
    await there.close();
    return url;
  };
  await caretIn(app, 'Only', 0);
  expect(await opens()).toBe('https://example.org/c');
  await caretIn(app, 'Read', 7);
  expect(await opens()).toBe('https://example.org/a');
  await caretIn(app, 'Read');
  await app.keyboard.press('Alt+Enter');
  await expect(app.locator('.toast')).toContainText('There are several links');
  for (let i = 0; i < 8; i++) await app.keyboard.press('ArrowLeft');
  expect(await opens()).toBe('https://example.com/b');

  // The caret stays where it is when there is nowhere to go.
  await caretIn(app, 'Away', 1);
  await app.keyboard.press('Alt+Enter');
  await expect(app.locator('.toast')).toContainText('That bullet has been deleted');
  await expect(bullet(app, 'Away').locator('.text')).toBeFocused();
  await caretIn(app, 'Typo');
  await app.keyboard.press('Alt+Enter');
  await expect(app.locator('.toast')).toContainText('There is a mistake in this address');

  // To another bullet, and the caret with it.
  await menu(app, 'Trip', 'Copy link');
  await expect(app.locator('.toast')).toContainText('Link copied');
  await caretIn(app, 'To Trip');
  await app.keyboard.type(': ');
  await app.keyboard.press('ControlOrMeta+v');
  await expect(bullet(app, 'To Trip').getByRole('link', { name: 'Trip', exact: true })).toBeVisible();
  await app.keyboard.press('Alt+Enter');
  await expect(app.locator('.title .text')).toBeFocused();
  await expect(app.locator('.title .text')).toHaveText('Trip');
  await app.keyboard.press(UP);

  await caretIn(app, 'Trip');
  await pasteFiles(app, 'lake.png', 'list.txt');
  const photo = app.getByRole('button', { name: 'Enlarge lake.png' });
  await expect(photo).toBeVisible();
  await expect(app.getByRole('button', { name: /^list\.txt/ })).toBeVisible();
  // From the first bullet too, where Tab came back to for ever.
  for (const key of ['Escape', 'Escape', 'Tab']) await app.keyboard.press(key);
  await expect(photo).toBeFocused();
  for (const key of ['Enter', 'Space']) {
    await app.keyboard.press(key);
    await expect(app.getByRole('dialog', { name: 'lake.png' })).toBeVisible();
    await app.keyboard.press('Escape');
    await expect(photo).toBeFocused();
  }
  await app.keyboard.press('ArrowRight');
  await expect(app.getByRole('button', { name: 'Remove lake.png' })).toBeFocused();
  await app.keyboard.press('ArrowLeft');
  // One stop for each file, and then it goes on.
  await app.keyboard.press('Tab');
  await expect(app.getByRole('button', { name: /^list\.txt/ })).toBeFocused();
  await app.keyboard.press('Tab');
  await expect(app.getByRole('button', { name: 'Add bullet' })).toBeFocused();
  await app.keyboard.press('Shift+Tab');
  await app.keyboard.press('Escape');
  await expect.poll(() => focusedText(app)).toBe('Trip|');
  expect(await about(app)).toBe('2 files');
});
