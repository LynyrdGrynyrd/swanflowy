import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewAgent } from '@swanflowy/core';
import { createApp } from '../src/app.ts';
import { Auth } from '../src/auth.ts';
import { makeBackup } from '../src/backups.ts';
import { Database } from '../src/db.ts';
import { LookUp } from '../src/lookups.ts';
import { listen, OPTIONS, problem, shut } from './helpers.ts';

const TOKEN = 'f00dfeed1234';

/** What Paperless-ngx 2 does with these requests, read in its source. */
class StandIn {
  results: unknown = [
    { id: 12, title: 'Car insurance 2026', created: '2026-03-02', __search_hit__: { score: 1, highlights: '', rank: 0 } },
    // Before version 9 of its API, this was a moment.
    { id: 7, title: 'Car insurance, old', created: '2019-11-30T00:00:00+01:00' },
  ];
  asked: { path: string; query: Record<string, string>; token: string | undefined }[] = [];
  /** Sends every request on to there. */
  movedTo = '';
  /** Answers everything with this, whoever asks. */
  says: { status: number; body: string } | null = null;
  readonly server: Server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    this.asked.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), token: req.headers.authorization });
    const answer = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(typeof body === 'string' ? body : JSON.stringify(body));
    if (this.movedTo) return res.writeHead(302, { location: this.movedTo }).end();
    if (this.says) return answer(this.says.status, this.says.body);
    if (url.pathname !== '/api/documents/') return answer(404, '<h1>Not Found</h1>');
    if (req.headers.authorization !== `Token ${TOKEN}`) return answer(401, { detail: 'Invalid token.' });
    // A search that it can't read.
    if (url.searchParams.get('query')?.includes('[')) return answer(400, 'Error listing search results, check logs for more detail.');
    answer(200, { count: 2, next: null, previous: null, all: [12, 7], results: this.results });
  });
}

let dir: string;
let there: StandIn;
let url: string;
let host: string;
let paperless: LookUp;
let said: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'swanflowy-'));
  there = new StandIn();
  url = await listen(there.server);
  ({ host } = new URL(url));
  paperless = new LookUp(dir, 'paperless');
  said = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  // Whatever goes wrong, the log never has the token in it.
  expect(JSON.stringify(said.mock.calls)).not.toContain(TOKEN);
  said.mockRestore();
  await shut(there.server);
  rmSync(dir, { recursive: true, force: true });
});

describe('Paperless', () => {
  it('is kept once its token works, in a file that only the server can read', async () => {
    expect(paperless.settings).toEqual({ url: '', hasKey: false });
    expect(await problem(paperless.find('car'))).toBe('409 Paperless is not set up yet. Add it in the settings.');
    expect(await problem(paperless.change({ url, key: 'wrong' }))).toBe(`424 ${host} does not accept the token`);
    expect(await problem(paperless.change({ url }))).toBe(`424 ${host} asks for a token`);
    expect(await problem(paperless.change({ url, key: `Token ${TOKEN}` }))).toBe('400 That does not look like a key');
    expect(await problem(paperless.change({ url: 'paperless.home', key: TOKEN }))).toMatch(/^400 The address has to start with/);
    expect(await problem(paperless.change('odd'))).toMatch(/^400 /);
    expect(existsSync(join(dir, 'paperless.json'))).toBe(false);

    // The address may be copied from one of its pages.
    await paperless.change({ url: ` ${url}/documents/12/details?page=2#top `, key: ` ${TOKEN} ` });
    expect(paperless.settings).toEqual({ url, hasKey: true });
    const file = join(dir, 'paperless.json');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ url, key: TOKEN });
    // It is there after a restart, and what does not work leaves it as it was.
    paperless = new LookUp(dir, 'paperless');
    expect(await problem(paperless.change({ url, key: 'wrong' }))).toMatch(/^424/);
    await paperless.change({ url: `${url}/dashboard` });
    expect(await paperless.find('car')).toHaveLength(2);
    await paperless.change(null);
    expect([paperless.settings.url, existsSync(file)]).toEqual(['', false]);
  });

  it('is asked for a few documents, and answers with their titles, dates and addresses', async () => {
    await paperless.change({ url, key: TOKEN });
    there.asked = [];
    expect(await paperless.find('  car & insur* ')).toEqual([
      { title: 'Car insurance 2026', created: '2026-03-02', url: `${url}/documents/12` },
      { title: 'Car insurance, old', created: '2019-11-30', url: `${url}/documents/7` },
    ]);
    // Older versions don't know "text", and would list everything for it.
    expect(there.asked).toEqual([{ path: '/api/documents/', query: { query: 'car & insur*', page_size: '8', fields: 'id,title,created' }, token: `Token ${TOKEN}` }]);
    // Nothing to look for is not a wish for everything.
    expect(await paperless.find('  ')).toEqual([]);
    expect(there.asked).toHaveLength(1);
    expect(await problem(paperless.find('car ['))).toBe('424 Paperless does not understand that search. Try it with words only');
  });

  it('keeps the path where it is', async () => {
    there.server.prependListener('request', (req) => { req.url = req.url!.replace(/^\/papers\//, '/'); });
    await paperless.change({ url: `${url}/papers/documents`, key: TOKEN });
    expect(paperless.settings.url).toBe(`${url}/papers`);
    expect((await paperless.find('car'))[0]!.url).toBe(`${url}/papers/documents/12`);
  });

  it('may have odd things in its answer: what can be used of them is', async () => {
    await paperless.change({ url, key: TOKEN });
    const found = async (results: unknown) => {
      there.results = results;
      return (await paperless.find('car')).map(({ title, created, url: at }) => [title, created, at.replace(`${url}/documents/`, '')]);
    };
    expect(await found([
      { id: 1, title: ' Two\nlines \u202egnp.exe\u0007 ', created: 'soon' }, { id: 2, title: 'x'.repeat(5000), created: '2026-02-31' }, { id: 3, title: 'A [b](javascript:c)', created: null },
      { id: 4, title: null }, { id: 5 }, { id: 6, title: '\u200e' },
    ])).toEqual([
      ['Two lines gnp.exe', '', '1'], [`${'x'.repeat(199)}…`, '', '2'], ['A [b](javascript:c)', '', '3'], ['Untitled', '', '4'], ['Untitled', '', '5'], ['Untitled', '', '6'],
    ]);
    // The number is part of an address.
    expect(await found([null, 'text', [], { title: 'None' }, { id: '../../logout', title: 'a' }, { id: '9', title: 'b' }, { id: 1.5, title: 'c' }, { id: -1, title: 'd' }, { id: 1e300, title: 'e' }, { id: 8, title: 'f' }]))
      .toEqual([['f', '', '8']]);
    expect(await found(Array.from({ length: 100 }, (_, i) => ({ id: i + 1, title: `${i}` })))).toHaveLength(8);
  });

  it('says what is wrong when something else answers, or nobody', async () => {
    await paperless.change({ url, key: TOKEN });
    const other = `424 ${host} answers, but not like Paperless`;
    for (const [status, body, why] of [
      [200, '<html>A router</html>', other], [200, '[]', other], [200, 'null', other], [200, '{"results":{"id":1}}', other], [404, '{}', other],
      // It is not read to its end.
      [200, `{"results":[],"more":"${'x'.repeat(22_000_000)}"}`, other],
      [403, `{"detail":"${TOKEN}"}`, `424 ${host} does not let this token see documents`], [401, TOKEN, `424 ${host} does not accept the token`], [500, TOKEN, `424 ${host} answered with error 500`],
    ] as const) {
      there.says = { status, body };
      expect(await problem(paperless.find('car')), body.slice(0, 50)).toBe(why);
      expect(await problem(paperless.change({ url })), body.slice(0, 50)).toBe(why);
    }
    expect(paperless.settings.hasKey).toBe(true);
    await shut(there.server);
    expect(await problem(paperless.find('car'))).toBe(`424 The server can’t reach ${host}`);
    expect(await problem(paperless.change({ url, key: TOKEN }))).toBe(`424 The server can’t reach ${host}`);
  });

  it('gets the token only at its own address, wherever it sends us', async () => {
    const other = new StandIn();
    const elsewhere = await listen(other.server);
    try {
      await paperless.change({ url, key: TOKEN });
      for (const to of [`${elsewhere}/api/documents/`, `${url}/accounts/login/`, 'file:///etc/passwd', '//']) {
        there.movedTo = to;
        there.asked = [];
        expect(await problem(paperless.find('car')), to).toBe(`424 ${host} sends on to another address. Enter that one`);
        expect(there.asked).toHaveLength(1);
      }
      expect(await problem(paperless.change({ url, key: TOKEN }))).toMatch(/sends on to another address/);
      // Another address needs a token of its own.
      expect(await problem(paperless.change({ url: elsewhere }))).toBe(`424 ${new URL(elsewhere).host} asks for a token`);
      expect(other.asked.map((a) => a.token)).toEqual([undefined]);
      expect(paperless.settings.url).toBe(url);
    } finally {
      await shut(other.server);
    }
  });

  it('is not used when its file is damaged', () => {
    for (const odd of ['{"url":', '{"key":"k"}', '{"url":7,"key":"k"}', '[]']) {
      writeFileSync(join(dir, 'paperless.json'), odd);
      expect(new LookUp(dir, 'paperless').settings, odd).toEqual({ url: '', hasKey: false });
    }
    expect(said.mock.calls.at(-1)![0]).toContain('set up Paperless again');
  });
});

it('only the owner can search in Paperless, and no answer has the token in it', async () => {
  mkdirSync(join(dir, 'web'));
  const db = new Database(join(dir, 'data'));
  const app = createApp({ db, staticDir: join(dir, 'web'), ...OPTIONS });
  const base = await listen(app);
  try {
    const owner = new Auth(db).createSession('laptop');
    const answers: string[] = [];
    const ask = async (path: string, json?: unknown, token = owner) => {
      const r = await fetch(base + path, {
        method: json === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${token}`, 'x-swanflowy': '1', 'content-type': 'application/json' }, body: json === undefined ? undefined : JSON.stringify(json),
      });
      const text = await r.text();
      answers.push(text, JSON.stringify([...r.headers]));
      return { status: r.status, body: JSON.parse(text) };
    };
    expect((await ask('/api/services')).body.paperless).toEqual({ url: '', hasKey: false });
    expect((await ask('/api/services', { paperless: { url, key: 'wrong' } })).body.error).toBe(`${host} does not accept the token`);
    expect((await ask('/api/services', { paperless: { url, key: TOKEN } })).body).toMatchObject({ titles: true, paperless: { url, hasKey: true } });
    expect((await ask('/api/services/documents?q=car%20insurance')).body).toHaveLength(2);
    expect(there.asked.at(-1)!.query.query).toBe('car insurance');
    expect((await ask('/api/services/documents')).body).toEqual([]);

    // An agent that may do everything can't, and neither can somebody without a key.
    const { token } = (await ask('/api/agents', { name: 'Robo', access: 'write' })).body as NewAgent;
    const { length } = there.asked;
    for (const who of [token, 'nobody']) for (const path of ['/api/services', '/api/services/documents?q=car']) expect((await ask(path, undefined, who)).status).toBe(401);
    expect((await ask('/api/v1/documents', { q: 'car' }, token)).status).toBe(400);
    expect(there.asked).toHaveLength(length);

    there.says = { status: 500, body: TOKEN };
    expect((await ask('/api/services/documents?q=car')).status).toBe(424);
    expect(answers.join('\n')).not.toContain(TOKEN);
    // Neither have the backups.
    expect(readFileSync(makeBackup(db)!).includes(TOKEN)).toBe(false);
  } finally {
    await shut(app);
    db.close();
  }
});
