import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, expect, type BrowserContextOptions, type FileChooser, type Page } from '@playwright/test';
import { addDays, formatDate, type Outline } from '@swanflowy/core';

export { expect };
export const PASSWORD = 'correct horse battery';
export const HERE = fileURLToPath(new URL('..', import.meta.url));

export const isMac = process.platform === 'darwin';
/** Open a bullet, and go up. */
export const [OPEN, UP] = isMac ? ['Meta+.', 'Meta+,'] : ['Alt+ArrowRight', 'Alt+ArrowLeft'];

/** So many days from today. */
export const day = (days = 0) => formatDate(addDays(new Date(), days));

const freePort = () => new Promise<number>((done) => {
  const probe = createServer().listen(0, () => {
    const { port } = probe.address() as { port: number };
    probe.close(() => done(port));
  });
});

/** A picture of 10 by 10 pixels. */
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC', 'base64');

/** Silence of a certain length, by which a song can be told from the others. */
export function song(seconds: number) {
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

/** The built server with a data folder of its own. */
export class TestServer {
  url = '';
  code = '';
  /** The folders in which this server, and the app that it hands out, were built. */
  builtIn = { server: HERE, app: HERE };
  readonly dir = mkdtempSync(join(tmpdir(), 'swanflowy-e2e-'));
  private child?: ChildProcess;
  private port = 0;

  /** The first time on a free port. When somebody else takes that before the server does, on another one. */
  async start(tries = 3): Promise<void> {
    const port = this.port || await freePort();
    try {
      await this.startOn(port);
      this.port = port;
    } catch (error) {
      if (this.port || tries === 1 || !/EADDRINUSE/.test(String(error))) throw error;
      await this.start(tries - 1);
    }
  }

  private async startOn(port: number) {
    this.url = `http://localhost:${port}`;
    this.child = spawn(process.execPath, [join(this.builtIn.server, 'server/dist/server.js')], {
      env: { ...process.env, DATA_DIR: this.dir, PORT: String(port), STATIC_DIR: join(this.builtIn.app, 'app/dist') },
    });
    await new Promise<void>((done, fail) => {
      let out = '';
      this.child!.stdout!.on('data', (d) => {
        out += d;
        this.code = out.match(/\w{4}-\w{4}-\w{4}/)?.[0] ?? this.code;
        // The code is printed after the port, and only the first time.
        if (/running on port/.test(out) && this.code) done();
      });
      this.child!.stderr!.on('data', (d) => {
        out += d;
        process.stderr.write(`[server] ${d}`);
      });
      this.child!.on('close', (c) => fail(new Error(`The server stopped (${c}): ${out}`)));
    });
  }

  async stop() {
    const child = this.child;
    if (!child || child.exitCode !== null) return;
    await new Promise((done) => {
      child.on('exit', done);
      child.kill();
    });
  }

  async dispose() {
    await this.stop();
    rmSync(this.dir, { recursive: true, force: true });
  }
}

/** What Chromium and WebKit write when there is no connection, which is what many tests are about, and what WebKit does not know. */
const EXPECTED = /Failed to load resource|ERR_|^Fetch API cannot load \S+( due to access control checks)?\.$|"interactive-widget" not recognized/;
/** WebKit's own note on a request that ended while the page went away. Playwright takes it for an error of the page, and adds where it was asked. */
const LEFT = /^Fetch API cannot load \S+ due to access control checks\.\n/;
/** The same in Firefox, for a font. The number says that it was stopped. */
const LEFT_FONT = /downloadable font: download failed .* status=2152398850 /;
/** Firefox asks each page for an icon. Those that the server writes itself have none, and may not load anything. */
const NO_ICON = /blocked the loading of a resource \(img-src\) at \S+\/favicon\.ico/;

interface Fixtures {
  webkitProfile: 'private' | 'files' | 'routes';
  server: TestServer;
  /** Opens another signed-in device. */
  device: (options?: BrowserContextOptions) => Promise<Page>;
  /** One signed-in device with an empty outline. */
  app: Page;
  /** Problems the page reports; every test fails when there are any. */
  problems: string[];
}

// The outline can be ready before the last image loads in a new tab.
export async function openOutline(page: Page, url: string) {
  await page.goto(url, { waitUntil: 'commit' });
  await page.waitForSelector('.outline');
}

export const test = base.extend<Fixtures>({
  webkitProfile: 'private',
  problems: async ({}, use) => {
    const problems: string[] = [];
    await use(problems);
    expect(problems, 'errors in the page').toEqual([]);
  },
  server: async ({}, use) => {
    const server = new TestServer();
    await server.start();
    await use(server);
    await server.dispose();
  },
  device: async ({ browser, browserName, server, problems, webkitProfile }, use, info) => {
    const contexts: { close: () => Promise<void> }[] = [];
    let ready = false;
    await use(async (options = {}) => {
      const { viewport, locale, timezoneId } = info.project.use;
      // The others don't know these names, and stop at them.
      const permissions = browserName === 'chromium' ? ['clipboard-read', 'clipboard-write'] : [];
      const settings = { viewport, locale, timezoneId, permissions, ...options };
      // WebKit cannot save files in a private window. An empty path gives each device its own temporary profile.
      const context = browserName === 'webkit' && webkitProfile !== 'private'
        ? await browser.browserType().launchPersistentContext('', settings)
        : await browser.newContext(settings);
      contexts.push(context);
      // In WebKit a service worker hides requests from page.route. Model a browser without one for those tests.
      if (browserName === 'webkit' && webkitProfile === 'routes') {
        await context.addInitScript(() => Reflect.deleteProperty(Navigator.prototype, 'serviceWorker'));
      }
      const headers = { 'x-swanflowy': '1' };
      const answer = await context.request.post(`${server.url}/api/${ready ? 'login' : 'setup'}`, {
        data: { password: PASSWORD, code: server.code, device: 'Test' }, headers,
      });
      expect(answer.ok(), await answer.text()).toBe(true);
      ready = true;
      const page = context.pages()[0] ?? await context.newPage();
      page.on('pageerror', (e) => { if (!LEFT.test(String(e.stack))) problems.push(String(e.stack)); });
      page.on('console', (m) => { if (m.type() === 'error' && !EXPECTED.test(m.text()) && !LEFT_FONT.test(m.text()) && !NO_ICON.test(m.text())) problems.push(m.text()); });
      // Without an address a phone starts on Today.
      await openOutline(page, `${server.url}/#/`);
      return page;
    });
    for (const c of contexts) await c.close();
  },
  app: async ({ device }, use) => use(await device()),
});

export const withFiles = test.extend({ webkitProfile: 'files' });

/**
 * What is on the page, as indented lines. Marks: x done, + collapsed, ~ mirror, > selected; `| note` behind the text.
 */
export const outlineOf = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.rows > .row')].map((row) => {
  const line = row.querySelector('.line')!;
  const has = (c: string) => line.classList.contains(c);
  const marks = (row.classList.contains('selected') ? '>' : '') + (has('done') ? 'x' : '') + (has('closed') ? '+' : '') + (has('mirror') ? '~' : '');
  const note = line.querySelector('.note')?.textContent;
  return '  '.repeat(Number((row as HTMLElement).style.getPropertyValue('--depth'))) + (marks ? `${marks} ` : '') +
    line.querySelector('.text')!.textContent + (note ? ` | ${note}` : '');
}));

export const lines = (text: string) => {
  const all = text.replace(/^\n|\n\s*$/g, '').split('\n');
  const margin = Math.min(...all.filter((l) => l.trim()).map((l) => l.search(/\S/)));
  return all.map((l) => l.slice(margin));
};

export const expectOutline = (page: Page, text: string) => expect.poll(() => outlineOf(page)).toEqual(text ? lines(text) : []);

/** Pastes as the clipboard would: text, or files that are pictures or texts by their names. */
export const paste = (page: Page, text: string, html = '', files: string[] = []) => page.evaluate(([text, html, files, png]) => {
  const data = new DataTransfer();
  if (text) data.setData('text/plain', text);
  if (html) data.setData('text/html', html);
  for (const name of files) {
    data.items.add(name.endsWith('.png') ? new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], name, { type: 'image/png' }) : new File(['milk'], name, { type: 'text/plain' }));
  }
  const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
  // Firefox leaves the data out of an event that a page made itself.
  Object.defineProperty(event, 'clipboardData', { value: data });
  document.activeElement!.dispatchEvent(event);
}, [text, html, files, PNG.toString('base64')] as const);

export const pasteFiles = (page: Page, ...names: string[]) => paste(page, '', '', names);

/** Fills an empty page with an outline, written as indented lines. */
export async function write(page: Page, text: string) {
  await page.getByRole('button', { name: /^(Add bullet|Start writing)$/ }).click();
  const all = lines(text);
  if (all.length === 1) await page.keyboard.type(all[0]!);
  else await paste(page, all.join('\n'));
  await expect.poll(() => outlineOf(page)).toEqual(all);
}

export const bullet = (page: Page, text: string) => page.locator('.outline .row').filter({ has: page.locator('> .line .text').filter({ hasText: text }) }).first();

/** Puts the caret in a bullet, at the end or at a position. */
export async function caretIn(page: Page, text: string, at?: number, field: 'text' | 'note' = 'text') {
  await bullet(page, text).locator(`.${field}`).evaluate((el, at) => {
    (el as HTMLElement).focus();
    const selection = getSelection()!;
    selection.selectAllChildren(el);
    selection.collapseToEnd();
    if (at !== undefined) {
      selection.collapse(el, 0);
      for (let i = 0; i < at; i++) selection.modify('move', 'forward', 'character');
    }
  }, at);
}

export const focusedText = (page: Page) => page.evaluate(() => {
  const el = document.activeElement as HTMLElement;
  if (!el?.dataset.field) return null;
  const range = document.createRange();
  range.setStart(el, 0);
  const s = getSelection()!;
  range.setEnd(s.focusNode!, s.focusOffset);
  const at = range.toString().length;
  return `${el.textContent!.slice(0, at)}|${el.textContent!.slice(at)}`;
});

/** The more often syncing failed, the longer the app waits before it tries again. */
export const synced = (page: Page) => expect(page.locator('.sync')).toHaveAttribute('aria-label', 'Everything is synced', { timeout: 20_000 });

export async function menu(page: Page, text: string, command: string) {
  const row = bullet(page, text);
  await row.locator('> .line').hover();
  await row.locator('> .line .more').click();
  if (!(await inMenu(page, command).isVisible())) await inMenu(page, 'More…').click();
  await inMenu(page, command).click();
}

type Files = Parameters<FileChooser['setFiles']>[0];
/** Does what opens the window to choose files, and chooses these. */
export async function choose(page: Page, act: () => Promise<unknown>, files: Files) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), act()]);
  await chooser.setFiles(files);
}
export const attach = (page: Page, text: string, files: Files) => choose(page, () => menu(page, text, 'Attach file…'), files);

/** Syncs an outline that a test made without a browser, as a device of whoever is signed in here. */
export async function exchange(o: Outline, page: Page, server: TestServer) {
  for (let more = true; more; ) {
    const request = o.nextRequest();
    const answer = await page.request.post(`${server.url}/api/sync`, { data: request, headers: { 'x-swanflowy': '1' } });
    expect(answer.ok(), await answer.text()).toBe(true);
    const response = await answer.json();
    o.receive(request, response);
    more = response.more || o.hasUnsent;
  }
}

/** How much of the processor the page takes for one of these, in ms. Unlike the time on a clock, a busy machine adds little to it. */
export async function processorTime(page: Page, ...acts: (() => Promise<unknown>)[]) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable', { timeDomain: 'threadTicks' });
  const spent = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration')!.value * 1000;
  const before = await spent();
  for (const act of acts) {
    await act();
    await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => setTimeout(drawn))));
  }
  const after = await spent();
  await cdp.detach();
  return (after - before) / acts.length;
}

/** A long read holds up writes to the chosen store, as a slow disk does, until `sessionStorage.release` is set or the page is gone. */
export const holdWrites = (page: Page, store: 'ops' | 'meta' = 'ops') => page.evaluate((store) => new Promise<void>((resolve, reject) => {
  delete sessionStorage.release;
  const open = indexedDB.open('swanflowy');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const held = open.result.transaction(store).objectStore(store);
    const hold = () => {
      if (!sessionStorage.release) held.get('unused').onsuccess = hold;
      else open.result.close();
    };
    hold();
    resolve();
  };
}), store);

/** Opens a part of the settings. */
export async function part(page: Page, title: string) {
  const heading = (name: string) => page.locator('.part > summary').getByRole('heading', { name, exact: true });
  await heading('Other services').or(heading('Copy and export')).first().waitFor();
  if (['Calendars', 'Google', 'Weather', 'Links', 'Voice notes', 'LubeLogger', 'Paperless', 'Mealie', 'Homebox', 'Linkding'].includes(title) && !(await heading('Voice notes').isVisible())) await heading('Other services').click();
  await heading(title).click();
}

export const inMenu = (page: Page, command: string) => page.getByRole('menuitemradio', { name: command }).or(page.getByRole('menuitem', { name: command })).first();

export const confirmCopy = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Restore from ZIP' }).click();
