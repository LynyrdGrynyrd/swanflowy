import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { devices } from '@playwright/test';
import { bullet, caretIn, expect, expectOutline, focusedText, outlineOf, part, synced, test, write } from './fixtures.ts';
import type { Page } from '@playwright/test';

const entries = (page: Page) => page.locator('.entry .what > span').allTextContents();
const box = (page: Page) => page.getByLabel('What is on your mind?');

/** What another app shares arrives like this in the browser, and in the Android app with the same words. */
const share = async (page: Page, text: string, as = 'note') => {
  await page.evaluate(([as, text]) => { location.hash = `#/add?as=${as}&text=${encodeURIComponent(text!)}`; }, [as, text]);
  await expect(box(page)).toHaveValue(text);
};
// With a key: a second click in the same place within half a second is taken for a double one.
const add = (page: Page) => page.getByRole('button', { name: 'Add', exact: true }).press('Enter');

test('many links at once are each an idea, and none is there twice', async ({ app }) => {
  await share(app, '1. https://www.example.com/pumps\n2. https://example.org/boats');
  await expect(app.getByRole('radio', { name: 'Idea' })).toBeChecked();
  await add(app);
  await expect(app.locator('.toast')).toContainText('Added 2 to Ideas');
  await share(app, 'About welding\nhttps://example.net/welding');
  await add(app);
  await share(app, 'https://example.org/boats\nhttps://example.net/welding\nhttps://example.com/new');
  await add(app);
  await expect(app.locator('.toast')).toContainText('Added to Ideas. 2 were there already');

  await app.evaluate(() => { location.hash = '#/ideas'; });
  await expect.poll(() => entries(app)).toEqual(['https://example.com/new', 'About welding', 'https://www.example.com/pumps', 'https://example.org/boats']);
  // The site is shown when the title doesn't say it, and the page is one tap away.
  const welding = app.locator('.entry').filter({ hasText: 'About welding' });
  await expect(welding.locator('small')).toContainText('example.net');
  await expect(welding.getByRole('link', { name: 'Open the page of About welding' })).toHaveAttribute('href', 'https://example.net/welding');

  await share(app, 'https://example.net/welding');
  await add(app);
  await expect(app.locator('.toast')).toContainText('That is in Ideas already');
  await app.getByRole('button', { name: 'Show' }).click();
  await expect(app.locator('.title .text')).toHaveText('[About welding](https://example.net/welding)');

  await app.evaluate(() => { location.hash = '#/ideas'; });
  await app.getByRole('button', { name: 'Add idea' }).click();
  await app.keyboard.type('a small boat #outdoors');
  await app.keyboard.press('Enter');
  await expect.poll(() => entries(app)).toHaveLength(5);
  await app.getByRole('group', { name: 'Tags' }).getByRole('button', { name: 'Links' }).click();
  await expect.poll(() => entries(app)).toHaveLength(4);
});

test('a link can still be a note, and words with a link stay what they are', async ({ app }) => {
  await share(app, 'About welding\nhttps://example.net/welding');
  await app.getByRole('radio', { name: 'Note' }).click();
  await add(app);
  await expect(app.locator('.toast')).toContainText('Added to Inbox');
  await share(app, 'Ask Kim\nabout this\nhttps://example.net/welding', 'todo');
  await expect(app.getByRole('radio', { name: 'To-do' })).toBeChecked();
  await app.keyboard.press('Escape');
  await app.evaluate(() => { location.hash = '#/inbox'; });
  await expectOutline(app, '    [About welding](https://example.net/welding)');
});

test('looking up titles can be switched off', async ({ app, server }) => {
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Links');
  const box = app.getByLabel('Look up what a page is called');
  await expect(box).toBeChecked();
  await box.click();
  await expect(box).not.toBeChecked();
  await app.reload();
  await part(app, 'Links');
  await expect(app.locator('.part .part').filter({ hasText: 'Links' }).locator('summary small')).toHaveText('Off');
});

test('tags and a line about each page: with a key from OpenAI, and only when that is switched on', async ({ app, server }) => {
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Links');
  const box = app.getByLabel('Add a tag and a line about it');
  await expect(box).toBeDisabled();
  // Before that is turned on, it says what is sent, and to whom.
  await expect(app.locator('.part .part').filter({ hasText: 'Links' }).locator('p').last()).toContainText('the words of the page, and nothing else, go to OpenAI');
  await app.getByRole('button', { name: 'Add a key' }).click();
  await app.getByLabel('Key from OpenAI').fill('k-123');
  await app.locator('form', { has: app.getByLabel('Key from OpenAI') }).getByRole('button', { name: 'Save' }).click();
  await expect(box).toBeEnabled();
  await expect(box).not.toBeChecked();
  await box.click();
  await expect(box).toBeChecked();
  await app.getByLabel('Look up what a page is called').click();
  await expect(box).toBeDisabled();
  await expect(box).not.toBeChecked();

  // What it writes is an ordinary tag and note, which Ideas shows.
  await share(app, '- [?] [Bread](https://example.com/bread) #food\n  > How to bake with little yeast and much time.', 'idea');
  await add(app);
  await app.evaluate(() => { location.hash = '#/ideas'; });
  await expect(app.locator('.entry small')).toHaveText('example.com  ·  How to bake with little yeast and much time.');
  await app.getByRole('group', { name: 'Tags' }).getByRole('button', { name: '#food' }).click();
  await expect.poll(() => entries(app)).toEqual(['Bread #food']);
});

test('a server that knows nothing of titles has no switch for it', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await phone.route('**/api/services', (route) => route.fulfill({ status: 404, json: { error: 'Not found' } }));
  await phone.evaluate(() => { location.hash = '#/settings'; });
  await part(phone, 'Voice notes');
  await synced(phone);
  await expect(phone.getByRole('heading', { name: 'Links' })).toHaveCount(0);
});

/** A Paperless with two documents about insurance, for whom the token is right. `hold` keeps its answers back. */
async function paperless() {
  const there = { url: '', asked: [] as string[], hold: Promise.resolve(), close: () => server.close() };
  const server = createServer(async (req, res) => {
    const words = new URL(req.url!, 'http://x').searchParams.get('query');
    if (words) there.asked.push(words);
    await there.hold;
    const isRight = req.headers.authorization === 'Token t-123';
    const results = [{ id: 12, title: 'Car insurance [2026]', created: '2026-03-02' }, { id: 7, title: 'Letter about the car', created: '2019-11-30' }];
    res.writeHead(isRight ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify({ results: words && !words.includes('insurance') ? [] : results }));
  });
  await new Promise<void>((done) => server.listen(0, done));
  there.url = `http://localhost:${(server.address() as AddressInfo).port}`;
  return there;
}
const suggestions = (page: Page) => page.getByRole('listbox', { name: 'Suggestions' }).getByRole('option');

test('a document in Paperless is found while typing, and linked', async ({ app, server, device }) => {
  const there = await paperless();
  try {
    await write(app, 'About insurance\nPay the\nSell the car');
    await caretIn(app, 'Pay the');
    await app.keyboard.type(' [[insurance');
    await expect(suggestions(app)).toHaveText(['About insurance', 'New page “insurance”Notes']);
    await app.keyboard.press('Escape');

    await app.goto(`${server.url}/#/settings`);
    await part(app, 'Paperless');
    const settings = app.locator('.part .part').filter({ hasText: 'Paperless' });
    await expect(settings.locator('summary small')).toHaveText('Off');
    await settings.getByLabel('Address').fill(`${there.url}/dashboard`);
    await settings.getByLabel('Token').fill('t-124');
    await settings.getByRole('button', { name: 'Connect' }).click();
    await expect(settings.getByRole('alert')).toContainText('does not accept the token');
    await settings.getByLabel('Token').fill('t-123');
    await settings.getByRole('button', { name: 'Connect' }).click();
    await expect(settings.locator('summary small')).toHaveText(there.url.slice('http://'.length));
    expect(await (await app.request.get(`${server.url}/api/services`)).text()).not.toContain('t-123');

    // It is the last line. Only when it is chosen, Paperless is asked.
    await app.goto(`${server.url}/#/`);
    await caretIn(app, 'Pay the');
    await app.keyboard.press('Backspace');
    await app.keyboard.type('e');
    await expect(suggestions(app)).toHaveText(['About insurance', 'New page “insurance”Notes', 'Find “insurance”in Paperless']);
    expect(there.asked).toEqual([]);
    await app.keyboard.press('ArrowUp');
    await app.keyboard.press('Enter');
    await expect(suggestions(app)).toHaveText(['Car insurance [2026]Mar 2, 2026', 'Letter about the carNov 30, 2019']);
    expect(there.asked).toEqual(['insurance']);
    await app.keyboard.press('Enter');
    await expect(suggestions(app)).toHaveCount(0);
    await expect.poll(() => focusedText(app)).toBe(`Pay the [Car insurance 2026](${there.url}/documents/12) |`);
    await app.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await outlineOf(app))[1]).toBe('Pay the [[insurance');
    await app.keyboard.press('ControlOrMeta+Shift+z');
    await caretIn(app, 'Sell the car');
    await expect(bullet(app, 'Pay the').getByRole('link', { name: 'Car insurance 2026', exact: true })).toHaveAttribute('data-href', `${there.url}/documents/12`);

    // Mirrors are of bullets, and another device finds out by itself.
    await app.keyboard.type(' ((about');
    await expect(suggestions(app)).toHaveText(['About insurance']);
    await app.keyboard.press('Escape');
    await synced(app);
    const phone = await device(devices['Pixel 7']);
    await caretIn(phone, 'About insurance');
    // The name can be complete before the other device hears that Paperless is connected.
    let release!: () => void;
    const waiting = new Promise<void>((done) => { release = done; });
    await phone.route('**/api/services', async (route) => {
      await waiting;
      await route.continue();
    });
    const asked = phone.waitForRequest('**/api/services');
    await phone.keyboard.type(' [[');
    await asked;
    await phone.keyboard.type('insurance');
    await expect(suggestions(phone).last()).toHaveText('New page “insurance”Notes');
    release();
    await expect(suggestions(phone).last()).toHaveText('Find “insurance”in Paperless');
    await suggestions(phone).filter({ hasText: 'in Paperless' }).tap();
    await suggestions(phone).filter({ hasText: 'Letter about the car' }).tap();
    await expect.poll(() => focusedText(phone)).toBe(`About insurance [Letter about the car](${there.url}/documents/7) |`);
  } finally {
    there.close();
  }
});

test('what is typed while Paperless looks counts more than what it finds, and it says when there is nothing', async ({ app, server }) => {
  const there = await paperless();
  try {
    await app.request.post(`${server.url}/api/services`, { data: { paperless: { url: there.url, key: 't-123' } }, headers: { 'x-swanflowy': '1' } });
    await write(app, 'Pay');
    await app.keyboard.type(' [[');
    const answered = () => app.waitForResponse('**/api/services/documents?*');
    // The response headers can arrive before the last option appears. Until then ArrowUp picks New page.
    const look = async () => {
      await expect(suggestions(app).last()).toContainText('in Paperless');
      await app.keyboard.press('ArrowUp');
      await app.keyboard.press('Enter');
    };
    const slowly = async (act: () => Promise<unknown>) => {
      let go = () => {};
      there.hold = new Promise((done) => { go = done; });
      const answer = answered();
      await look();
      await expect(suggestions(app)).toHaveText(['Looking in Paperless…']);
      // Pressed once more, it goes on looking.
      await app.keyboard.press('Enter');
      await expect(suggestions(app)).toHaveText(['Looking in Paperless…']);
      await act();
      go();
      await answer;
      await app.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => setTimeout(drawn))));
    };
    await app.keyboard.type('insuranc');
    await app.keyboard.type('e');
    await slowly(() => app.keyboard.type('s'));
    await expect(suggestions(app)).toHaveText(['New page “insurances”Notes', 'Find “insurances”in Paperless']);
    await app.keyboard.press('Backspace');
    await slowly(() => app.keyboard.press('Escape'));
    await expect(suggestions(app)).toHaveCount(0);
    await app.keyboard.type(' ');
    await slowly(() => caretIn(app, 'Pay', 2));
    await expect(suggestions(app)).toHaveCount(0);
    expect(await outlineOf(app)).toEqual(['Pay [[insurance ']);

    await caretIn(app, 'Pay');
    await app.keyboard.type(']] and [[boat trip');
    await look();
    await expect(app.locator('.toast')).toHaveText('Nothing for “boat trip” in Paperless. It looks for whole words; boat* finds what begins like that.');
    await expect.poll(() => focusedText(app)).toBe('Pay [[insurance ]] and [[boat trip|');

    // Not reachable is said, and nothing is lost.
    there.close();
    await app.keyboard.type('s');
    await look();
    await expect(app.locator('.toast')).toContainText('The server can’t reach localhost');
    await app.context().setOffline(true);
    await app.keyboard.type('!');
    await look();
    await expect(app.locator('.toast')).toHaveText('Can’t reach the server');
    await expect.poll(() => outlineOf(app)).toEqual(['Pay [[insurance ]] and [[boat trips!']);
    await app.context().setOffline(false);
  } finally {
    there.close();
  }
});

/** A Mealie with a recipe for each word. `hold` keeps its answers back. */
async function mealie() {
  const there = { url: '', hold: Promise.resolve(), close: () => server.close() };
  const server = createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url!, 'http://x');
    const words = searchParams.get('search');
    if (words) await there.hold;
    const isRight = req.headers.authorization === 'Bearer m-123';
    const answer = pathname === '/api/users/self' ? { groupSlug: 'home' } : { items: words === 'zebra' ? [] : [{ name: `Soup with ${words}`, slug: 'soup' }] };
    res.writeHead(isRight ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
  });
  await new Promise<void>((done) => server.listen(0, done));
  there.url = `http://localhost:${(server.address() as AddressInfo).port}`;
  return there;
}

test('one line looks in all apps that are connected, and one that is slow or gone does not hold up the others', async ({ app, server }) => {
  const [papers, recipes] = await Promise.all([paperless(), mealie()]);
  try {
    await app.request.post(`${server.url}/api/services`, { data: { paperless: { url: papers.url, key: 't-123' } }, headers: { 'x-swanflowy': '1' } });
    await write(app, 'Cook');
    await app.keyboard.type(' [[insurance');
    await expect(suggestions(app).last()).toHaveText('Find “insurance”in Paperless');
    await app.goto(`${server.url}/#/settings`);
    await part(app, 'Mealie');
    const settings = app.locator('.part .part').filter({ hasText: 'Mealie' });
    await settings.getByLabel('Address').fill(`${recipes.url}/g/home/r/soup`);
    await settings.getByLabel('API token').fill('m-123');
    await settings.getByRole('button', { name: 'Connect' }).click();
    await expect(settings.locator('summary small')).toHaveText(recipes.url.slice('http://'.length));

    await app.goto(`${server.url}/#/`);
    let go = () => {};
    recipes.hold = new Promise((done) => { go = done; });
    await caretIn(app, 'Cook [[insurance');
    await app.keyboard.press('Backspace');
    await app.keyboard.type('e');
    await expect(suggestions(app).last()).toHaveText('Find “insurance”in Paperless, Mealie');
    await app.keyboard.press('ArrowUp');
    await app.keyboard.press('Enter');
    await expect(suggestions(app)).toHaveText(['Car insurance [2026]Paperless · Mar 2, 2026', 'Letter about the carPaperless · Nov 30, 2019', 'Looking in Mealie…']);
    // What was chosen stays chosen when more comes in.
    await app.keyboard.press('ArrowDown');
    go();
    await expect(suggestions(app)).toHaveText(['Car insurance [2026]Paperless · Mar 2, 2026', 'Letter about the carPaperless · Nov 30, 2019', 'Soup with insuranceMealie']);
    await expect(suggestions(app).nth(1)).toHaveAttribute('aria-selected', 'true');
    await app.keyboard.press('ArrowDown');
    await app.keyboard.press('Enter');
    await expect.poll(() => focusedText(app)).toBe(`Cook [Soup with insurance](${recipes.url}/g/home/r/soup) |`);

    const look = async (words: string) => {
      await app.keyboard.type(`[[${words}`);
      await expect(suggestions(app).last()).toContainText('in Paperless, Mealie');
      await app.keyboard.press('ArrowUp');
      await app.keyboard.press('Enter');
    };
    await look('zebra');
    await expect(app.locator('.toast')).toHaveText('Nothing for “zebra” in Paperless or Mealie. Paperless looks for whole words; zebra* finds what begins like that.');
    papers.close();
    await app.keyboard.type(']] ');
    await look('leek');
    await expect(suggestions(app)).toHaveText(['Soup with leekMealie']);
    await expect(app.locator('.toast')).toHaveText(`Paperless: The server can’t reach ${new URL(papers.url).host}`);
    // It is also named when the answer comes from something in between.
    await app.keyboard.press('Escape');
    await app.route('**/api/services/documents?in=mealie*', (route) => route.fulfill({ status: 504, body: 'Gateway Timeout' }));
    await app.keyboard.type(']] ');
    await look('leek');
    await expect(app.locator('.toast')).toHaveText(`Paperless: The server can’t reach ${new URL(papers.url).host}. Mealie: The server answered with error 504`);
    await app.unroute('**/api/services/documents?in=mealie*');
    // Without a connection, it is not for each of them to say so.
    await app.context().setOffline(true);
    await app.keyboard.type(']] ');
    await look('pie');
    await expect(app.locator('.toast')).toHaveText('Can’t reach the server');
    await expect(suggestions(app)).toHaveCount(0);
    await app.context().setOffline(false);
  } finally {
    papers.close();
    recipes.close();
  }
});

// The click after a finger goes to what is there by then, the one of a mouse only to what was pressed.
for (const by of ['a mouse', 'a finger']) test(`an answer that comes while a line is pressed with ${by} does not change what that line does`, async ({ device, server }) => {
  const app = await device({ ...(by === 'a finger' && devices['Pixel 7']), viewport: { width: 412, height: 420 } });
  const glass = await app.context().newCDPSession(app);
  const recipes = await mealie();
  try {
    await app.request.post(`${server.url}/api/services`, { data: { mealie: { url: recipes.url, key: 'm-123' } }, headers: { 'x-swanflowy': '1' } });
    const press = async (words: string) => {
      const box = (await suggestions(app).filter({ hasText: words }).boundingBox())!;
      const [x, y] = [box.x + 20, box.y + box.height / 2];
      if (by === 'a finger') return glass.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await app.mouse.move(x, y);
      await app.mouse.down();
    };
    const letGo = async () => {
      if (by === 'a mouse') return app.mouse.up();
      // The click comes a moment after the finger is gone.
      const click = await app.evaluateHandle(() => ({ done: new Promise((done) => { addEventListener('click', () => setTimeout(done, 50), { once: true }); }) }));
      await glass.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await click.evaluate((it) => it.done);
    };
    let go = () => {};
    recipes.hold = new Promise((done) => { go = done; });
    await write(app, 'Cook');
    await app.keyboard.type(' [[leek');
    await suggestions(app).filter({ hasText: 'in Mealie' }).click();
    await press('Looking in Mealie…');
    go();
    await expect(suggestions(app)).toHaveText(['Soup with leek']);
    await letGo();
    await expect(suggestions(app)).toHaveText(['Soup with leek']);
    await expectOutline(app, 'Cook [[leek');

    // The same for where it looks: another device can have set up something else since.
    await app.keyboard.press('Escape');
    await app.evaluate(() => { localStorage.setItem('swanflowy.paperless', 'yes'); localStorage.setItem('swanflowy.mealie', 'no'); });
    let release!: () => void;
    const waiting = new Promise<void>((done) => { release = done; });
    await app.route('**/api/services', async (route) => { await waiting; await route.continue(); });
    const asked: string[] = [];
    app.on('request', (r) => { if (r.url().includes('/api/services/documents')) asked.push(r.url()); });
    await app.keyboard.type(']] [[pie');
    await press('in Paperless');
    release();
    await expect(suggestions(app).last()).toHaveText('Find “pie”in Mealie');
    await letGo();
    await expect(suggestions(app).last()).toHaveText('Find “pie”in Mealie');

    // At the end of the page the list is above the text, and what comes in moves the other lines up.
    await app.unroute('**/api/services');
    await app.evaluate(() => localStorage.setItem('swanflowy.mealie', 'no'));
    const later = new Promise<void>((done) => { release = done; });
    await app.route('**/api/services', async (route) => { await later; await route.continue(); });
    await app.keyboard.press('Escape');
    await app.keyboard.type(']]');
    for (let i = 0; i < 12; i++) { await app.keyboard.press('Enter'); await app.keyboard.type(i < 3 ? 'Tart pan' : 'x'); }
    await app.keyboard.type(' [[tart');
    await expect(suggestions(app).last()).toHaveText('New page “tart”Notes');
    const bottom = async () => { const box = (await suggestions(app).last().boundingBox())!; return Math.round(box.y + box.height); };
    const before = await bottom();
    await press('New page');
    release();
    await expect(suggestions(app).last()).toHaveText('Find “tart”in Mealie');
    expect(await bottom()).toBe(before);
    await letGo();
    await expect(suggestions(app).last()).toHaveText('Find “tart”in Mealie');
    expect(asked).toEqual([]);
  } finally {
    recipes.close();
  }
});

test('a pasted search on an older server only asks Paperless once, even with other apps remembered', async ({ app }) => {
  await write(app, 'Cook');
  await app.evaluate(() => {
    for (const id of ['paperless', 'mealie']) localStorage.setItem('swanflowy.' + id, 'yes');
  });
  // Before 0.25 the server ignores "in" and always answers with documents.
  await app.route('**/api/services', (route) => route.fulfill({ json: { paperless: { url: 'https://papers.example.com' } } }));
  const asked: string[] = [];
  await app.route('**/api/services/documents?*', (route) => {
    asked.push(new URL(route.request().url()).searchParams.get('in')!);
    return route.fulfill({ json: [{ title: 'Car insurance', url: 'https://papers.example.com/1' }] });
  });
  await app.keyboard.insertText(' [[insurance');
  await suggestions(app).filter({ hasText: 'in Paperless, Mealie' }).click();
  await expect(suggestions(app)).toHaveText(['Car insurancePaperless']);
  expect(asked).toEqual(['paperless']);
  await expect(app.locator('.toast')).toContainText('Mealie');
  await expectOutline(app, 'Cook [[insurance');
});

test('with a server that knows nothing of Paperless, there is no such part and no such line', async ({ app, server }) => {
  await app.evaluate(() => localStorage.setItem('swanflowy.paperless', 'yes'));
  let release!: () => void;
  const waiting = new Promise<void>((done) => { release = done; });
  await app.route('**/api/services', async (route) => {
    await waiting;
    await route.fulfill({ json: { titles: true } });
  });
  await write(app, 'Pay');
  await app.keyboard.type(' [[insurance');
  await expect(suggestions(app)).toHaveText(['New page “insurance”Notes', 'Find “insurance”in Paperless']);
  await app.keyboard.press('ArrowUp');
  // What was chosen does not become something else under the finger.
  release();
  await expect.poll(() => app.evaluate(() => localStorage.getItem('swanflowy.paperless'))).toBe('no');
  await app.keyboard.press('Enter');
  await expect(app.locator('.toast')).toHaveText('Paperless is not set up yet. Add it in the settings.');
  await expectOutline(app, 'Pay [[insurance');
  await app.keyboard.type('s');
  await expect(suggestions(app)).toHaveText(['New page “insurances”Notes']);
  await app.goto(`${server.url}/#/settings`);
  await part(app, 'Voice notes');
  await expect(app.getByRole('heading', { name: 'Links' })).toBeVisible();
  for (const name of ['Paperless', 'Mealie', 'Homebox', 'Linkding']) await expect(app.getByRole('heading', { name })).toHaveCount(0);
});
