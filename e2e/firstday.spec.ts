import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { devices } from '@playwright/test';
import { Outline } from '@swanflowy/core';
import { bullet, caretIn, choose, day, exchange, expect, expectOutline, focusedText, holdWrites, menu, outlineOf, PASSWORD, pasteFiles, PNG, synced, test, withFiles, write } from './fixtures.ts';

// What people ran into who used it for the first time, and what went wrong on a bad day.

const search = (page: import('@playwright/test').Page) => page.locator('.search input');

test('a search looks everywhere, and in one list when asked to', async ({ app }) => {
  await write(app, `
    Groceries
      milk
    Trip
      tickets
  `);
  await bullet(app, 'Trip').locator('.bullet').click();
  await search(app).fill('milk');
  await expectOutline(app, `
    Groceries
      milk
  `);
  const only = app.getByRole('button', { name: 'Only in Trip' });
  await only.click();
  await expect(app.getByText('Nothing here matches “milk”.')).toBeVisible();
  await search(app).fill('tickets');
  await expectOutline(app, 'tickets');
  await expect(only).toHaveAttribute('aria-pressed', 'true');
  await only.click();
  await expectOutline(app, `
    Trip
      tickets
  `);
  // Back undoes the search in the box too, also while the caret is in it.
  await search(app).focus();
  await app.goBack();
  await expect(app.locator('.title .text')).toHaveText('Trip');
  await expect(search(app)).toHaveValue('');
  // So does emptying the box.
  await search(app).fill('milk');
  await expect(bullet(app, 'Groceries')).toBeVisible();
  await search(app).fill('');
  await expect(app.locator('.title .text')).toHaveText('Trip');
  // Notes has its own search scope, even when opened from the old Home bookmark.
  await expect(app.getByRole('navigation').getByRole('link', { name: 'Notes' })).toHaveCount(1);
  await app.locator('aside').getByRole('link', { name: 'Notes' }).click();
  await search(app).fill('milk');
  await expect(bullet(app, 'Groceries')).toBeVisible();
  const notes = app.getByRole('button', { name: 'Only in Notes' });
  await expect(notes).toHaveAttribute('aria-pressed', 'false');
  await notes.click();
  await expect(notes).toHaveAttribute('aria-pressed', 'true');
  await expectOutline(app, 'Groceries\n  milk');
});

test('a search that began on Today goes back there', async ({ app }) => {
  await write(app, 'milk');
  await app.locator('aside').getByText('Today').click();
  await search(app).fill('mil');
  await expectOutline(app, 'milk');
  await app.keyboard.press('Escape');
  await expect(app.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  await expect(search(app)).toHaveValue('');
});

test('the / list works behind a date and a person', async ({ app }) => {
  await write(app, 'Water the plants @every friday');
  await caretIn(app, 'Water');
  await app.keyboard.type(' /priority 1');
  await expect(app.getByRole('option')).toHaveText(['Priority 1']);
  await app.keyboard.press('Enter');
  await expect(bullet(app, 'Water').locator('> .line')).toHaveClass(/p1/);
  await expect(bullet(app, 'Water').locator('.text')).not.toContainText('/');
});

test('an opened to-do can be checked off, and has its menu', async ({ app }) => {
  await write(app, 'Paint the fence\n  buy paint');
  await caretIn(app, 'Paint the fence');
  await app.keyboard.type(' /todo');
  await app.keyboard.press('Enter');
  await bullet(app, 'Paint the fence').locator('> .line .bullet').click();
  const box = app.locator('.title').getByRole('checkbox', { name: 'Paint the fence' });
  await box.click();
  await expect(box).toBeChecked();
  await box.click();
  await expect(box).not.toBeChecked();
  await app.locator('.title').getByRole('button', { name: 'Actions for Paint the fence' }).click();
  await app.getByRole('menuitemradio', { name: 'Priority 2' }).click();
  await expect(app.locator('.title').getByRole('checkbox', { name: 'Paint the fence, priority 2' })).toBeVisible();
});

withFiles('Escape closes a picture even when more code cannot load', async ({ app }) => {
  // Keep the service worker from answering requests for code from its cache.
  await app.context().addInitScript(() => Reflect.deleteProperty(Navigator.prototype, 'serviceWorker'));
  await app.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.unregister());
  await app.reload();
  await write(app, 'Holiday');
  await caretIn(app, 'Holiday');
  await pasteFiles(app, 'red.png');
  const photo = app.getByRole('button', { name: 'Enlarge red.png' });
  await expect(photo).toBeVisible();
  await app.route('**/assets/*.js', (route) => route.fulfill({ status: 404 }));
  await photo.focus();
  await app.keyboard.press('Enter');
  const large = app.getByRole('dialog', { name: 'red.png' });
  await expect(large.getByRole('button', { name: 'Close' })).toBeFocused();
  await app.keyboard.press('Escape');
  await expect(large).toHaveCount(0);
  await expect(photo).toBeFocused();
});

withFiles('a picture opens on the whole screen, and a tap closes it', async ({ app }) => {
  await write(app, 'Holiday');
  await caretIn(app, 'Holiday');
  await pasteFiles(app, 'red.png');
  const picture = app.locator('.picture');
  await picture.locator('img').click({ position: { x: 5, y: 40 } });
  const large = app.getByRole('dialog', { name: 'red.png' });
  await expect.poll(async () => (await large.boundingBox())?.height).toBe(await app.evaluate(() => innerHeight));
  await large.locator('img').click();
  await expect(large).toHaveCount(0);
  await picture.locator('img').click({ position: { x: 5, y: 40 } });
  await app.keyboard.press('Escape');
  await expect(large).toHaveCount(0);
  await picture.hover();
  await picture.getByRole('button', { name: 'Remove red.png' }).click();
  await expect(picture).toHaveCount(0);
});

test('Tab goes into the outline, and Escape lets go of it', async ({ app }) => {
  await write(app, `
    One
    Two
  `);
  await app.getByRole('banner').locator('button').last().focus();
  await app.keyboard.press('Tab');
  await expect.poll(() => focusedText(app)).toMatch(/^\|?Notes\|?$/);
  await app.keyboard.press('ArrowDown');
  await expect.poll(() => focusedText(app)).toMatch(/^\|?One\|?$/);
  await app.keyboard.press('ArrowDown');
  await expect.poll(() => focusedText(app)).toContain('Two');
  await app.keyboard.press('Escape');
  await app.keyboard.press('Escape');
  await app.keyboard.press('Tab');
  await expect(app.getByRole('button', { name: 'Add bullet' })).toBeFocused();
  await expectOutline(app, `
    One
    Two
  `);
});

test('a card can be taken anywhere with a mouse, and a click still puts the caret in it', async ({ app }) => {
  await write(app, `
    Plan
      Doing
        write the letter
      Done
        old card
  `);
  await caretIn(app, 'Plan');
  await app.keyboard.type(' /board');
  await app.keyboard.press('Enter');
  const card = app.locator('.card', { hasText: 'write the letter' }).locator('.text');
  await card.click();
  await expect.poll(() => focusedText(app)).not.toBeNull();
  await app.locator('.column', { hasText: 'Done' }).last().locator('.column-title .text').click();
  const from = (await card.boundingBox())!;
  const to = (await app.locator('.card', { hasText: 'old card' }).boundingBox())!;
  await app.mouse.move(from.x + 30, from.y + 8);
  await app.mouse.down();
  await app.mouse.move(to.x + 40, to.y + to.height - 4, { steps: 8 });
  await app.mouse.up();
  await expect(app.locator('.column').last().locator('.card')).toHaveText([/old card/, /write the letter/]);
  expect(await app.evaluate(() => String(getSelection()))).toBe('');
});

test('a board moves along when a card is taken to its edge', async ({ app }) => {
  await write(app, ['Plan', ...Array.from({ length: 8 }, (_, i) => `  Column ${i}\n    card ${i}`)].join('\n'));
  await caretIn(app, 'Plan');
  await app.keyboard.type(' /board');
  await app.keyboard.press('Enter');
  const last = app.locator('.card', { hasText: 'card 7' });
  await expect(last).not.toBeInViewport();
  const from = (await app.locator('.card', { hasText: 'card 0' }).boundingBox())!;
  await app.mouse.move(from.x + 30, from.y + 12);
  await app.mouse.down();
  await app.mouse.move(1190, from.y + 12, { steps: 6 });
  await expect(last).toBeInViewport({ ratio: 1 });
  const to = (await last.boundingBox())!;
  await app.mouse.move(to.x + 40, to.y + to.height - 4, { steps: 6 });
  await app.mouse.up();
  await expect(app.locator('.column').last().locator('.card')).toHaveText([/card 7/, /card 0/]);
});

test('on a phone the date dialog fits, and boxes are easy to hit', async ({ device }) => {
  const phone = await device({ ...devices['Pixel 7'] });
  await phone.getByRole('button', { name: 'Start writing' }).tap();
  await phone.keyboard.type(`Call Ana @${day(1)} 09:00 every week`);
  const row = bullet(phone, 'Call Ana');
  await phone.locator('h1').first().evaluate(() => (document.activeElement as HTMLElement).blur());
  await row.locator('.date').tap();
  const dialog = phone.getByRole('dialog', { name: 'Date' });
  for (const name of ['Remove', 'Cancel', 'Save']) await expect(dialog.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
  await expect(dialog).toContainText('Tomorrow 9:00 AM, every');
  await dialog.getByRole('button', { name: 'Remove' }).tap();
  await expect(row.locator('.text')).toHaveText('Call Ana');

  await caretIn(phone, 'Call Ana');
  await phone.keyboard.type(' /todo');
  await phone.keyboard.press('Enter');
  const box = (await row.getByRole('checkbox').boundingBox())!;
  await phone.touchscreen.tap(box.x - 6, box.y + box.height / 2);
  await expect(row.getByRole('checkbox')).toBeChecked();
  await phone.touchscreen.tap(box.x + box.width + 8, box.y + box.height / 2);
  await expect(row.getByRole('checkbox')).not.toBeChecked();

  await phone.evaluate(() => { location.hash = '#/settings'; });
  await expect(phone.getByRole('button', { name: 'Quick add' })).toHaveCount(0);
});

test('the journal page has a place to write', async ({ app }) => {
  await app.locator('aside').getByText('Journal').click();
  await app.getByRole('button', { name: 'Mood' }).click();
  await app.getByRole('button', { name: 'Mood: good' }).click();
  await expect(app.locator('.day')).toContainText('Today');
  await app.getByRole('button', { name: 'Write about today…' }).click();
  await app.keyboard.type('First snow');
  await app.keyboard.press('ControlOrMeta+Enter');
  await expect(app.locator('.day')).toContainText('First snow');
  await expect(app.getByRole('button', { name: 'Write more about today…' })).toBeVisible();
});

/** Keeps what is on a page as soon as the page is there, before anything has been asked for. */
const noteFirst = () => new MutationObserver((_, me) => {
  const page = document.querySelector('.page');
  if (!page) return;
  me.disconnect();
  document.documentElement.dataset.first = page.textContent!;
}).observe(document, { childList: true, subtree: true });
const first = (page: import('@playwright/test').Page) => page.evaluate(() => document.documentElement.dataset.first);

test('reminders that are off are asked about until there is an answer', async ({ app, device }) => {
  // A real browser starts with "default"; the one for tests says "denied" unless it is told otherwise.
  await app.addInitScript(() => Object.defineProperty(Notification, 'permission', { get: () => 'default' }));
  await app.addInitScript(noteFirst);
  await app.reload();
  await write(app, `Medicine @${day(1)} 09:00`);
  await expect(app.locator('.toast')).toContainText('Get a notification');
  await app.keyboard.press('ControlOrMeta+j');
  await app.keyboard.type('Milk');
  await app.keyboard.press('Enter');
  await app.reload();
  await expect(app.locator('.toast')).toContainText('Get a notification');
  await app.locator('aside').getByText('Today').click();
  await expect(app.getByText('Reminders are off on this device.')).toBeVisible();
  await app.reload();
  await expect(app.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  expect(await first(app)).toContain('Reminders are off on this device.');
  await app.getByRole('button', { name: 'Leave them off' }).click();
  await expect(app.getByText('Reminders are off on this device.')).toHaveCount(0);
  await app.reload();
  await expect(app.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  await app.waitForTimeout(1800);
  await expect(app.locator('.toast')).toHaveCount(0);
  // Another device has an answer of its own.
  const other = await device();
  await other.locator('aside').getByText('Today').click();
  await expect(other.getByText('Reminders are off on this device.')).toBeVisible();
});

/** As much of Android as these tests take. It thinks for a while before it says whether notifications are allowed. */
const madeUpAndroid = () => {
  const methods = ['addListener', 'schedule', 'connect', 'answered', 'arrived', 'permission', 'request', 'speech', 'setStyle'].map((name) => ({ name, rtype: name === 'addListener' ? 'callback' : 'promise' }));
  const handedOver: unknown[] = [];
  Object.assign(window, {
    handedOver,
    androidBridge: {},
    Capacitor: {
      PluginHeaders: ['App', 'Phone', 'Reminders', 'SystemBars'].map((name) => ({ name, methods })),
      nativePromise: (_plugin: string, method: string, options: unknown) => new Promise((done) => {
        if (method === 'schedule') handedOver.push(options);
        if (method === 'connect' && (options as { url: string }).url) {
          sessionStorage.setItem('atConnect', JSON.stringify(handedOver.at(-1)));
        }
        if (method === 'request') sessionStorage.setItem('state', 'granted');
        const answered: { id: string }[] = JSON.parse(sessionStorage.getItem('answered') ?? '[]');
        if (method === 'arrived') {
          const gone = (options as { done: { id: string }[] }).done.map((d) => d.id);
          sessionStorage.setItem('answered', JSON.stringify(answered.filter((d) => !gone.includes(d.id))));
        }
        setTimeout(() => done({ state: sessionStorage.getItem('state') ?? 'ask', done: answered }), 500);
      }),
      nativeCallback: (_plugin: string, _method: string, { eventName }: { eventName: string }, tell: (data: unknown) => void) => {
        addEventListener(eventName, (e) => tell((e as CustomEvent).detail));
        return Promise.resolve('id');
      },
    },
  });
};
/** The lists of reminders that Android got since the page was loaded. */
const handedOver = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as { handedOver: {
    reminders: { title: string }[]; pending: { id: string; at: string }[]; unsent: boolean; behind: boolean; ahead: number;
  }[] }).handedOver);

test('the widget and tile keep unfinished words through Back, apart from shares', async ({ page, server }) => {
  await page.addInitScript(madeUpAndroid);
  await page.goto(server.url + '/#/');
  await page.getByRole('button', { name: /this phone only/ }).click();
  await expect(page.locator('.outline')).toBeVisible();
  const add = (text = '', picture = false) => page.evaluate(({ text, picture }) => {
    const files = picture ? [{ path: '/icon-192.png', name: 'photo.png', type: 'image/png' }] : [];
    dispatchEvent(new CustomEvent('add', { detail: { as: 'todo', voice: false, text, files } }));
  }, { text, picture });
  const box = page.getByRole('dialog', { name: 'Quick add' });
  const field = box.getByRole('textbox');
  const back = async () => {
    await page.evaluate(() => dispatchEvent(new Event('backButton')));
    await expect(box).toHaveCount(0);
  };
  await add();
  await field.fill('Pick up the tickets');
  await back();
  await add('Shared words');
  await expect(field).toHaveValue('Shared words');
  await back();
  await add('', true);
  await expect(box.getByRole('button', { name: 'Remove photo.png' })).toBeVisible();
  await expect(field).toHaveValue('');
  await back();
  await add();
  await expect(field).toHaveValue('Pick up the tickets');
});

test('Today says at once that reminders are off, and does not move when the phone confirms it', async ({ browser, server }) => {
  const context = await browser.newContext(devices['Pixel 7']);
  await context.addInitScript(madeUpAndroid);
  await context.addInitScript(noteFirst);
  const phone = await context.newPage();
  await phone.goto(`${server.url}/#/`);
  await phone.getByRole('button', { name: 'Use it on this phone only for now' }).click();
  await write(phone, `Medicine @${day(1)} 09:00`);
  const hint = phone.getByText('Reminders are off on this device.');
  await phone.evaluate(() => { location.hash = '#/today'; });
  await expect(hint).toBeVisible();
  await phone.reload();
  await expect(hint).toBeVisible();
  expect(await first(phone)).toContain('Reminders are off on this device.');
  const choices = await Promise.all(['Turn on', 'Leave them off'].map(async (name) => {
    const button = phone.getByRole('button', { name, exact: true });
    const rect = (await button.boundingBox())!;
    expect(rect.height).toBeGreaterThanOrEqual(44);
    return rect;
  }));
  expect(choices[0]!.y).toBe(choices[1]!.y);
  // It was allowed elsewhere in the app. Then it is not there for a moment either.
  await phone.goto(`${server.url}/#/`);
  await phone.reload();
  await phone.locator('.toast').getByRole('button', { name: 'Allow' }).click();
  await expect.poll(() => phone.evaluate(() => localStorage.getItem('swanflowy.permission'))).toBe('granted');
  await phone.goto(`${server.url}/#/today`);
  await phone.reload();
  await expect(phone.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  expect(await first(phone)).not.toContain('Reminders are off on this device.');
  await context.close();
});

test('a phone without a server can turn on reminders without asking for push status', async ({ page, server }) => {
  await page.addInitScript(madeUpAndroid);
  await page.goto(`${server.url}/#/`);
  await page.getByRole('button', { name: 'Use it on this phone only for now' }).click();
  const push: string[] = [];
  page.on('request', (r) => { if (r.url().endsWith('/api/push')) push.push(r.method()); });
  await page.goto(`${server.url}/#/settings`);
  await page.getByRole('heading', { name: 'Reminders' }).click();
  await page.getByRole('button', { name: 'Allow notifications' }).click();
  await page.getByLabel('Also remind me earlier').selectOption('10 minutes');
  expect((await handedOver(page)).at(-1)).toMatchObject({ ahead: 10 });
  expect(push).toEqual([]);
});

test('the phone hands over its reminders when they change, and not by the clock', async ({ browser, server }) => {
  const context = await browser.newContext(devices['Pixel 7']);
  await context.addInitScript(madeUpAndroid);
  const phone = await context.newPage();
  await phone.clock.install({ time: new Date(`${day()}T12:00:00`) });
  await phone.goto(`${server.url}/#/`);
  await phone.getByRole('button', { name: 'Use it on this phone only for now' }).click();
  await write(phone, `Medicine @${day(1)} 09:00`);
  await phone.clock.runFor(3000);
  const lists = await handedOver(phone);
  // Without a server there is nobody who could know more.
  expect(lists.at(-1)).toMatchObject({ reminders: [{ title: 'Medicine' }], behind: false });
  await phone.clock.runFor(2 * 3_600_000);
  expect(await handedOver(phone)).toHaveLength(lists.length);
  // Also at once when they should ring earlier as well. Android remembers how much, and so does the app.
  expect(lists.at(-1)!.ahead).toBe(0);
  await phone.evaluate(() => { sessionStorage.setItem('state', 'granted'); location.hash = '#/settings'; });
  await phone.getByRole('heading', { name: 'Reminders' }).click();
  await phone.clock.runFor(1000);
  await phone.getByLabel('Also remind me earlier').selectOption('1 hour');
  expect((await handedOver(phone)).at(-1)).toMatchObject({ reminders: [{ title: 'Medicine' }], ahead: 60 });
  await phone.reload();
  await expect.poll(async () => (await handedOver(phone))[0]).toMatchObject({ ahead: 60 });
  await context.close();
});

async function connectedPhone(browser: import('@playwright/test').Browser, url: string, local?: string) {
  // The files of the app come without the rules of the server's pages on a phone.
  const context = await browser.newContext({ ...devices['Pixel 7'], bypassCSP: true });
  await context.addInitScript(madeUpAndroid);
  let answer: 'real' | 'none' | 'signed out' = 'real';
  await context.route('https://notes.example.com/**', async (route) => {
    const headers = { 'access-control-allow-origin': '*' };
    if (answer === 'none') return route.abort();
    if (answer === 'signed out') return route.fulfill({ status: 401, headers, json: { error: 'Not signed in' } });
    const { pathname, search } = new URL(route.request().url());
    const response = await route.fetch({ url: url + pathname + search });
    return route.fulfill({ response, headers: { ...response.headers(), ...headers } });
  });
  const phone = await context.newPage();
  const last = async () => (await handedOver(phone)).at(-1);
  await phone.goto(`${url}/#/`);
  if (local) {
    await phone.getByRole('button', { name: /this phone only/ }).click();
    await write(phone, local);
    await phone.evaluate(() => { location.hash = '#/settings'; });
    await phone.getByRole('heading', { name: 'Your server' }).click();
  }
  await phone.getByLabel('Server address').fill('notes.example.com');
  await phone.getByRole('button', { name: 'Continue' }).click();
  await phone.getByLabel('Password').fill(PASSWORD);
  await phone.getByRole('button', { name: 'Sign in', exact: true }).click();
  return { phone, last, context, respond: (how: typeof answer) => { answer = how; } };
}

test('the phone hands over its reminders made locally before the first server refresh', async ({ app, server, browser }) => {
  await synced(app);
  const at = day(1) + ' 09:00';
  const { phone, context } = await connectedPhone(browser, server.url, 'Train @' + at);
  const saved = () => phone.evaluate(() => JSON.parse(sessionStorage.getItem('atConnect') ?? 'null'));
  await expect.poll(saved).toMatchObject({ reminders: [{ title: 'Train' }], pending: [{ at }] });
  await context.unrouteAll({ behavior: 'ignoreErrors' });
  await context.close();
});

async function changeTime(page: import('@playwright/test').Page) {
  const medicine = bullet(page, 'Medicine');
  await medicine.locator('[data-date]').click();
  const picker = page.getByRole('dialog', { name: 'Date', exact: true });
  await picker.getByLabel('Remind me at').fill('11:00');
  await picker.getByRole('button', { name: 'Save' }).click();
  await expect(medicine.locator('.text')).toHaveText('Medicine @' + day(1) + ' 11:00');
}

test('the phone hands over its reminders before sleeping with changes to just one time', async ({ app, server, browser }) => {
  await write(app, 'Medicine @' + day(1) + ' 09:00\nTea @' + day(1) + ' 10:00');
  await synced(app);
  const { phone, last, context, respond } = await connectedPhone(browser, server.url);
  await expect(bullet(phone, 'Medicine')).toBeVisible();
  const id = (await bullet(phone, 'Medicine').locator('.bullet').getAttribute('href'))!.split('/').at(-1)!;
  respond('none');
  await phone.reload();
  await expect(bullet(phone, 'Tea')).toBeVisible();
  // The phone can suspend timers before the usual 1.5 seconds are up.
  await phone.clock.install();
  await phone.clock.pauseAt(new Date(Date.now() + 2000));
  const leave = () => phone.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Reflect.deleteProperty(document, 'visibilityState');
  });
  await caretIn(phone, 'Tea', 0);
  await phone.keyboard.type('Green ');
  await leave();
  expect(await last()).toMatchObject({ unsent: true, behind: true, pending: [] });
  await changeTime(phone);
  await leave();
  const pending = [{ id, at: day(1) + ' 09:00' }, { id, at: day(1) + ' 11:00' }];
  expect((await last())?.reminders).toMatchObject([{ title: 'Green Tea' }, { title: 'Medicine' }]);
  expect((await last())?.pending).toEqual(pending);
  await phone.clock.resume();
  await phone.reload();
  await expect.poll(last).toMatchObject({ pending, behind: true });
  // A failed request may still need a timer to retry. Suspend the phone only once sync is in flight.
  await context.route('**/api/sync', async (route) => {
    await phone.clock.pauseAt(new Date(Date.now() + 8000));
    await phone.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await route.fallback();
  }, { times: 1 });
  respond('real');
  await phone.evaluate(() => dispatchEvent(new Event('online')));
  await expect.poll(last).toMatchObject({ pending: [], unsent: false, behind: false });
  expect(await phone.evaluate(() => document.visibilityState)).toBe('hidden');
  await context.unrouteAll({ behavior: 'ignoreErrors' });
  await context.close();
});

test('the phone says when it may know less than the server, and keeps a “Done” for what it does not know yet', async ({ app, server, browser }) => {
  await synced(app);
  const { phone, last, context, respond } = await connectedPhone(browser, server.url);
  await write(phone, `Medicine @${day(1)} 09:00`);
  await expect.poll(last).toMatchObject({ reminders: [{ title: 'Medicine' }], unsent: false, behind: false });

  // Meanwhile the closed app may have fetched more than this page knows.
  respond('none');
  await phone.reload();
  await expect(bullet(phone, 'Medicine')).toBeVisible();
  expect((await handedOver(phone))[0]).toMatchObject({ reminders: [{ title: 'Medicine' }], behind: true });
  // On the notification of such a one, somebody pressed Done.
  await expect(bullet(app, 'Medicine')).toBeVisible();
  // The phone recognizes this bullet, but still has the old time for it.
  const moved = (await bullet(app, 'Medicine').locator('.bullet').getAttribute('href'))!.split('/').at(-1)!;
  await changeTime(app);
  await caretIn(app, 'Medicine');
  await app.keyboard.press('Enter');
  await app.keyboard.type(`Water @${day(1)} 10:00 `);
  await expect.poll(() => outlineOf(app).then((lines) => lines.map((line) => line.trim()))).toEqual([
    `Medicine @${day(1)} 11:00`, `Water @${day(1)} 10:00`,
  ]);
  const id = (await bullet(app, 'Water').locator('.bullet').getAttribute('href'))!.split('/').at(-1)!;
  const when = { time: Date.now(), now: `${day()} 12:00` };
  await phone.evaluate((done) => sessionStorage.setItem('answered', JSON.stringify(done)), [
    { id, at: `${day(1)} 10:00`, ...when }, { id: moved, at: `${day(1)} 11:00`, ...when },
  ]);
  const left = () => phone.evaluate(() => sessionStorage.getItem('answered'));
  const comeBack = async () => {
    await phone.evaluate(() => dispatchEvent(new Event('focus')));
    await phone.waitForTimeout(1200);
  };
  await comeBack();
  expect(await left()).toContain(id);
  expect(await left()).toContain(moved);
  respond('real');
  await phone.evaluate(() => dispatchEvent(new Event('online')));
  await expect.poll(last).toMatchObject({ behind: false });
  await expect(bullet(phone, 'Water')).toBeVisible();
  await comeBack();
  expect(await left()).toBe('[]');
  await expect(bullet(phone, 'Water').locator('.line').first()).toHaveClass(/done/);
  await expect(bullet(phone, 'Medicine').locator('.line').first()).toHaveClass(/done/);

  // A last successful sync can finish as the page comes back, just before it learns it was signed out.
  const resumed = phone.waitForResponse((r) => r.url().endsWith('/api/sync') && r.ok());
  await phone.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await resumed;
  respond('signed out');
  await phone.evaluate(() => dispatchEvent(new Event('online')));
  await expect(phone.getByText('This device is signed out.')).toBeVisible();
  await caretIn(phone, 'Medicine');
  await phone.keyboard.type('!');
  await expect.poll(last).toMatchObject({ unsent: true, behind: true });
  await context.unrouteAll({ behavior: 'ignoreErrors' });
  await context.close();
});

// scripts/try-apk.sh extracts the exact WebView assets on either side of the in-place install.
const apks = process.env.APK_UPGRADE;
if (apks) test('an APK update keeps an offline table edit, file and reminder across two restarts', async ({ app, server, browser }) => {
  test.slow();
  await write(app, 'Groceries\n  Item\n    Count\n  Apples\n    1\nErrands');
  await menu(app, 'Groceries', 'Show as table');
  await synced(app);

  // The phone always has its own files, even when it cannot reach the server.
  const context = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' });
  await context.addInitScript(madeUpAndroid);
  let version = 'before';
  let offline = false;
  await context.route('https://localhost/**', async (route) => {
    const { pathname, search } = new URL(route.request().url());
    if (pathname.startsWith('/api/')) {
      if (offline) return route.abort();
      return route.fulfill({ response: await route.fetch({ url: server.url + pathname + search }) });
    }
    return route.fulfill({ path: join(apks, version, 'assets/public', pathname === '/' ? 'index.html' : pathname) });
  });
  const start = async () => {
    const page = await context.newPage();
    await page.goto('https://localhost/#/');
    return page;
  };
  let phone = await start();
  await phone.getByLabel('Server address').fill('localhost');
  await phone.getByRole('button', { name: 'Continue' }).click();
  await phone.getByLabel('Password').fill(PASSWORD);
  await phone.getByRole('button', { name: 'Sign in', exact: true }).click();
  // The earlier app still has Home. Open the same Notes list that the updated app shows at #/.
  await phone.evaluate(() => { location.hash = '#/notes'; });
  const cells = ['Item', 'Count', 'Apples'];
  await expect(phone.locator('.cell .text')).toHaveText([...cells, '1']);
  await synced(phone);

  offline = true;
  await caretIn(phone, '1');
  await phone.keyboard.type('2');
  await caretIn(phone, 'Errands');
  await phone.keyboard.press('Enter');
  const at = day(1) + ' 09:00';
  await phone.keyboard.type('Collect order @' + at);
  await pasteFiles(phone, 'order.txt');
  const reminder = { title: 'Collect order', at };
  const saved = async () => {
    await expect(phone.locator('.cell .text')).toHaveText([...cells, '12']);
    await expect(phone.locator('.attachment')).toHaveText([/order\.txt/]);
    await expect.poll(async () => (await handedOver(phone)).at(-1)).toMatchObject({ reminders: [reminder], unsent: true });
  };
  await saved();

  for (let i = 0; i < 2; i++) {
    await phone.close();
    version = 'after';
    phone = await start();
    await saved();
  }
  await expect(app.locator('.cell .text')).toHaveText([...cells, '1']);
  await expect(app.locator('.attachment')).toHaveCount(0);

  offline = false;
  await phone.evaluate(() => dispatchEvent(new Event('online')));
  await synced(phone);
  await expect.poll(async () => (await handedOver(phone)).at(-1)).toMatchObject({ reminders: [reminder], unsent: false });
  await expect(app.locator('.cell .text')).toHaveText([...cells, '12']);
  await expect(app.locator('.attachment')).toHaveText([/order\.txt/]);
  const copy = new Outline();
  await exchange(copy, app, server);
  const rows = [...copy.walk()];
  expect(rows.map((r) => r.text)).toEqual(['Notes', 'Groceries', ...cells, '12', 'Errands', 'Collect order @' + at]);
  expect(rows.flatMap((r) => r.files)).toMatchObject([{ name: 'order.txt' }]);
  const file = rows.at(-1)!.files[0]!;
  expect(await (await app.request.get(server.url + '/api/files/' + file.hash)).text()).toBe('milk');
  // The long poll for the next edit is still waiting.
  await context.unrouteAll({ behavior: 'ignoreErrors' });
  await context.close();
});

/** A browser that may show notifications, and writes them down instead: the title, or also its text and its tag. */
const madeUpNotifications = () => {
  Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
  // Tests get a private window. Chrome sends nothing to one, and complains when it is asked to.
  Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', { get: () => null, configurable: true });
  const [shown, all] = [[] as string[], [] as object[]];
  Object.assign(window, { shown, all });
  ServiceWorkerRegistration.prototype.showNotification = async (title, options) => {
    shown.push(title);
    all.push({ body: options!.body, tag: options!.tag });
  };
};

test('a laptop that slept through a reminder shows it when it wakes up', async ({ device }) => {
  const laptop = await device();
  await laptop.addInitScript(madeUpNotifications);
  // The clock can be moved without its timers going off, as during sleep.
  await laptop.clock.install({ time: new Date(`${day()}T08:50:00`) });
  await laptop.reload();
  await write(laptop, `Medicine @${day()} 09:00`);
  await laptop.clock.runFor(3000);
  await laptop.clock.setSystemTime(new Date(`${day()}T09:40:00`));
  await laptop.clock.runFor(61_000);
  await expect.poll(() => laptop.evaluate(() => (window as unknown as { shown: string[] }).shown)).toEqual(['Medicine']);
  await laptop.clock.runFor(130_000);
  expect(await laptop.evaluate(() => (window as unknown as { shown: string[] }).shown)).toEqual(['Medicine']);
});

test('a browser also reminds some minutes earlier, when it is told to', async ({ device }) => {
  const laptop = await device();
  await laptop.addInitScript(madeUpNotifications);
  await laptop.clock.install({ time: new Date(`${day()}T08:40:00`) });
  await laptop.reload();
  await write(laptop, `
    Medicine @${day()} 09:00
    Tea @${day()} 08:45
    Bus @${day()} 12:00
  `);
  const shown = () => laptop.evaluate(() => (window as unknown as { shown: string[] }).shown);
  const said = () => laptop.evaluate(() => (window as unknown as { all: { body: string; tag: string }[] }).all);
  await laptop.evaluate(() => { location.hash = '#/settings'; });
  await laptop.getByRole('heading', { name: 'Reminders' }).click();
  const earlier = laptop.getByLabel('Also remind me earlier');
  await expect(earlier.locator('option:checked')).toHaveText('No');
  await earlier.selectOption('30 minutes');
  await earlier.selectOption('10 minutes');
  // It is too late for the tea, which only rings at its time.
  await laptop.clock.runFor(9 * 60_000);
  await expect.poll(shown).toEqual(['Tea']);
  await laptop.clock.runFor(2 * 60_000);
  await expect.poll(shown).toEqual(['Tea', 'Medicine']);
  await laptop.clock.runFor(10 * 60_000);
  await expect.poll(shown).toEqual(['Tea', 'Medicine', 'Medicine']);
  const [, first, second] = await said();
  expect(first!.body).toMatch(/^9:00\sAM$/);
  expect(second!.body).toBe('Swanflowy');
  expect(first!.tag).not.toBe(second!.tag);
  // It slept through both: then once is enough.
  await laptop.clock.setSystemTime(new Date(`${day()}T12:30:00`));
  await laptop.clock.runFor(61_000);
  await expect.poll(shown).toEqual(['Tea', 'Medicine', 'Medicine', 'Bus']);
  await laptop.clock.runFor(130_000);
  expect(await shown()).toHaveLength(4);
  // The next time it still knows.
  await laptop.reload();
  await laptop.getByRole('heading', { name: 'Reminders' }).click();
  await expect(earlier.locator('option:checked')).toHaveText('10 minutes');
});

test('a browser gets its reminders from the server as well, until it signs out', async ({ device, server }) => {
  const laptop = await device();
  await laptop.addInitScript(madeUpNotifications);
  // There is no push service in a test. This one hands out what the first browser in the standard has, and first refuses, as for an old key.
  const calls: string[] = [];
  await laptop.exposeFunction('tell', (what: string) => void calls.push(what));
  await laptop.addInitScript(() => {
    const { tell } = window as unknown as { tell: (what: string) => Promise<void> };
    let isFirst = true;
    const keys = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
    const made = { toJSON: () => ({ endpoint: 'https://push.example/one', expirationTime: null, keys }), unsubscribe: async () => { await tell('gone'); return true; } };
    const pushManager = {
      getSubscription: async () => made,
      subscribe: async (options: PushSubscriptionOptionsInit) => {
        await tell(`${options.userVisibleOnly} ${String(options.applicationServerKey).length}`);
        if (!isFirst) return made;
        isFirst = false;
        throw new DOMException('Another key', 'InvalidStateError');
      },
    };
    Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', { get: () => pushManager });
  });
  const told: { zone: string; ahead: number }[] = [];
  laptop.on('request', (r) => { if (r.url().endsWith('/api/push') && r.method() === 'POST') told.push(r.postDataJSON() as (typeof told)[number]); });
  await laptop.goto(`${server.url}/#/settings`);
  await laptop.reload();
  await laptop.getByRole('heading', { name: 'Reminders' }).click();
  await expect(laptop.getByText('On, also when Swanflowy is closed, as long as this browser is running.')).toBeVisible();
  expect(calls.splice(0)).toEqual(['true 87', 'gone', 'true 87']);
  await laptop.getByLabel('Also remind me earlier').selectOption('10 minutes');
  await expect.poll(() => told.map(({ zone, ahead }) => [zone, ahead])).toEqual([[expect.stringMatching(/^\w+(\/\w+)*$/), 0], [told[0]!.zone, 10]]);
  await laptop.getByRole('heading', { name: 'Signed-in devices' }).click();
  await laptop.getByRole('button', { name: 'Sign out here' }).click();
  await laptop.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect.poll(() => calls).toEqual(['true 87', 'gone']);
});

for (const what of ['never answers', 'loads the page again', 'refuses']) {
  test(`signing out empties a browser that ${what} when it is asked about push messages`, async ({ device }) => {
    const laptop = await device();
    await laptop.addInitScript(madeUpNotifications);
    await laptop.reload();
    await write(laptop, 'Secret plan');
    await synced(laptop);
    await laptop.evaluate((what) => navigator.serviceWorker.ready.then(() => {
      const getSubscription = () => {
        if (what === 'refuses') return Promise.reject(new DOMException('No', 'NotAllowedError'));
        if (what === 'loads the page again') location.reload();
        return new Promise(() => {});
      };
      Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', { get: () => ({ getSubscription }) });
    }), what);
    await laptop.evaluate(() => { location.hash = '#/settings'; });
    await laptop.getByRole('heading', { name: 'Signed-in devices' }).click();
    await laptop.getByRole('button', { name: 'Sign out here' }).click();
    await laptop.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(laptop.locator('.welcome')).toBeVisible();
  });
}

test('after the password was reset, a browser that has the outline gets back in and keeps what it wrote', async ({ app, server }) => {
  await write(app, 'Before');
  await synced(app);
  await server.stop();
  await caretIn(app, 'Before');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Written meanwhile');
  const said = execFileSync(process.execPath, [fileURLToPath(new URL('../server/dist/server.js', import.meta.url)), 'reset-password'], { env: { ...process.env, DATA_DIR: server.dir } }).toString();
  const code = said.match(/\w{4}-\w{4}-\w{4}/)![0];
  await server.start();
  await app.reload();
  await app.getByLabel('Setup code').fill(code);
  await app.getByLabel(/New password/).fill('another long password');
  await app.getByRole('button', { name: 'Start using Swanflowy' }).click();
  await expect(app.locator('.banner')).toHaveCount(0);
  await synced(app);
  expect(await outlineOf(app)).toEqual(['Before', 'Written meanwhile']);
});

test('on a phone: a to-do in one tap, and outdenting what was just indented', async ({ device }) => {
  const phone = await device(devices['Pixel 7']);
  await write(phone, `
    Trip
      Tickets
      Bags
  `);
  await phone.locator('.text', { hasText: 'Bags' }).tap();
  const todo = phone.getByRole('button', { name: 'To-do', exact: true });
  await todo.tap();
  await expect(bullet(phone, 'Bags').getByRole('checkbox')).toBeVisible();
  await expect(todo).toHaveAttribute('aria-pressed', 'true');
  await todo.tap();
  await expect(bullet(phone, 'Bags').getByRole('checkbox')).toHaveCount(0);

  const [indent, outdent] = ['Indent', 'Outdent'].map((name) => phone.getByRole('button', { name, exact: true })) as [typeof todo, typeof todo];
  await indent.tap();
  await expectOutline(phone, `
    Trip
      Tickets
        Bags
  `);
  await outdent.tap();
  await expectOutline(phone, `
    Trip
      Tickets
      Bags
  `);
  await outdent.tap();
  await expect(outdent).toBeDisabled();
  await indent.tap();
  await expect(outdent).toBeEnabled();
});

test('[ ] and /to-do make a to-do while typing', async ({ app }) => {
  await write(app, `
    Brushes
    Paint
  `);
  await caretIn(app, 'Brushes');
  await app.keyboard.type(' /to-do');
  await expect(app.getByRole('option').first()).toContainText('To-do');
  await app.keyboard.press('Enter');
  await expect(bullet(app, 'Brushes').getByRole('checkbox')).toBeVisible();
  await expect.poll(() => focusedText(app)).toBe('Brushes|');

  await caretIn(app, 'Paint', 0);
  await app.keyboard.type('[ ] ');
  await expect(bullet(app, 'Paint').getByRole('checkbox')).toBeVisible();
  await app.keyboard.type('Buy ');
  await expect.poll(() => focusedText(app)).toBe('Buy |Paint');
});

test('one Back is enough after a search', async ({ app }) => {
  await write(app, `
    Trip
      tickets
  `);
  await bullet(app, 'Trip').locator('.bullet').first().click();
  await expect(app.locator('.title .text')).toHaveText('Trip');
  await search(app).fill('tick');
  await search(app).press('Escape');
  await expect(search(app)).toHaveValue('');
  await expect(app).not.toHaveURL(/q=/);
  await app.goBack();
  await expect(app.locator('.title .text')).toHaveText('Notes');
});

test('a to-do that is moved to another day says so, and can come back', async ({ app }) => {
  await write(app, `Call Ana @${day(0)}`);
  await app.locator('aside').getByText('Today').click();
  await app.getByRole('button', { name: /^Date of Call Ana/ }).click();
  await app.getByRole('button', { name: /^Tomorrow/ }).click();
  await expect(app.locator('.entry')).toHaveCount(0);
  await expect(app.locator('.toast')).toContainText('Tomorrow');
  await app.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(app.locator('.entry', { hasText: 'Call Ana' })).toBeVisible();
});

async function localPhone(page: import('@playwright/test').Page, url: string) {
  await page.addInitScript(madeUpAndroid);
  await page.goto(url + '/#/');
  await page.getByRole('button', { name: /this phone only/ }).click();
  await expect(page.locator('.outline')).toBeVisible();
  return page.getByRole('dialog', { name: 'Quick add' });
}

const share = (page: import('@playwright/test').Page, text: string, paths: string[] = [], unreadable = 0) =>
  page.evaluate(({ text, paths, unreadable }) => {
    const files = paths.map((path) => ({ path, name: path.slice(1), type: 'image/png' }));
    dispatchEvent(new CustomEvent('add', { detail: { as: 'note', voice: false, text, files, unreadable } }));
  }, { text, paths, unreadable });

test('Open Today works offline and leaves an unfinished share alone', async ({ page, server }) => {
  const box = await localPhone(page, server.url);
  await write(page, 'Collect the tickets @' + day(0));
  // Only the files bundled with the Android app are available offline.
  await page.route('**/*', (route) => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== server.url || !pathname.startsWith('/assets/')) return route.abort('internetdisconnected');
    return route.fulfill({ path: join('app/dist', pathname) });
  });
  const tap = () => page.evaluate(() => dispatchEvent(new CustomEvent('today')));
  await tap();
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  await expect(page.locator('.entry', { hasText: 'Collect the tickets' })).toBeVisible();
  await expect(box).toHaveCount(0);
  await tap();
  await page.goBack();
  await expect(page.locator('.outline')).toBeVisible();

  await share(page, 'Check the platform');
  const field = box.getByRole('textbox');
  await field.fill('Platform 8');
  await tap();
  await expect(page.getByText('Finish here first, then tap Open Today again.')).toBeVisible();
  await expect(field).toHaveValue('Platform 8');
  await expect(page).toHaveURL(/#\/$/);
});

test('Android learns of a late snooze without asking for permission for old reminders', async ({ page, server }) => {
  await localPhone(page, server.url);
  await write(page, 'Old task @' + day(-3) + ' 09:00');
  await expect.poll(async () => (await handedOver(page)).at(-1)).toMatchObject({ reminders: [{ title: 'Old task' }] });
  await page.evaluate(() => { location.hash = '#/today'; });
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  await expect(page.getByText('Reminders are off on this device.')).toHaveCount(0);
});

test('Android warns before a reload when a share waits behind an empty Quick add', async ({ page, server }) => {
  const box = await localPhone(page, server.url);
  await share(page, '');
  await expect(box.getByRole('textbox')).toHaveValue('');
  await share(page, 'Incoming');
  await expect(box.getByText(/1 share waiting/)).toBeVisible();
  const warns = () => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })));
  await expect.poll(warns).toBe(true);
  await box.getByRole('button', { name: 'Close' }).click();
  await expect(box.getByRole('textbox')).toHaveValue('Incoming');
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(box).toHaveCount(0);
  await expect.poll(warns).toBe(false);
});

// A phone starts without a server login. As in withFiles, WebKit needs a non-private window for IndexedDB files.
const phoneWithFiles = test.extend({
  page: async ({ page, browser, browserName }, use) => {
    if (browserName !== 'webkit') return use(page);
    const context = await browser.browserType().launchPersistentContext('');
    await use(context.pages()[0]!);
    await context.close();
  },
});

phoneWithFiles('Android shares wait in order without replacing an edited share', async ({ page, server }) => {
  const box = await localPhone(page, server.url);
  const field = box.getByRole('textbox');
  await share(page, 'First', ['/icon-192.png']);
  await expect(field).toHaveValue('First');
  await field.fill('First, edited');
  await share(page, 'Second');
  await share(page, 'Third');
  await expect(box.getByRole('status').filter({ hasText: '2 shares waiting' })).toBeVisible();
  await expect(field).toHaveValue('First, edited');
  await expect(box.getByRole('button', { name: 'Remove icon-192.png' })).toBeVisible();
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(field).toHaveValue('Second');
  await expect(box.getByRole('status').filter({ hasText: '1 share waiting' })).toBeVisible();
  await page.evaluate(() => dispatchEvent(new Event('backButton')));
  await expect(field).toHaveValue('Third');
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(box).toHaveCount(0);
  await page.locator('aside').getByRole('link', { name: /^Inbox/ }).click();
  await expect(bullet(page, 'First, edited').locator('img')).toHaveCount(1);
  await expect(bullet(page, 'Third')).toBeVisible();
  await expect(bullet(page, 'Second')).toHaveCount(0);
});

phoneWithFiles('an unreadable Android share reports the missing files and keeps the rest', async ({ page, server }) => {
  const box = await localPhone(page, server.url);
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = async (input, options) => {
      if (String(input).endsWith('/gone.png')) return new Response('', { status: 404 });
      if (String(input).endsWith('/lost.png')) throw new TypeError('Read failed');
      return original(input, options);
    };
  });
  await share(page, 'Keep these', ['/icon-192.png', '/gone.png', '/lost.png'], 1);
  await expect(box.getByRole('alert')).toContainText('3 shared files');
  await expect(box.getByRole('textbox')).toHaveValue('Keep these');
  await expect(box.getByRole('button', { name: /^Remove / })).toHaveCount(1);
  await expect(box.getByRole('button', { name: 'Remove icon-192.png' })).toBeVisible();
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(box).toHaveCount(0);
  await share(page, '', [], 1);
  await expect(box.getByRole('alert')).toContainText('1 shared file');
  await expect(box.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
  await expect(box.getByRole('textbox')).toHaveValue('');
});

test('Android keeps Done until the edit has reached the disk', async ({ page, server }) => {
  await localPhone(page, server.url);
  const at = day(1) + ' 09:00';
  await write(page, 'Medicine @' + at);
  const row = bullet(page, 'Medicine');
  const id = (await row.locator('.bullet').getAttribute('href'))!.split('/').at(-1)!;
  await holdWrites(page);
  const left = () => page.evaluate(() => sessionStorage.getItem('answered'));
  await page.evaluate((done) => {
    sessionStorage.setItem('answered', JSON.stringify([done]));
    dispatchEvent(new Event('focus'));
    dispatchEvent(new Event('focus'));
  }, { id, at, time: Date.now(), now: day() + ' 12:00' });
  await expect(row.locator('.line').first()).toHaveClass(/done/);
  expect(await left()).toContain(id);
  await page.evaluate(() => { sessionStorage.release = 'yes'; });
  await expect.poll(left).toBe('[]');
  await page.reload();
  await expect(row.locator('.line').first()).toHaveClass(/done/);
});

test('a later Android share waits for the first photo to finish opening', async ({ page, server }) => {
  const box = await localPhone(page, server.url);
  const field = box.getByRole('textbox');
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = async (input, options) => {
      if (String(input).endsWith('/icon-192.png')) await new Promise<void>((done) =>
        addEventListener('read-photo', () => done(), { once: true }));
      return original(input, options);
    };
  });
  await share(page, 'First', ['/icon-192.png']);
  await share(page, 'Second');
  await page.evaluate(() => dispatchEvent(new Event('read-photo')));
  await expect(field).toHaveValue('First');
  await expect(box.getByRole('button', { name: 'Remove icon-192.png' })).toBeVisible();
  await field.press('Escape');
  await expect(field).toHaveValue('Second');
});

test('a full Android disk keeps Done available through a restart', async ({ page, server }) => {
  await localPhone(page, server.url);
  const at = day(1) + ' 08:00';
  await write(page, 'Train @' + at);
  await page.reload();
  const row = bullet(page, 'Train');
  const id = (await row.locator('.bullet').getAttribute('href'))!.split('/').at(-1)!;
  await page.evaluate((done) => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'ops') throw new DOMException('Disk full', 'QuotaExceededError');
      return put.apply(this, args);
    };
    sessionStorage.setItem('answered', JSON.stringify([done]));
    dispatchEvent(new Event('focus'));
  }, { id, at, time: Date.now(), now: day() + ' 12:00' });
  const left = () => page.evaluate(() => sessionStorage.getItem('answered'));
  await expect(row.locator('.line').first()).toHaveClass(/done/);
  await expect(page.locator('.toast')).toContainText('save your edits');
  expect(await left()).toContain(id);
  await page.reload();
  await expect.poll(left).toBe('[]');
  await expect(row.locator('.line').first()).toHaveClass(/done/);
});

phoneWithFiles('the Android photo chooser can be canceled and retried offline while file attachments stay unrestricted', async ({ page, server }) => {
  const box = await localPhone(page, server.url);
  await page.getByRole('button', { name: 'Add a page…' }).click();
  await page.getByLabel('Moments').fill('Kim');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Write one down' }).click();
  const words = box.getByLabel('What is on your mind?');
  await words.fill('First concert');
  await page.context().setOffline(true);
  for (const name of ['Add photos', 'Attach file']) {
    const button = box.getByRole('button', { name });
    await expect(button).toBeVisible();
    const waiting = page.waitForEvent('filechooser');
    await button.click();
    const chooser = await waiting;
    expect(chooser.isMultiple()).toBe(true);
    expect(await chooser.element().getAttribute('accept') ?? '').toBe(name === 'Add photos' ? 'image/*' : '');
    await chooser.setFiles([]);
    await expect(words).toHaveValue('First concert');
    await expect(box.getByRole('button', { name: /^Remove / })).toHaveCount(0);
  }
  await choose(page, () => box.getByRole('button', { name: 'Add photos' }).click(),
    { name: 'stage.png', mimeType: 'image/png', buffer: PNG });
  await expect(box.getByRole('button', { name: 'Remove stage.png' })).toBeVisible();
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  const photo = page.getByRole('button', { name: 'Enlarge stage.png' });
  await expect(photo).toHaveJSProperty('naturalWidth', 10);

  // Reload the app bundle from localhost. The phone still has no sync server.
  await page.context().setOffline(false);
  await page.reload();
  await expectOutline(page, 'First concert');
  await expect(photo).toHaveJSProperty('naturalWidth', 10);
  await photo.click();
  const fullSize = page.getByRole('dialog', { name: 'stage.png' }).locator('img');
  await expect(fullSize).toHaveJSProperty('naturalWidth', 10);
});
