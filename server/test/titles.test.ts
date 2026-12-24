import { rmSync, mkdtempSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addTo, fromText, IDEAS, JOURNAL, NOTES, PRIVATE, remove, setDone } from '@swanflowy/core';
import { Database } from '../src/db.ts';
import { Desk } from '../src/desk.ts';
import { isPublic, titleAt, titleIn, Titles, type TitleOptions } from '../src/titles.ts';
import { listen, shut } from './helpers.ts';

describe('the title of a page', () => {
  const title = (html: string, host = 'www.a.com') => titleIn(html, host);
  it('is the one meant for sharing, or else the usual one, on one line', () => {
    expect(title('<head><title>Heat pumps | A site</title><meta charset=utf-8><meta property="og:title" content="Heat &amp; pumps"></head>')).toBe('Heat & pumps');
    expect(title(`<meta content='It&#39;s &quot;new&quot;' data-x=1 property='og:title'><title>Other</title>`)).toBe('It\'s "new"');
    expect(title('<title data-next-head="">\n  One&nbsp;&ndash;\n two&#x1F600; </title>')).toBe('One – two😀');
    expect(title('<meta property="og:title" content="The A"><title>The A: news for you</title>', 'the-a.com')).toBe('The A');
    expect(title('<meta property="og:title" content="A"><title>A: news for you</title>')).toBe('A: news for you');
    expect(title(`<title>${'long '.repeat(100)}</title>`)).toHaveLength(200);
  });
  it('is not there when the page says no more than its address', () => {
    for (const html of ['', '<p>hello</p>', '<title></title>', '<title>  </title>', '<title>A.com</title>', '<title>a</title>', '<title>never ends']) expect(title(html), html).toBeNull();
    expect(title('<title>The Verge</title>', 'www.theverge.com')).toBeNull();
    expect(title('<title>Robot or human?</title>')).toBeNull();
  });
  it('is found quickly, whatever is in the page', () => {
    const start = performance.now();
    for (const part of ['<meta ', '<title', '<meta property="og:title" content="', '<title>'.padEnd(20), '< ']) titleIn(part.repeat(2_000_000 / part.length), 'a.com');
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

describe('opening a page', () => {
  it('knows what is on the internet and what is at home', () => {
    for (const ip of ['1.1.1.1', '93.184.216.34', '100.63.0.1', '172.32.0.1', '192.167.0.1']) expect(isPublic(ip), ip).toBe(true);
    for (const ip of ['127.0.0.1', '10.0.0.5', '192.168.1.10', '172.17.0.1', '172.31.255.255', '100.100.100.100', '169.254.169.254', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', 'fd00::1', '::ffff:192.168.1.1', '2606:4700::1111', 'a.com', '']) {
      expect(isPublic(ip), ip).toBe(false);
    }
  });
  it('goes nowhere near home, however that is written', async () => {
    let visits = 0;
    const home = createServer((_req, res) => { visits++; res.end('<title>The router</title>'); });
    const { port } = new URL(await listen(home));
    for (const host of ['127.0.0.1', 'localhost', '127.1', '2130706433', '0x7f.1', '0', '[::1]', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', 'user:pw@127.0.0.1']) {
      await expect(titleAt(`http://${host}:${port}/`, AbortSignal.timeout(3000)), host).rejects.toThrow();
    }
    expect(visits).toBe(0);
    await shut(home);
  });
});

describe('reading a page', () => {
  let site: Server;
  let url: string;
  let seen: Record<string, unknown>[];
  /** Everything is at home in a test, so what may be opened is not asked. */
  const read = (path: string, wait = 3000) => titleAt(url + path, AbortSignal.timeout(wait), () => true);
  beforeEach(async () => {
    seen = [];
    site = createServer((req, res) => {
      seen.push(req.headers);
      const html = (body: string | Buffer, headers = {}) => res.writeHead(200, { 'content-type': 'text/html', ...headers }).end(body);
      const page = '<head><title>Caf\u00e9 plans</title></head>';
      const paths: Record<string, () => unknown> = {
        '/': () => html(page),
        '/gzip': () => html(gzipSync(page), { 'content-encoding': 'gzip' }),
        '/br': () => html(brotliCompressSync(page), { 'content-encoding': 'br' }),
        '/broken': () => html('not packed', { 'content-encoding': 'gzip' }),
        '/latin': () => html(Buffer.from(page, 'latin1'), { 'content-type': 'text/html; charset=ISO-8859-1' }),
        '/latin-inside': () => html(Buffer.from(`<meta charset="windows-1252">${page}`, 'latin1')),
        '/odd': () => html(page, { 'content-type': 'text/html; charset=klingon' }),
        '/file': () => res.writeHead(200, { 'content-type': 'application/pdf' }).end(page),
        '/blocked': () => res.writeHead(403, { 'content-type': 'text/html' }).end('<title>Access denied</title>'),
        '/moved': () => res.writeHead(301, { location: '/' }).end(),
        '/around': () => res.writeHead(302, { location: '/around' }).end(),
        '/away': () => res.writeHead(302, { location: 'file:///etc/passwd' }).end(),
        // Never ends, but says what it is called at the start.
        '/endless': () => { res.writeHead(200, { 'content-type': 'text/html' }); res.write(page); },
        '/silent': () => {},
        '/bomb': () => html(gzipSync(Buffer.alloc(200 * 1024 * 1024)), { 'content-encoding': 'gzip' }),
      };
      (paths[req.url!] ?? (() => res.writeHead(404).end()))();
    });
    url = await listen(site);
  });
  afterEach(() => shut(site));

  it('unpacks it, follows where it leads, and stops when it has the title', async () => {
    for (const path of ['/', '/gzip', '/br', '/latin', '/latin-inside', '/odd', '/moved', '/endless']) expect(await read(path), path).toBe('Café plans');
    for (const path of ['/file', '/blocked', '/nothing', '/bomb']) expect(await read(path), path).toBeNull();
    for (const path of ['/around', '/away', '/broken']) await expect(read(path), path).rejects.toThrow();
    await expect(read('/silent', 100)).rejects.toThrow();
  });
  it('does not say who asks', async () => {
    await read('/');
    expect(Object.keys(seen[0]!).sort()).toEqual(['accept', 'accept-encoding', 'accept-language', 'connection', 'host', 'user-agent']);
    expect(JSON.stringify(seen[0])).not.toMatch(/swan/i);
  });
});

describe('ideas that are an address', () => {
  let dir: string;
  let db: Database;
  let desk: Desk;
  let titles: Titles;
  let asked: string[];
  let answer: NonNullable<TitleOptions['read']>;
  const start = () => {
    titles = new Titles(db, desk, { quiet: 30, read: (address, signal) => (asked.push(address), answer(address, signal)) });
    void titles.run();
  };
  const add = (parent: string, text: string) => {
    let ids: string[] = [];
    desk.edit((o) => { const made = addTo(o, parent, fromText(text)); ids = made.ids; return made.drafts; });
    return ids;
  };
  const textOf = (id: string) => desk.readFor({ journal: true }).get(id)!.text;
  const settled = () => new Promise((r) => setTimeout(r, 150));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'swanflowy-'));
    db = new Database(dir);
    desk = new Desk(db);
    asked = [];
    answer = async (address) => `About ${new URL(address).pathname}`;
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    titles.stop();
    db.close();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('get their title, also those from before; nothing else is opened', async () => {
    const [old] = add(IDEAS, '- [?] https://a.com/old');
    start();
    await vi.waitFor(() => expect(textOf(old!)).toBe('[About /old](https://a.com/old)'));
    const [one, two] = add(IDEAS, '- [?] https://a.com/1\n- [?] https://a.com/2_(x)');
    add(IDEAS, '- [?] see https://a.com/words\n- [?] [mine](https://a.com/named)\n- [?] mailto:kim@a.com');
    add(NOTES, '- https://a.com/note\n- [ ] https://a.com/todo');
    await vi.waitFor(() => expect(textOf(two!)).toBe('[About /2_(x)](https://a.com/2_(x))'));
    expect(textOf(one!)).toBe('[About /1](https://a.com/1)');
    await settled();
    expect(asked).toEqual(['https://a.com/old', 'https://a.com/1', 'https://a.com/2_(x)']);
  });

  it('are not opened when they are hidden from agents, done, or deleted', async () => {
    add(PRIVATE, '- [?] https://a.com/private');
    add(JOURNAL, '- [?] https://a.com/journal');
    const [done, gone] = add(IDEAS, '- [?] https://a.com/done\n- [?] https://a.com/gone');
    desk.edit((o) => setDone(o, [done!], true));
    desk.edit((o) => remove(o, [gone!]));
    start();
    await settled();
    expect(asked).toEqual([]);
  });

  it('keep what was written while the page was read, and are asked for once', async () => {
    let finish = (_: string) => {};
    answer = () => new Promise((r) => { finish = r; });
    start();
    const [id] = add(IDEAS, '- [?] https://a.com/1');
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    desk.edit((o) => [{ t: 'text', id: id!, f: 'text', base: o.get(id!)!.text, v: 'https://a.com/1 for Kim' }]);
    finish('Late');
    await settled();
    expect(textOf(id!)).toBe('https://a.com/1 for Kim');
    // A site that doesn't answer is left alone.
    answer = async () => { throw new Error('No connection'); };
    const [other] = add(IDEAS, '- [?] https://b.org');
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    add(IDEAS, '- [?] something else');
    await settled();
    expect(asked).toHaveLength(2);
    expect(textOf(other!)).toBe('https://b.org');
  });

  it('are left alone while it is switched off, and get their turn after', async () => {
    start();
    expect(titles.settings).toEqual({ titles: true });
    expect(titles.change({ titles: false })).toEqual({ titles: false });
    const [id] = add(IDEAS, '- [?] https://a.com/1');
    await settled();
    expect(asked).toEqual([]);
    expect(titles.change({ titles: 'yes' })).toEqual({ titles: false });
    expect(new Titles(db, desk).settings).toEqual({ titles: false });
    titles.change({ titles: true });
    await vi.waitFor(() => expect(textOf(id!)).toBe('[About /1](https://a.com/1)'));
  });
});
