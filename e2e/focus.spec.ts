import { devices, type Page } from '@playwright/test';
import { formatDate } from '@swanflowy/core';
import { bullet, caretIn, expect, expectOutline, focusedText, inMenu, menu, outlineOf, synced, test, write } from './fixtures.ts';

/** Silence of a certain length, by which a song can be told from the others. */
function song(seconds: number) {
  const rate = 8000;
  const size = Math.round(rate * seconds);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + size, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate, 28);
  head.writeUInt16LE(1, 32);
  head.writeUInt16LE(8, 34);
  head.write('data', 36);
  head.writeUInt32LE(size, 40);
  return Buffer.concat([head, Buffer.alloc(size, 128)]);
}
const sound = (name: string, buffer: Buffer) => ({ name, mimeType: 'audio/wav', buffer });

async function attach(page: Page, text: string, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), menu(page, text, 'Attach file…')]);
  await chooser.setFiles(files);
  await expect(bullet(page, text).locator('.attachment')).toHaveCount(files.length);
}

/** The player is no part of the page, so the page has to remember what was told to play. */
async function listenIn(page: Page) {
  await page.addInitScript(() => {
    const { play } = HTMLMediaElement.prototype;
    HTMLMediaElement.prototype.play = function () {
      if (!this.isConnected) (window as unknown as { player: HTMLMediaElement }).player = this;
      return play.call(this);
    };
  });
  await page.reload();
}
/** How long the song is that plays now, in seconds; null when it is quiet. */
const playing = (page: Page) => page.evaluate(() => {
  const { player } = window as unknown as { player?: HTMLMediaElement };
  return player && !player.paused && player.readyState ? Math.round(player.duration) : null;
});
const loudness = (page: Page) => page.evaluate(() => (window as unknown as { player: HTMLMediaElement }).player.volume);
/** It is in the menu of a page, and in the list for / wherever one writes. */
async function focus(page: Page) {
  await page.locator('.title .more').click();
  await inMenu(page, 'Focus').click();
}
async function typeFocus(page: Page) {
  await page.keyboard.type('/focus');
  await page.keyboard.press('Enter');
}
const endFocus = (page: Page) => page.getByRole('button', { name: 'End Focus' });

test('Focus leaves only the page, and writing goes on as always', async ({ app }) => {
  await write(app, `
    Monday
      Rain all day`);
  await caretIn(app, 'Rain');
  await app.keyboard.type(' ');
  await typeFocus(app);
  await expect(endFocus(app)).toBeVisible();
  for (const gone of ['aside', '.trail', '.sync', '.add-top']) await expect(app.locator(gone)).toBeHidden();
  // The caret is still where it was.
  await app.keyboard.type(', and soup');
  await app.keyboard.press('Enter');
  await app.keyboard.type('Early to bed');
  await expectOutline(app, `
    Monday
      Rain all day, and soup
      Early to bed`);

  // What opens over it by keyboard closes first.
  await app.keyboard.press('Control+j');
  await expect(app.getByRole('dialog', { name: 'Quick add' })).toBeVisible();
  await app.keyboard.press('Escape');
  await expect(app.getByRole('dialog')).toHaveCount(0);
  await bullet(app, 'Early').locator('.bullet').click({ button: 'right' });
  await expect(app.getByRole('menu')).toBeVisible();
  await app.keyboard.press('Escape');
  await expect(app.getByRole('menu')).toHaveCount(0);
  // So does a search, which has its field for as long as it is there.
  await app.keyboard.press('Control+f');
  await app.keyboard.type('soup');
  await expect.poll(() => outlineOf(app)).toEqual(['Monday', '  Rain all day, and soup']);
  await expect(app.getByLabel('Search', { exact: true })).toBeInViewport();
  await app.keyboard.press('Escape');
  await expect.poll(async () => (await outlineOf(app)).length).toBe(3);
  await expect(endFocus(app)).toBeVisible();

  await caretIn(app, 'Early', 5);
  await app.keyboard.press('Escape');
  await expect(app.locator('aside')).toBeVisible();
  expect(await focusedText(app)).toBe('Early| to bed');
  // It is nowhere in the address, and a page that is loaded again is a normal one.
  await menu(app, 'Early', 'Focus');
  await expect(endFocus(app)).toBeVisible();
  await expect(app).toHaveURL(/#\/$/);
  await app.reload();
  await expect(app.locator('aside')).toBeVisible();
});

test('what is being read stays where it is when Focus begins and ends', async ({ app }) => {
  const words = 'A line that goes on for longer than the window is wide, so that it takes more lines when there is less room for it than before. '.repeat(3);
  await write(app, Array.from({ length: 40 }, (_, i) => `${i} ${words}`.trim()).join('\n'));
  // The caret is in the last one, out of sight.
  await bullet(app, '25 A').evaluate((el) => scrollTo(0, el.getBoundingClientRect().top + scrollY - 70));
  const top = () => bullet(app, '25 A').evaluate((el) => Math.round(el.getBoundingClientRect().top));
  const before = await top();
  // During that Playwright scrolls the page to find the button.
  const dissolved = () => expect.poll(() => app.evaluate(() => document.documentElement.matches(':active-view-transition'))).toBe(false);
  const width = await app.locator('main').evaluate((el) => el.clientWidth);
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    await app.emulateMedia({ reducedMotion });
    await menu(app, '25 A', 'Focus');
    await expect.poll(() => app.locator('main').evaluate((el) => el.clientWidth)).toBeLessThan(width);
    expect(Math.abs(await top() - before)).toBeLessThan(3);
    await dissolved();
    await endFocus(app).click();
    await expect(app.locator('aside')).toBeVisible();
    expect(Math.abs(await top() - before)).toBeLessThan(3);
    await dissolved();
  }
});

test('a day in Focus on a phone: the bar for writing is there, and Back ends it', async ({ device, server }) => {
  const phone = await device(devices['Pixel 7']);
  await phone.goto(`${server.url}/#/${formatDate(new Date())}`);
  await focus(phone);
  await expect(endFocus(phone)).toBeVisible();
  await expect(phone.getByRole('button', { name: 'Quick add' })).toBeHidden();
  await phone.getByRole('button', { name: 'Start writing' }).tap();
  await phone.keyboard.type('A quiet morning');
  await expect(phone.getByRole('toolbar', { name: 'Edit bullet' })).toBeVisible();
  await expect(phone.getByRole('group', { name: 'Music' })).toHaveCount(0);
  expect(await focusedText(phone)).toBe('A quiet morning|');
  await phone.goBack();
  await expect(phone.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
  await expect(phone.locator('.title')).toBeVisible();
  await expectOutline(phone, 'A quiet morning');
  // One more leaves the page.
  await phone.goBack();
  await expect(phone).toHaveURL(/#\/$/);
});

test('music: every song once, on every page, and also without a connection', async ({ app }) => {
  await listenIn(app);
  await write(app, `
    Songs
      More of them
    Plans`);
  await attach(app, 'Songs', [sound('One.wav', song(31)), sound('Two.wav', song(32)), sound('Broken.mp3', Buffer.from('no music'))]);
  await attach(app, 'More of them', [sound('Three.wav', song(33))]);
  await synced(app);
  // Only where there is something to play.
  await bullet(app, 'Plans').locator('.bullet').click({ button: 'right' });
  await expect(app.getByRole('menuitem', { name: 'Attach file…' })).toBeVisible();
  await expect(app.getByRole('menuitem', { name: 'Play as music' })).toHaveCount(0);
  await app.keyboard.press('Escape');
  await menu(app, 'Songs', 'Play as music');
  const heard: (number | null)[] = [];
  const another = async () => {
    await expect.poll(async () => { const now = await playing(app); return now !== null && now !== heard.at(-1); }).toBe(true);
    heard.push(await playing(app));
  };
  await another();
  // It comes in softly, and stays quiet until its owner wants it louder.
  await expect.poll(() => loudness(app), { timeout: 8000 }).toBeCloseTo(0.25);
  await bullet(app, 'Plans').locator('.bullet').click();
  await expect(app.locator('.title .text')).toHaveText('Plans');
  expect(await playing(app)).toBe(heard[0]);
  for (let i = 1; i < 6; i++) {
    await app.getByRole('button', { name: 'Next song' }).click();
    await another();
  }
  // The broken one is passed over.
  expect(heard.slice(0, 3).sort()).toEqual([31, 32, 33]);
  expect(heard.slice(3).sort()).toEqual([31, 32, 33]);
  // At its end the next one begins.
  await app.evaluate(() => { const { player } = window as unknown as { player: HTMLMediaElement }; player.currentTime = player.duration - 0.1; });
  await another();

  await app.getByLabel('Volume').fill('1');
  await expect.poll(() => loudness(app)).toBe(1);
  await app.getByRole('button', { name: 'Pause the music' }).click();
  expect(await playing(app)).toBeNull();
  await expect(app.getByRole('group', { name: 'Music' })).toHaveCount(0);
  await app.locator('.toast').getByRole('button', { name: 'Play' }).click();
  await expect.poll(() => playing(app)).toBe(heard.at(-1));

  // Another time it begins with Focus. What was played before is on this device.
  await app.reload();
  expect(await playing(app)).toBeNull();
  await app.context().setOffline(true);
  await focus(app);
  await expect.poll(() => playing(app)).toBeGreaterThan(30);
  await expect(app.getByLabel('Volume')).toHaveValue('1');
  await app.keyboard.press('Escape');
  await expect(endFocus(app)).toHaveCount(0);
  await expect(app.getByRole('group', { name: 'Music' })).toBeVisible();
  await app.context().setOffline(false);
});

test('music on a device that has only some of the songs, when the server does not answer', async ({ app, device, server }) => {
  await write(app, 'Songs');
  await attach(app, 'Songs', [31, 32, 33].map((n) => sound(`${n}.wav`, song(n))));
  await synced(app);
  const other = await device();
  await listenIn(other);
  await menu(other, 'Songs', 'Play as music');
  // The one that plays, and the next.
  await expect.poll(() => other.evaluate(() => new Promise<number>((done) => {
    indexedDB.open('swanflowy').onsuccess = ({ target }) => {
      const db = (target as IDBOpenDBRequest).result;
      const count = db.transaction('blobs').objectStore('blobs').count();
      count.onsuccess = () => { db.close(); done(count.result); };
    };
  }))).toBe(2);
  await other.route('**/api/files/**', () => {}); // no answer, for as long as it takes
  await server.stop();
  await expect(other.locator('.sync')).toHaveAttribute('aria-label', /^Offline/, { timeout: 15_000 });
  let before = await playing(other);
  for (let i = 0; i < 4; i++) {
    await other.getByRole('button', { name: 'Next song' }).click();
    await expect.poll(async () => { const now = await playing(other); return now !== null && now !== before; }).toBe(true);
    before = await playing(other);
  }
});

test('when none of the songs can be played, the music says so and stops', async ({ app }) => {
  await listenIn(app);
  await write(app, 'Songs');
  await attach(app, 'Songs', ['A', 'B', 'C'].map((name) => sound(`${name}.mp3`, Buffer.from(`no music ${name}`))));
  await menu(app, 'Songs', 'Play as music');
  await expect(app.locator('.toast')).toContainText('None of this music can be played');
  await expect(app.getByRole('group', { name: 'Music' })).toHaveCount(0);
  await menu(app, 'Songs', 'Don’t play as music');
  await bullet(app, 'Songs').locator('> .line .bullet').click();
  await focus(app);
  await expect(endFocus(app)).toBeVisible();
  await expect(app.getByRole('group', { name: 'Music' })).toHaveCount(0);
});

test('the music waits while someone speaks, or something else is played', async ({ app }) => {
  await listenIn(app);
  await write(app, 'Songs');
  await attach(app, 'Songs', [sound('One.wav', song(31)), sound('Two.wav', song(32))]);
  await menu(app, 'Songs', 'Play as music');
  await expect.poll(() => playing(app)).toBeGreaterThan(30);

  await app.getByRole('button', { name: 'Add a page…' }).click();
  await app.getByLabel('Moments').fill('Kim');
  await app.keyboard.press('Enter');
  const box = app.getByRole('dialog', { name: 'Quick add' });
  await app.getByRole('button', { name: 'Write one down' }).click();
  await box.getByRole('button', { name: 'Speak' }).click();
  await expect(box.getByRole('status')).toHaveText('0:01');
  expect(await playing(app)).toBeNull();
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  await expect.poll(() => playing(app)).toBeGreaterThan(30);
  expect(await loudness(app)).toBeLessThan(0.2);
  // Also when nothing comes of it.
  await app.getByRole('button', { name: 'Write one down' }).click();
  await box.getByRole('button', { name: 'Speak' }).click();
  await expect(box.getByRole('status')).toHaveText('0:01');
  expect(await playing(app)).toBeNull();
  await app.keyboard.press('Escape');
  await expect.poll(() => playing(app)).toBeGreaterThan(30);
  await app.keyboard.press('Escape');

  // A song that is played in the page itself, until someone goes to another page.
  await app.locator('aside').getByRole('link', { name: 'Home' }).click();
  await app.getByRole('button', { name: 'Play One.wav' }).click();
  await expect.poll(() => app.locator('audio').evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0);
  expect(await playing(app)).toBeNull();
  await app.locator('aside').getByRole('link', { name: 'Upcoming' }).click();
  await expect.poll(() => playing(app)).toBeGreaterThan(30);
});
