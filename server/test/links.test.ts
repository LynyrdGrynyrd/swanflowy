import { rmSync, mkdtempSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { addTo, fromText, IDEAS, JOURNAL, NOTES, parseInline, PRIVATE, remove, setDone } from '@swanflowy/core';
import { Database } from '../src/db.ts';
import { Desk } from '../src/desk.ts';
import { Keys } from '../src/keys.ts';
import { Links, readAnswer, type LinkOptions } from '../src/links.ts';
import { isPublic, open, readPage, textIn, titleIn } from '../src/webpage.ts';
import { runTool, type Context } from '../src/tools.ts';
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
    // What can't be seen would show the letters in another order, or say something only to agents. Emoji are joined with some of it.
    expect(title('<title>Pay \u2066evil\u2069\u202e &#x2067;b\u061can\u00adk\u{e0041} \u{1f468}\u200d\u{1f467}</title>')).toBe('Pay evil bank \u{1f468}\u200d\u{1f467}');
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

describe('the words of a page', () => {
  it('are how it describes itself, and what it says, without what is around that', () => {
    expect(textIn(`<head><meta name="description" content="How to choose &amp; fit one"><style>p{}</style></head>
      <body><nav>Home <a>Shop</a></nav><script>if (a<b) go()</script><h1>Heat pumps</h1><!-- <p>old --><p>They move <b>heat</b>.</p><footer>Imprint</footer>`)).toBe('How to choose & fit one Heat pumps They move heat .');
    expect(textIn('<body><p>Menu</p><main class=x><p>The point</main>')).toBe('The point');
    expect(textIn('<body><p>Words</p><main></main>')).toBe('Words');
    expect(textIn('<p>No body &#0;&#99999999;')).toBe('No body \ufffd\ufffd');
    expect(textIn('')).toBe('');
    expect(textIn(`<body>${'word '.repeat(5000)}`)).toHaveLength(8000);
  });
  it('are found quickly, whatever is in the page', () => {
    const start = performance.now();
    for (const part of ['<', '<script', '<script>', '<!--', '<nav>a</nav', '<main>', '<p>', 'a', '&amp;', '<meta name=description ']) textIn(part.repeat(2_000_000 / part.length));
    expect(performance.now() - start).toBeLessThan(2000);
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
      await expect(readPage(`http://${host}:${port}/`, false, AbortSignal.timeout(3000)), host).rejects.toThrow();
    }
    const sending = { headers: {}, body: Buffer.from('hello'), signal: AbortSignal.timeout(3000) };
    for (const host of ['127.0.0.1', 'localhost']) await expect(open(`http://${host}:${port}/`, sending)).rejects.toThrow('It is not on the internet');
    expect(visits).toBe(0);
    await shut(home);
  });
  it('can send something, which goes to that address and to no other', async () => {
    const got: unknown[] = [];
    const site = createServer(async (req, res) => {
      const parts: Buffer[] = [];
      for await (const part of req) parts.push(part as Buffer);
      got.push([req.method, req.url, req.headers['content-length'], req.headers.ttl, Buffer.concat(parts).toString()]);
      res.writeHead(307, { location: '/elsewhere' }).end();
    });
    const url = await listen(site);
    const { response } = await open(`${url}/one`, { headers: { TTL: '60' }, body: Buffer.from('hello'), signal: AbortSignal.timeout(3000), allowed: () => true });
    response.destroy();
    expect([response.statusCode, got]).toEqual([307, [['POST', '/one', '5', '60', 'hello']]]);
    await shut(site);
  });
});

describe('reading a page', () => {
  let site: Server;
  let url: string;
  let seen: Record<string, unknown>[];
  // Packing it takes a while, and the clock of who reads it is not to run meanwhile.
  const bomb = gzipSync(Buffer.alloc(200 * 1024 * 1024));
  /** Everything is at home in a test, so what may be opened is not asked. */
  const readAll = (path: string, withText: boolean, wait = 3000) => readPage(url + path, withText, AbortSignal.timeout(wait), () => true);
  const read = async (path: string, wait?: number) => (await readAll(path, false, wait))?.title ?? null;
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
        '/long': () => { res.writeHead(200, { 'content-type': 'text/html' }); res.write(page); setTimeout(() => res.end('<body><p>All about it'), 30); },
        '/silent': () => {},
        '/bomb': () => html(bomb, { 'content-encoding': 'gzip' }),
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
  it('reads the words only when they are asked for', async () => {
    expect(await readAll('/long', false)).toEqual({ title: 'Café plans', text: '' });
    expect(await readAll('/long', true)).toEqual({ title: 'Café plans', text: 'All about it' });
  });
  it('does not say who asks', async () => {
    await read('/');
    expect(Object.keys(seen[0]!).sort()).toEqual(['accept', 'accept-encoding', 'accept-language', 'connection', 'host', 'user-agent']);
    expect(JSON.stringify(seen[0])).not.toMatch(/swan/i);
  });
});

describe('ideas that are a link', () => {
  let dir: string;
  let db: Database;
  let desk: Desk;
  let keys: Keys;
  let links: Links;
  let asked: string[];
  let answer: (address: string) => Promise<string>;
  /** What OpenAI was sent, and what it says. */
  let sent: { key: string; body: string }[];
  let openai: () => Response | Promise<Response>;
  const says = (topics: string[], about: string) => Response.json({ choices: [{ message: { content: JSON.stringify({ topics, about }) } }] });
  const start = () => {
    const read: LinkOptions['read'] = async (address, withText) => {
      asked.push(address);
      return { title: await answer(address), text: withText ? 'Words of the page' : '' };
    };
    links = new Links(db, desk, keys, { quiet: 30, read });
    void links.run();
  };
  const add = (parent: string, text: string) => {
    let ids: string[] = [];
    desk.edit((o) => { const made = addTo(o, parent, fromText(text)); ids = made.ids; return made.drafts; });
    return ids;
  };
  const textOf = (id: string) => desk.readFor({ journal: true }).get(id)!.text;
  const noteOf = (id: string) => desk.readFor({ journal: true }).get(id)!.note;
  const settled = () => new Promise((r) => setTimeout(r, 150));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'swanflowy-'));
    db = new Database(dir);
    desk = new Desk(db);
    keys = new Keys(dir);
    asked = [];
    sent = [];
    openai = () => says(['home', 'heating'], 'How they work.');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      expect(String(url)).toBe('https://api.openai.com/v1/chat/completions');
      sent.push({ key: new Headers(init!.headers).get('authorization')!, body: init!.body as string });
      return openai();
    });
    answer = async (address) => `About ${new URL(address).pathname}`;
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    links.stop();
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

  it('stay deleted when that happens while the page is read, or while it is described', async () => {
    keys.change({ key: 'k-1' });
    db.setMeta('tags', 'on');
    let finish = () => {};
    answer = () => new Promise((r) => { finish = () => r('A page'); });
    start();
    const [one] = add(IDEAS, '- [?] https://a.com/1');
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    desk.edit((o) => remove(o, [one!]));
    finish();
    await settled();
    expect(sent).toHaveLength(0);
    openai = () => new Promise((r) => { finish = () => r(says(['home'], 'How they work.')); });
    answer = async () => 'A page';
    const [two] = add(IDEAS, '- [?] https://a.com/2');
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    desk.edit((o) => remove(o, [two!]));
    finish();
    await settled();
    expect(desk.readFor({ journal: true }).children(IDEAS)).toEqual([]);
    expect([textOf(one!), textOf(two!), noteOf(two!)]).toEqual(['https://a.com/1', '[A page](https://a.com/2)', '']);
  });

  it('are left alone while it is switched off, and get their turn after', async () => {
    start();
    expect(links.settings).toMatchObject({ titles: true, tags: false, canTag: false });
    expect(links.change({ titles: false })).toMatchObject({ titles: false });
    const [id] = add(IDEAS, '- [?] https://a.com/1');
    await settled();
    expect(asked).toEqual([]);
    expect(links.change({ titles: 'yes' })).toMatchObject({ titles: false });
    expect(new Links(db, desk, keys).settings).toMatchObject({ titles: false });
    links.change({ titles: true });
    await vi.waitFor(() => expect(textOf(id!)).toBe('[About /1](https://a.com/1)'));
  });

  describe('with tags and a line about the page', () => {
    beforeEach(() => {
      keys.change({ key: 'k-1' });
      db.setMeta('tags', 'on');
    });

    it('get them, and only the page is sent', async () => {
      const [bare, named] = add(IDEAS, '- [?] https://a.com/secret-place\n- [?] [Mine](https://a.com/2)');
      add(NOTES, '- Something about money #finance');
      start();
      await vi.waitFor(() => expect(textOf(named!)).toBe('[Mine](https://a.com/2) #home'));
      expect(textOf(bare!)).toBe('[About /secret-place](https://a.com/secret-place) #home');
      expect(noteOf(bare!)).toBe('How they work.');
      await settled();
      expect(asked).toHaveLength(2);
      expect(sent.map((s) => s.key)).toEqual(['Bearer k-1', 'Bearer k-1']);
      const request = JSON.parse(sent[1]!.body);
      expect(request).toMatchObject({ store: false, response_format: { type: 'json_schema' } });
      expect(request.messages[1]).toEqual({ role: 'user', content: 'About /2\n\nWords of the page' });
      expect(sent[1]!.body).not.toMatch(/a\.com|Mine|finance/);
    });

    it('leave what the owner wrote, or took out again', async () => {
      const [tagged, noted] = add(IDEAS, '- [?] [Mine](https://a.com/1) #garden\n- [?] [Mine](https://a.com/2)\n  > For spring');
      const [it] = add(IDEAS, '- [?] [It](https://a.com/3)');
      start();
      await vi.waitFor(() => expect(noteOf(it!)).toBe('How they work.'));
      expect([textOf(tagged!), noteOf(tagged!), textOf(noted!), noteOf(noted!)]).toEqual(['[Mine](https://a.com/1) #garden', '', '[Mine](https://a.com/2)', 'For spring']);
      desk.edit((o) => [{ t: 'text', id: it!, f: 'text', base: o.get(it!)!.text, v: '[It](https://a.com/3)' }]);
      desk.edit(() => [{ t: 'text', id: it!, f: 'note', base: 'How they work.', v: '' }]);
      await settled();
      links.stop();
      start(); // as after an update
      await settled();
      expect([textOf(it!), noteOf(it!), sent.length]).toEqual(['[It](https://a.com/3)', '', 1]);
      // It can be undone like what an agent did.
      const [other] = add(IDEAS, '- [?] [Other](https://a.com/4)');
      await vi.waitFor(() => expect(noteOf(other!)).toBe('How they work.'));
      const [run] = desk.runs();
      expect(run).toMatchObject({ agent: 'OpenAI', count: 2, log: [{ what: 'Described “About /4”', node: other }, {}] });
      desk.undoRun(run!);
      await settled();
      expect([textOf(other!), noteOf(other!), sent.length]).toEqual(['[Other](https://a.com/4)', '', 2]);
    });

    it('do not keep an agent from taking back the link that it added, unless somebody else wrote there too', async () => {
      const ctx = { desk, agent: { id: 'a', name: 'Robo', access: 'add', journal: false } } as unknown as Context;
      const added = [1, 2].map((n) => runTool('add', { text: `https://a.com/${n}`, kind: 'idea' }, ctx).data as { change: number; added: { id: string }[] });
      const [one, two] = added.map((a) => a.added[0]!.id) as [string, string];
      desk.edit(() => [{ t: 'set', id: two, f: 'priority', v: 1 }]);
      start();
      for (const id of [one, two]) await vi.waitFor(() => expect(noteOf(id)).toBe('How they work.'));
      const numbers = added.map((a) => a.change);
      expect(runTool('undo', { changes: numbers }, ctx).data).toEqual({ undone: [numbers[0]], not_undone: [numbers[1]] });
      expect(desk.readFor({ journal: true }).isDeleted(one)).toBe(true);
      // The same when the owner undoes all that it did: only what they went on with stays there.
      const run = desk.runs().find((r) => r.agent === 'Robo')!;
      const three = (runTool('add', { text: 'https://a.com/3', kind: 'idea' }, ctx).data as { added: { id: string }[] }).added[0]!.id;
      await vi.waitFor(() => expect(noteOf(three)).toBe('How they work.'));
      desk.undoRun({ ...run, to: desk.log(1)[0]!.n });
      expect([one, two, three].map((id) => desk.readFor({ journal: true }).isDeleted(id))).toEqual([true, false, true]);
      // Nothing of the title is left behind when it had made a link of something else.
      const [pumps] = add(IDEAS, '- [?] Heat pumps');
      const { change } = runTool('update', { id: pumps, text: 'https://a.com/4' }, { ...ctx, agent: { ...ctx.agent, access: 'write' } }).data;
      await vi.waitFor(() => expect(noteOf(pumps!)).toBe('How they work.'));
      runTool('undo', { changes: [change] }, { ...ctx, agent: { ...ctx.agent, access: 'write' } });
      expect(textOf(pumps!)).toBe('Heat pumps');
    });

    it('wait when it does not work, and say why; a page that it can’t use holds up no other', async () => {
      openai = () => Response.json({ error: { code: 'insufficient_quota', message: 'x' } }, { status: 429 });
      const [one, two] = add(IDEAS, '- [?] https://a.com/1\n- [?] https://a.com/2');
      start();
      await vi.waitFor(() => expect(textOf(two!)).toBe('[About /2](https://a.com/2)'));
      expect(links.settings.problem).toBe('The account at api.openai.com has no credit left');
      add(IDEAS, '- [?] a boat');
      await settled();
      expect(sent).toHaveLength(1);

      let n = 0;
      openai = () => (n++ ? says([], '') : Response.json({ error: { message: 'Too long' } }, { status: 400 }));
      links.again(); // as with a new key
      await vi.waitFor(() => expect(sent).toHaveLength(3));
      await settled();
      expect(links.settings.problem).toBeUndefined();
      expect([textOf(one!), noteOf(one!), textOf(two!), noteOf(two!)]).toEqual(['[About /1](https://a.com/1)', '', '[About /2](https://a.com/2)', '']);
      add(IDEAS, '- [?] a car');
      await settled();
      expect(sent).toHaveLength(3);
    });

    it('get nothing when that is off, or there is no key from OpenAI', async () => {
      keys.change({ url: 'http://nas.local/v1', key: 'k-2' });
      start();
      const [id] = add(IDEAS, '- [?] https://a.com/1');
      await vi.waitFor(() => expect(textOf(id!)).toBe('[About /1](https://a.com/1)'));
      expect(links.settings).toMatchObject({ tags: true, canTag: false });
      keys.change({ id: 'new', key: 'k-3' });
      links.change({ tags: false });
      await settled();
      expect(sent).toEqual([]);
      expect(links.change({ tags: true })).toMatchObject({ tags: true, canTag: true });
      await vi.waitFor(() => expect(textOf(id!)).toBe('[About /1](https://a.com/1) #home'));
      expect(sent[0]!.key).toBe('Bearer k-3');
    });
  });
});

describe('what is written about a page', () => {
  const read = (topics: unknown, about: unknown, known: Record<string, string> = {}) => readAnswer(JSON.stringify({ topics, about }), new Map(Object.entries(known)));
  it('has the tags in use, or else the broadest one', () => {
    expect(read(['home', 'heating', 'pumps'], '').tags).toEqual(['#home']);
    expect(read(['home', 'Heating', 'pumps', 'heating'], '', { '#heating': '#Heating', '#pumps': '#pumps', '#food': '#food' }).tags).toEqual(['#Heating', '#pumps']);
    expect(read(['two words', '', '](x', '#ok', 7], '').tags).toEqual(['#ok']);
    expect(read('home', '').tags).toEqual([]);
  });
  it('does nothing by itself, whatever the page made it say', async () => {
    expect(read([], 'See [this](https://evil.example/x) **now** @2027-01-01 #1 @kim\n`rm` C# a@b.com ==x==').about).toBe('See this (evil.example/x) now 2027-01-01 1 kim rm C# a@b.com x');
    expect(read([], '\u2067a\u2069 ht\u00adtps://b.example #\u200bc').about).toBe('a b.example c');
    expect(read([], 'long '.repeat(100)).about).toHaveLength(200);
    for (const odd of ['', 'null', '[]', '{"topics":null,"about":{}}', 'Sure! Here']) expect(readAnswer(odd, new Map())).toEqual({ tags: [], about: '' });
    const bits = fc.constantFrom('[', ']', '(', ')', '](', 'https://', 'a.b', '@', '#', '2027-01-01', '=', '~', '*', '`', ' ', '_', '&', '/', 'word', '<', '>', '\u00ad', '\u2066');
    await fc.assert(fc.property(fc.array(bits, { maxLength: 14 }), (parts) => parseInline(read([], parts.join('')).about).every((s) => !s.syntax && !s.href && !s.date && !s.tag && !s.mention)), { numRuns: 3000 });
  });
});
