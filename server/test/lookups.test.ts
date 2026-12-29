import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOOK_UPS, type NewAgent } from '@swanflowy/core';
import { createApp } from '../src/app.ts';
import { Auth } from '../src/auth.ts';
import { makeBackup } from '../src/backups.ts';
import { Database } from '../src/db.ts';
import { LookUp } from '../src/lookups.ts';
import { homeOf } from '../src/service.ts';
import { listen, OPTIONS, problem, shut } from './helpers.ts';

// What is the same for all of them is in paperless.test.ts.

const KEY = 'f00dfeed-1234_x';

/** What each of them answered in December 2026 (Mealie 3.33.0, Homebox 0.27.1, Linkding 1.47.0), without what nobody reads. */
const REAL = {
  mealie: {
    sends: `Bearer ${KEY}`, word: 'token', things: 'recipes', page: '/g/home/r/pumpkin-soup',
    paths: ['/api/users/self', '/api/recipes'],
    answers: {
      '/api/users/self': { username: 'ana', group: 'Home', groupSlug: 'home', householdSlug: 'family' },
      '/api/recipes': { page: 1, per_page: 8, total: 2, items: [
        { id: '53d81269-cbc4-4b87-bb21-d444ca9fa8bd', name: 'Pumpkin Soup', slug: 'pumpkin-soup', dateAdded: '2026-12-29' }, { id: 'd003cc85-0e9e-4179-88f0-e100a1613589', name: 'Käsespätzle [best]', slug: 'kasespatzle-best' },
      ] },
    } as Record<string, unknown>,
    asked: { search: 'soup of', perPage: '8' },
    found: [['Pumpkin Soup', '/g/home/r/pumpkin-soup'], ['Käsespätzle [best]', '/g/home/r/kasespatzle-best']],
    odd: [{ name: 'a', slug: '../../login' }, { name: 'b' }, { name: 'c', slug: 7 }, null, 'text', { slug: 'x' }], left: [['Untitled', '/g/home/r/x']],
  },
  homebox: {
    sends: `Bearer ${KEY}`, word: 'key', things: 'things', page: '/item/3ceff5d7-ad5d-4dbb-989b-16a99c0a59ae',
    paths: ['/api/v1/entities'],
    answers: { '/api/v1/entities': { page: -1, pageSize: 8, total: 1, items: [{ id: '3ceff5d7-ad5d-4dbb-989b-16a99c0a59ae', assetId: '000-002', name: 'Garage door opener', parent: { id: '58ce5290-aaca-4203-9e30-ff423cb0356e', name: 'Garage shelf' }, createdAt: '2026-12-29T18:33:47Z' }] } } as Record<string, unknown>,
    asked: { q: 'soup of', pageSize: '8' },
    found: [['Garage door opener', '/item/3ceff5d7-ad5d-4dbb-989b-16a99c0a59ae']],
    odd: [{ id: 'a/../b', name: 'a' }, { name: 'b' }, { id: 7, name: 'c' }, { id: 'x' }], left: [['Untitled', '/item/x']],
  },
  linkding: {
    sends: `Token ${KEY}`, word: 'token', things: 'bookmarks', page: '/bookmarks?q=soup&details=3',
    paths: ['/api/bookmarks/'],
    answers: { '/api/bookmarks/': { count: 3, next: null, previous: null, results: [
      { id: 1, url: 'https://example.com/wiki/Heat_pump_(air)?a=1&b=[x]', title: 'Heat pumps compared', website_title: null, date_added: '2026-12-29T18:34:12Z' },
      { id: 2, url: 'https://www.example.org/heat/', title: '', website_title: null }, { id: 3, url: 'http://example.net/ä b', title: '' }, { id: 4, url: 'http://example.net/ä', title: '', website_title: 'All about ä' },
    ] } } as Record<string, unknown>,
    asked: { q: 'soup of', limit: '8' },
    // The link goes to the page itself.
    found: [['Heat pumps compared', 'https://example.com/wiki/Heat_pump_(air)?a=1&b=[x]'], ['example.org/heat', 'https://www.example.org/heat/'], ['All about ä', 'http://example.net/%C3%A4']],
    odd: [{ url: 'javascript:alert(1)', title: 'a' }, { url: '/login', title: 'b' }, { title: 'c' }, { url: 'file:///etc/passwd', title: 'd' }, { url: 'https://', title: 'e' }, { url: 'https://e.org', title: 7 }], left: [['Untitled', 'https://e.org/']],
  },
};

type Id = keyof typeof REAL;
let dir: string;
let there: Server;
let url: string;
let host: string;
let id: Id;
let status = 200;
let asked: { path: string; query: Record<string, string>; key: string | undefined }[];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'swanflowy-'));
  status = 200;
  asked = [];
  there = createServer((req, res) => {
    const { pathname: path, searchParams } = new URL(req.url!, 'http://x');
    const { authorization: key } = req.headers;
    asked.push({ path, query: Object.fromEntries(searchParams), key });
    const answer = REAL[id].answers[path];
    const code = !answer ? 404 : key !== REAL[id].sends ? 401 : status;
    res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(code === 200 ? answer : { detail: KEY }));
  });
  url = await listen(there);
  ({ host } = new URL(url));
});
afterEach(async () => {
  await shut(there);
  rmSync(dir, { recursive: true, force: true });
});

describe.each(Object.keys(REAL) as Id[])('%s', (which) => {
  const { word, things, page, paths, asked: query, found, sends, answers, odd, left } = REAL[which];
  const name = LOOK_UPS[which];
  let app: LookUp;
  beforeEach(() => {
    id = which;
    app = new LookUp(dir, which);
  });

  it('is kept once its key works, wherever in it the address was copied', async () => {
    expect(await problem(app.find('soup'))).toBe(`409 ${name} is not set up yet. Add it in the settings.`);
    expect(await problem(app.change({ url, key: 'wrong' }))).toBe(`424 ${host} does not accept the ${word}`);
    expect(await problem(app.change({ url }))).toBe(`424 ${host} asks for a ${word}`);
    expect(existsSync(join(dir, `${which}.json`))).toBe(false);
    await app.change({ url: url + page, key: KEY });
    expect(app.settings).toEqual({ url, hasKey: true });
    expect(JSON.parse(readFileSync(join(dir, `${which}.json`), 'utf8'))).toEqual({ url, key: KEY });
    app = new LookUp(dir, which);
    expect(await app.find('soup')).toHaveLength(found.length);
    // It is turned off while another key is being tried.
    for (const key of [undefined, KEY]) {
      const late = problem(app.change({ url, key }));
      await app.change(null);
      expect(await late).toBe(`409 ${name} was changed somewhere else meanwhile. Try again`);
    }
    expect([app.settings.url, existsSync(join(dir, `${which}.json`))]).toEqual(['', false]);
  });

  it('is asked for a few things, and answers with their names and addresses', async () => {
    await app.change({ url, key: KEY });
    asked = [];
    // None of them knows the * of Paperless.
    expect(await app.find(' soup of* ')).toEqual(found.map(([title, at]) => ({ title, created: '', url: at!.startsWith('/') ? url + at : at })));
    expect(asked.map((a) => a.path).sort()).toEqual([...paths].sort());
    expect(asked.find((a) => a.path === paths.at(-1))!.query).toEqual(query);
    expect(new Set(asked.map((a) => a.key))).toEqual(new Set([sends]));
    asked = [];
    for (const nothing of ['', '  ', '*']) expect(await app.find(nothing)).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('may have odd things in its answer, and says what is wrong when something else answers', async () => {
    await app.change({ url, key: KEY });
    const path = paths.at(-1)!;
    const right = answers[path] as Record<string, unknown>;
    const field = 'items' in right ? 'items' : 'results';
    try {
      answers[path] = { [field]: odd };
      expect((await app.find('soup')).map((it) => [it.title, it.url.replace(url, '')])).toEqual(left);
      for (const other of [{}, { [field]: { id: 1 } }, []]) {
        answers[path] = other;
        expect(await problem(app.find('soup'))).toBe(`424 ${host} answers, but not like ${name}`);
      }
    } finally {
      answers[path] = right;
    }
    status = 403;
    expect(await problem(app.find('soup'))).toBe(`424 ${host} does not let this ${word} see ${things}`);
    status = 500;
    expect(await problem(app.find('soup'))).toBe(`424 ${host} answered with error 500`);
    status = 400;
    expect(await problem(app.find('soup'))).toBe(`424 ${host} does not understand that search. Try it with words only`);
    // Nobody searched for anything yet.
    expect(await problem(app.change({ url, key: KEY }))).toBe(`424 ${host} answered with error 400`);
  });
});

it('a host may be called like one of the pages', () => {
  const pages = /\/(home|items?|api)(\/.*)?$/i;
  for (const typed of ['http://home', 'http://home/item/3', 'http://home/api/']) expect(homeOf(new URL(typed), pages)).toBe('http://home');
  expect(homeOf(new URL('https://nas.example.com/homebox/item/3'), pages)).toBe('https://nas.example.com/homebox');
});

it('a group of Mealie that can’t be part of an address is no Mealie', async () => {
  id = 'mealie';
  const app = new LookUp(dir, 'mealie');
  const { answers } = REAL.mealie;
  const right = answers['/api/users/self'];
  try {
    for (const groupSlug of [undefined, '..', 'a/b', '']) {
      answers['/api/users/self'] = { groupSlug };
      expect(await problem(app.change({ url, key: KEY }))).toBe(`424 ${host} answers, but not like Mealie`);
    }
  } finally {
    answers['/api/users/self'] = right;
  }
});

it('only the owner can look things up, each where it was asked for, and no answer or backup has a key in it', async () => {
  id = 'mealie';
  mkdirSync(join(dir, 'web'));
  const said = vi.spyOn(console, 'error').mockImplementation(() => {});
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
    const none = { url: '', hasKey: false };
    expect((await ask('/api/services')).body).toMatchObject({ titles: true, paperless: none, mealie: none, homebox: none, linkding: none });
    expect((await ask('/api/services', { mealie: { url, key: 'wrong' } })).body.error).toBe(`${host} does not accept the token`);
    expect((await ask('/api/services', { mealie: { url, key: KEY } })).body).toMatchObject({ mealie: { url, hasKey: true }, homebox: none });
    expect((await ask('/api/services/documents?in=mealie&q=soup')).body).toHaveLength(2);
    // An app before version 0.26 only knows Paperless, and says nothing of where.
    for (const q of ['?q=soup', '?in=paperless&q=soup']) expect((await ask(`/api/services/documents${q}`)).body.error).toBe('Paperless is not set up yet. Add it in the settings.');
    for (const odd of ['', 'toString', '../keys']) expect((await ask(`/api/services/documents?in=${odd}&q=soup`)).status).toBe(400);

    const { token } = (await ask('/api/agents', { name: 'Robo', access: 'write' })).body as NewAgent;
    const { length } = asked;
    for (const who of [token, 'nobody']) expect((await ask('/api/services/documents?in=mealie&q=soup', undefined, who)).status).toBe(401);
    expect(asked).toHaveLength(length);
    expect(answers.join('\n')).not.toContain(KEY);
    expect(readFileSync(makeBackup(db)!).includes(KEY)).toBe(false);
    expect(JSON.stringify(said.mock.calls)).not.toContain(KEY);
  } finally {
    said.mockRestore();
    await shut(app);
    db.close();
  }
});
