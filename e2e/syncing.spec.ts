import { devices, type Browser } from '@playwright/test';
import { caretIn, expect, expectOutline, menu, outlineOf, part, PASSWORD, synced, test, write, type TestServer } from './fixtures.ts';

test('first visit: setup code, password, and signing in again', async ({ page, server }) => {
  await page.goto(server.url);
  await page.getByLabel('Setup code').fill('AAAA-AAAA-AAAA');
  await page.getByLabel(/password/i).fill(PASSWORD);
  await expect(page.getByLabel(/password/i)).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Show what is typed' }).click();
  await expect(page.getByLabel(/password/i)).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('alert')).toContainText('not right');
  await page.getByLabel('Setup code').fill(server.code.toLowerCase());
  await page.getByRole('button', { name: 'Start' }).click();
  await write(page, 'Secret plan');
  await synced(page);
  await page.locator('aside').getByText('Settings').click();
  await part(page, 'Signed-in devices');
  await page.getByRole('button', { name: 'Sign out here' }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.locator('.welcome')).toBeVisible();
  await page.getByLabel(/password/i).fill('wrong password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('Wrong password');
  await page.getByLabel(/password/i).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expectOutline(page, 'Secret plan');
});

test('two devices see each other’s edits within a moment', async ({ app, device }) => {
  const other = await device();
  await write(app, `
    Shared
      One
  `);
  await expectOutline(other, `
    Shared
      One
  `);
  await caretIn(other, 'One');
  await other.keyboard.press('Enter');
  await other.keyboard.type('Two');
  await expectOutline(app, `
    Shared
      One
      Two
  `);
  // Both type in the same bullet at once; neither loses anything.
  await synced(app);
  await caretIn(app, 'One', 0);
  await caretIn(other, 'One');
  await Promise.all([app.keyboard.type('Left ', { delay: 40 }), other.keyboard.type(' right', { delay: 40 })]);
  for (const page of [app, other]) {
    await expect.poll(async () => (await outlineOf(page))[1]).toMatch(/Left/);
    await expect.poll(async () => (await outlineOf(page))[1]).toMatch(/right/);
  }
  expect(await outlineOf(app)).toEqual(await outlineOf(other));
});

test('works offline, starts offline, and catches up', async ({ app, device, server }) => {
  const other = await device();
  await write(app, `
    List
      Base
  `);
  await expectOutline(other, `
    List
      Base
  `);
  await synced(app);
  await app.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await app.context().setOffline(true);
  await caretIn(app, 'Base');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Written offline');
  await app.reload();
  await expectOutline(app, `
    List
      Base
      Written offline
  `);
  await expect(app.locator('.sync')).toHaveClass(/offline/);
  await caretIn(other, 'Base');
  await other.keyboard.type(' camp');
  await synced(other);
  await app.context().setOffline(false);
  for (const page of [app, other]) {
    await expectOutline(page, `
      List
        Base camp
        Written offline
    `);
  }
  await server.stop();
  await expect(app.locator('.sync')).toHaveClass(/offline/);
  await caretIn(app, 'List');
  await app.keyboard.type(' x');
  await server.start();
  await expect.poll(async () => (await outlineOf(other))[0], { timeout: 20_000 }).toBe('List x');
});

test('what was moved out of a list offline stays when another device deletes that list for good', async ({ app, device }) => {
  const other = await device();
  await write(app, `
    Trip
      Hotel
      Flight
        Seat 12A
  `);
  await synced(app);
  await expect.poll(() => outlineOf(other)).toHaveLength(4);
  await app.context().setOffline(true);
  await caretIn(app, 'Flight');
  await app.keyboard.press('Shift+Tab');
  await expectOutline(app, `
    Trip
      Hotel
    Flight
      Seat 12A
  `);
  await menu(other, 'Trip', 'Delete');
  await other.locator('aside').getByRole('link', { name: 'Trash' }).click();
  await other.getByRole('button', { name: 'Empty trash' }).click();
  await other.getByRole('button', { name: 'Really delete' }).click();
  await synced(other);
  await other.goto(app.url());
  await expectOutline(other, '');
  await app.context().setOffline(false);
  for (const page of [app, other]) {
    await expectOutline(page, `
      Flight
        Seat 12A
    `);
  }
});

test('two tabs of one browser stay the same, also without a connection', async ({ app }) => {
  await write(app, 'One');
  await synced(app);
  const tab = await app.context().newPage();
  await tab.goto(app.url());
  await expectOutline(tab, 'One');
  await app.context().setOffline(true);
  await caretIn(app, 'One');
  await app.keyboard.type(' two');
  await expectOutline(tab, 'One two');
  await caretIn(tab, 'One');
  await tab.keyboard.press('Enter');
  await tab.keyboard.type('three');
  await expectOutline(app, `
    One two
    three
  `);
  await app.close();
  await tab.context().setOffline(false);
  await synced(tab);
  await tab.reload();
  await expectOutline(tab, `
    One two
    three
  `);
});

/** Signed in at an address without https, where browsers have no locks with which tabs could tell that they are open. */
async function overHttp(server: TestServer, browser: Browser, problems: string[]) {
  const { networkInterfaces } = await import('node:os');
  const address = Object.values(networkInterfaces()).flat().find((i) => i!.family === 'IPv4' && !i!.internal)!.address;
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(String(e.stack)));
  await page.goto(server.url.replace('localhost', address));
  expect(await page.evaluate(() => isSecureContext || 'locks' in navigator)).toBe(false);
  await page.getByLabel('Setup code').fill(server.code);
  await page.getByLabel(/password/i).fill(PASSWORD);
  await page.getByRole('button', { name: 'Start' }).click();
  await write(page, 'One');
  await synced(page);
  return page;
}

test('over plain http on the home network, two open tabs lose nothing', async ({ server, browser, problems }) => {
  const page = await overHttp(server, browser, problems);
  const tab = await page.context().newPage();
  await tab.goto(page.url());
  await expectOutline(tab, 'One');
  await caretIn(page, 'One');
  await caretIn(tab, 'One', 0);
  for (let i = 0; i < 12; i++) {
    await page.keyboard.type(`${i} `, { delay: 30 });
    if (i % 3 === 0) await tab.keyboard.type('x', { delay: 30 });
  }
  const last = 'xxxxOne0 1 2 3 4 5 6 7 8 9 10 11';
  for (const p of [page, tab]) await expect.poll(async () => (await outlineOf(p))[0]?.trim()).toBe(last);
  await page.context().close();
});

for (const how of ['stands still', 'is behind the Back button']) {
  test(`over plain http, a tab that ${how} while another one sends its words loses none after that`, async ({ server, browser, problems }) => {
    const page = await overHttp(server, browser, problems);
    await page.route('**/api/**', (route) => route.abort());
    await caretIn(page, 'One');
    await page.keyboard.type(' two');
    // What it tried to send is closed already. This is about what comes after that.
    await expect(page.locator('.sync')).toHaveAttribute('aria-label', /offline/i);
    await page.keyboard.type(' three');
    const debug = await page.context().newCDPSession(page);
    if (how === 'stands still') {
      // It stops at the question who is there. What the other tab says after that is lost.
      await debug.send('Debugger.enable');
      await debug.send('Debugger.pause');
    } else {
      // Safari keeps such a page, but tells it nothing. Chrome would load it again.
      await page.evaluate(() => {
        document.dispatchEvent(new Event('visibilitychange'));
        Object.defineProperty(MessageEvent.prototype, 'data', { value: { ops: [], confirmed: [] } });
      });
    }
    const tab = await page.context().newPage();
    await tab.goto(page.url());
    await expectOutline(tab, 'One two three');
    await synced(tab);
    if (how === 'stands still') await debug.send('Debugger.disable');
    await caretIn(page, 'One two three');
    await page.keyboard.type(' four');
    await page.unroute('**/api/**');
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await synced(page);
    for (const p of [page, tab]) await expectOutline(p, 'One two three four');
    await page.context().close();
  });
}

test('over plain http, what is typed while the page is busy is kept when another tab sends its words', async ({ server, browser, problems }) => {
  const page = await overHttp(server, browser, problems);
  const tab = await page.context().newPage();
  await tab.goto(page.url());
  await expectOutline(tab, 'One');
  await page.route('**/api/**', (route) => route.abort());
  await caretIn(page, 'One');
  await page.keyboard.type(' two');
  await expect(page.locator('.sync')).toHaveAttribute('aria-label', /offline/i);
  await page.keyboard.type(' three');
  await expectOutline(tab, 'One two three');
  // The other tab asks who is there, and is answered too late. The keys that waited come even before that question.
  const busy = page.evaluate(() => new Promise<void>((done) => setTimeout(() => {
    for (const until = Date.now() + 1500; Date.now() < until;);
    done();
  })));
  const sent = tab.waitForResponse('**/api/sync');
  await tab.evaluate(() => dispatchEvent(new Event('online')));
  const typed = page.keyboard.type(' four');
  await sent;
  await Promise.all([busy, typed]);
  await page.unroute('**/api/**');
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await synced(page);
  for (const p of [page, tab]) await expectOutline(p, 'One two three four');
  await page.context().close();
});

test('a phone: touch, toolbar, long texts fit', async ({ device }) => {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];
  const phone = await device({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });
  await write(phone, `
    Groceries
      Milk
      Some very long text that has to wrap around on the narrow screen of a phone, with averyveryveryverylongwordwithoutanyspacesinitwhatsoever
    Work
  `);
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await phone.locator('.text', { hasText: 'Work' }).tap();
  await phone.getByRole('button', { name: 'Indent', exact: true }).tap();
  await expect.poll(async () => (await outlineOf(phone)).at(-1)).toBe('  Work');
  await phone.getByRole('button', { name: 'Move up' }).tap();
  await expect.poll(async () => (await outlineOf(phone)).indexOf('  Work')).toBe(2);
  await phone.getByRole('button', { name: 'To-do' }).tap();
  await phone.getByRole('checkbox', { name: 'Work' }).tap();
  await expect.poll(async () => (await outlineOf(phone))[2]).toBe('  x Work');
  await phone.locator('.text', { hasText: 'Work' }).tap();
  await phone.getByRole('button', { name: 'Undo' }).tap();
  await expect.poll(async () => (await outlineOf(phone))[2]).toBe('  Work');
  await phone.locator('.text', { hasText: 'Milk' }).evaluate((el) => el.blur());
  await phone.getByRole('button', { name: 'Collapse' }).tap();
  await expectOutline(phone, '+ Groceries');
  await phone.getByRole('button', { name: 'Menu' }).tap();
  await phone.locator('aside').getByText('Upcoming').tap();
  await expect(phone.locator('aside')).not.toBeInViewport();
  await expect(phone.locator('.page')).toBeVisible();
});

test('phone keyboards that build words letter by letter', async ({ device }) => {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];
  const phone = await device({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });
  const other = await device();
  await write(phone, `
    Buy
      Later
  `);
  await expectOutline(other, `
    Buy
      Later
  `);
  const keys = await phone.context().newCDPSession(phone);
  const compose = async (word: string) => {
    for (let i = 1; i <= word.length; i++) {
      await keys.send('Input.imeSetComposition', { text: word.slice(0, i), selectionStart: i, selectionEnd: i });
    }
  };
  await caretIn(phone, 'Buy');
  await phone.keyboard.type(' ');
  await compose('**bread**');
  // Another device edits the same bullet while the word is not finished yet.
  await caretIn(other, 'Buy', 0);
  await other.keyboard.type('Go ');
  await synced(other);
  await phone.waitForTimeout(600);
  await keys.send('Input.insertText', { text: '**bread**' });
  await phone.keyboard.type(' #sh');
  await compose('op');
  await keys.send('Input.insertText', { text: 'op' });
  for (const page of [phone, other]) await expect.poll(async () => (await outlineOf(page))[0]).toBe('Go Buy **bread** #shop');

  // Enter and Backspace arrive as input events, without a key.
  const fire = (inputType: string) => phone.evaluate((inputType) =>
    document.activeElement!.dispatchEvent(new InputEvent('beforeinput', { inputType, bubbles: true, cancelable: true })), inputType);
  await caretIn(phone, 'Later');
  await fire('insertParagraph');
  await compose('Milk');
  await keys.send('Input.insertText', { text: 'Milk' });
  await expect.poll(async () => (await outlineOf(phone)).slice(1)).toEqual(['  Later', '  Milk']);
  await caretIn(phone, 'Milk', 0);
  await fire('deleteContentBackward');
  await expect.poll(async () => (await outlineOf(phone)).slice(1)).toEqual(['  LaterMilk']);
});

test('the Android app asks the server for nothing while something else is in front of it', async ({ app, server, browser }) => {
  const context = await browser.newContext(devices['Pixel 7']);
  // As much of Android as this takes: what the app calls there does nothing.
  await context.addInitScript(() => {
    const methods = ['addListener', 'schedule', 'connect', 'answered', 'permission', 'speech', 'setStyle'].map((name) => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' }));
    Object.assign(window, {
      androidBridge: {},
      Capacitor: {
        PluginHeaders: ['App', 'Phone', 'Reminders', 'SystemBars'].map((name) => ({ name, methods })),
        nativePromise: () => Promise.resolve({ done: [] }), nativeCallback: () => Promise.resolve('id'),
      },
    });
  });
  // The app is at https://localhost on a phone, and the server at an address of its own.
  const asked: string[] = [];
  let isDown = false;
  await context.route(/^https:\/\/(localhost|notes\.example\.com)\//, async (route) => {
    const { host, pathname, search } = new URL(route.request().url());
    if (host !== 'localhost') asked.push(pathname);
    if (host !== 'localhost' && isDown) return route.abort();
    const response = await route.fetch({ url: server.url + pathname + search, headers: { ...(await route.request().allHeaders()), host, 'x-forwarded-proto': 'https' } });
    await (host === 'localhost' ? route.fulfill({ body: await response.body(), contentType: response.headers()['content-type'] }) : route.fulfill({ response }));
  });
  const phone = await context.newPage();
  await phone.clock.install();
  await phone.goto('https://localhost/');
  await phone.getByLabel('Server address').fill('notes.example.com');
  await phone.getByRole('button', { name: 'Continue' }).click();
  await phone.getByLabel('Password').fill(PASSWORD);
  await phone.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect.poll(() => asked).toContain('/api/wait');
  await phone.evaluate(() => { location.hash = '#/'; });
  await write(phone, 'From the phone');
  const show = (state: 'hidden' | 'visible') => phone.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', { get: () => state, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);

  // What was typed last still goes out.
  await show('hidden');
  await expectOutline(app, 'From the phone');
  asked.length = 0;
  await app.keyboard.press('Control+j');
  await app.keyboard.type('From the laptop');
  await app.keyboard.press('Enter');
  await synced(app);
  const wait = async (minutes: number) => {
    for (let i = 0; i < minutes; i++) {
      await phone.clock.fastForward('01:00');
      await phone.waitForTimeout(400);
    }
  };
  await wait(2);
  expect(asked).toEqual([]);

  await show('visible');
  await phone.evaluate(() => { location.hash = '#/inbox'; });
  await expectOutline(phone, 'From the laptop');
  await expect.poll(() => asked).toContain('/api/wait');
  // Away from home, where the server can't be reached: after one more try it is left alone too.
  isDown = true;
  await show('visible');
  await expect(phone.locator('.sync')).toHaveAttribute('aria-label', /^Offline/);
  await show('hidden');
  await wait(1);
  asked.length = 0;
  await wait(2);
  expect(asked).toEqual([]);
  await context.unrouteAll({ behavior: 'ignoreErrors' });
  await context.close();
});

test('the page is locked down', async ({ page, server }) => {
  const answer = await page.request.get(server.url);
  const policy = answer.headers()['content-security-policy'] ?? '';
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain("frame-ancestors 'none'");
  expect((await page.request.post(`${server.url}/api/sync`, { data: {}, headers: { 'x-swanflowy': '1' } })).status()).toBe(401);
});
