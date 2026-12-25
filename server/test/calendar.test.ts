import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Agents } from '../src/agents.ts';
import { createApp } from '../src/app.ts';
import { Auth } from '../src/auth.ts';
import { makeBackup, restoreBackup } from '../src/backups.ts';
import { Calendars } from '../src/calendar.ts';
import { Database } from '../src/db.ts';
import { listen, OPTIONS, PASSWORD, shut } from './helpers.ts';

const SECRET = 'private-0123456789abcdef';
const MINUTE = 60_000;
const calendar = (...titles: string[]) => ['BEGIN:VCALENDAR', ...titles.flatMap((t) => ['BEGIN:VEVENT', `UID:${t}`, `SUMMARY:${t}`, 'DTSTART:20261225T090000Z', 'DTEND:20261225T100000Z', 'END:VEVENT']), 'END:VCALENDAR', ''].join('\r\n');

let dir: string;
let feed: Server;
let url: string;
let asked: IncomingMessage[];
let answer: (req: IncomingMessage, res: ServerResponse) => void;
let logged: string[];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'swanflowy-'));
  asked = [];
  logged = [];
  answer = (_, res) => res.end(calendar('Dentist'));
  feed = createServer((req, res) => { asked.push(req); answer(req, res); });
  url = `${await listen(feed)}/ical/me%40example.com/${SECRET}/basic.ics`;
  for (const to of ['log', 'warn', 'error'] as const) vi.spyOn(console, to).mockImplementation((...all) => void logged.push(all.join(' ')));
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T08:00:00Z') });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await shut(feed);
  rmSync(dir, { recursive: true, force: true });
});
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const problem = (work: Promise<unknown>) => work.then(() => 'none', (e: { status: number; message: string }) => `${e.status} ${e.message}`);
const titles = async (calendars: Calendars) => (await calendars.appointments('2026-12-25', '2026-12-25')).appointments.map((a) => a.title);

describe('the calendars of the owner', () => {
  it('are read, and stay in a file only the server can read', async () => {
    const calendars = new Calendars(dir);
    expect(await calendars.appointments('2026-12-25', '2026-12-25')).toEqual({ calendars: [], appointments: [] });
    const [added] = await calendars.change({ name: ' Work ', address: ` ${url} ` });
    expect(added).toEqual({ id: expect.any(String), name: 'Work', host: new URL(url).host, read: Date.now(), problem: undefined });
    const file = join(dir, 'calendars.json');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    // After a restart they are read again.
    const again = new Calendars(dir);
    expect(again.list).toMatchObject([{ name: 'Work', read: null }]);
    const answered = await again.appointments('2026-12-25', '2026-12-25');
    expect(answered.appointments).toEqual([{ calendar: added!.id, title: 'Dentist', start: Date.parse('2026-12-25T09:00Z'), end: Date.parse('2026-12-25T10:00Z') }]);
    expect(JSON.stringify([added, answered])).not.toContain(SECRET);
    expect(await again.change({ remove: added!.id })).toEqual([]);
    expect(await titles(again)).toEqual([]);
    expect(existsSync(file)).toBe(false);
  });

  it('are only asked for now and then, and only sent when something has changed', async () => {
    let version = 1;
    answer = (req, res) => {
      if (req.headers['if-none-match'] === `"${version}"`) return res.writeHead(304).end();
      res.writeHead(200, { etag: `"${version}"`, 'last-modified': 'Thu, 24 Dec 2026 10:00:00 GMT' }).end(calendar(`Version ${version}`));
    };
    const calendars = new Calendars(dir);
    await calendars.change({ address: url });
    later(14 * MINUTE);
    expect(await titles(calendars)).toEqual(['Version 1']);
    expect(asked).toHaveLength(1);
    later(2 * MINUTE);
    // Two devices at the same time are one visit.
    expect(await Promise.all([titles(calendars), titles(calendars)])).toEqual([['Version 1'], ['Version 1']]);
    expect(asked).toHaveLength(2);
    expect(asked[1]!.headers).toMatchObject({ 'if-none-match': '"1"', 'if-modified-since': 'Thu, 24 Dec 2026 10:00:00 GMT' });
    expect(calendars.list[0]!.read).toBe(Date.now());
    version = 2;
    later(16 * MINUTE);
    expect(await titles(calendars)).toEqual(['Version 2']);
  });

  it('still show what was known when one can’t be read, and say why', async () => {
    const calendars = new Calendars(dir);
    const [{ read } = { read: 0 }] = await calendars.change({ address: url });
    const { host } = new URL(url);
    for (const [bad, says] of [
      [(_, res) => res.writeHead(404).end(), `${host} has no calendar at this address, or not any more`],
      [(_, res) => res.writeHead(503).end(), `${host} answered with error 503`],
      [(_, res) => res.end('<html>Sign in</html>'), 'There is something at that address, but not a calendar that can be read'],
      [(_, res) => res.end(calendar('Half').slice(0, 60)), 'There is something at that address, but not a calendar that can be read'],
      [(_, res) => { res.writeHead(200, { 'content-length': 1000 }).write('BEGIN:VCALENDAR'); setTimeout(() => res.destroy(), 50); }, `The answer from ${host} broke off`],
      [(_, res) => res.destroy(), `The server can’t reach ${host}`],
      [(_, res) => { res.write(' '.repeat(21 * 1024 * 1024)); }, 'This calendar is larger than 20 MB'],
    ] as [typeof answer, string][]) {
      answer = bad;
      later(16 * MINUTE);
      expect(await titles(calendars), says).toEqual(['Dentist']);
      expect(calendars.list).toMatchObject([{ read, problem: says }]);
    }
    answer = (_, res) => res.end(calendar('Lunch'));
    later(16 * MINUTE);
    expect(await titles(calendars)).toEqual(['Lunch']);
    expect(calendars.list[0]!.problem).toBeUndefined();
    expect(logged).toHaveLength(7);
    expect(logged.join('\n')).not.toContain(SECRET);
  });

  it('are only added when they can be read, and only once', async () => {
    const calendars = new Calendars(dir);
    for (const address of ['', 'nonsense', 'ftp://example.org/x', 'file:///etc/passwd', 'https://me:pw@example.org/x']) expect(await problem(calendars.change({ address })), address).toMatch(/^400 The address/);
    answer = (_, res) => res.writeHead(404).end();
    expect(await problem(calendars.change({ address: url }))).toMatch(/^424 .* has no calendar at this address, or not any more$/);
    expect(existsSync(join(dir, 'calendars.json'))).toBe(false);
    answer = (_, res) => res.end(calendar('Dentist'));
    expect((await Promise.all([1, 2].map(() => problem(calendars.change({ address: url }))))).sort()).toEqual(['409 That calendar is there already', 'none']);
    // An invitation that is in two calendars is one appointment.
    expect(await calendars.change({ address: `${url}?2` })).toHaveLength(2);
    expect(await titles(calendars)).toEqual(['Dentist']);
  });

  it('are added again when their file has something else in it', async () => {
    const file = join(dir, 'calendars.json');
    for (const odd of [5, {}, [null], [{ id: 'a', name: 'b' }], [{ id: 'a', name: 'b', url: 'nonsense' }]]) {
      writeFileSync(file, JSON.stringify(odd));
      const calendars = new Calendars(dir);
      expect(calendars.list, JSON.stringify(odd)).toEqual([]);
      expect(logged.splice(0)).toEqual([`Could not read ${file}; add the calendars again. It is damaged`]);
      expect(await titles(calendars)).toEqual([]);
      expect(await calendars.change({ name: 'Work', address: url })).toHaveLength(1);
    }
  });

  it('can have an address that begins with webcal', async () => {
    const said: (string | number)[] = [];
    feed.on('connection', (socket) => socket.once('data', (data) => said.push(data[0]!)));
    expect(await problem(new Calendars(dir).change({ address: url.replace('http:', 'webcal:') }))).toBe(`424 The server can’t reach ${new URL(url).host}`);
    // That is how https begins, which nobody here understands.
    expect(said).toEqual([0x16]);
  });

  it('can move, but not to somewhere else at home', async () => {
    const { port } = new URL(url);
    const add = (host: string, to: string) => {
      asked = [];
      answer = (req, res) => (req.url === '/new' ? res.end(calendar('Dentist')) : res.writeHead(302, { location: to }).end());
      return problem(new Calendars(mkdtempSync(join(dir, 'x'))).change({ address: `http://${host}:${port}/old` }));
    };
    expect(await add('127.0.0.1', '/new')).toBe('none');
    for (const [host, other] of [['127.0.0.1', 'localhost'], ['localhost', '127.0.0.1']] as const) {
      expect(await add(host, `http://${other}:${port}/new`)).toBe(`424 The server can’t reach ${host}:${port}`);
      expect(asked.map((req) => req.url)).toEqual(['/old']);
    }
  });
});

describe('the web API', () => {
  let db: Database;
  let app: Server;
  let base: string;
  let owner: string;
  beforeEach(async () => {
    mkdirSync(join(dir, 'web'));
    writeFileSync(join(dir, 'web', 'index.html'), '<title>Swanflowy</title>');
    db = new Database(join(dir, 'data'));
    app = createApp({ db, staticDir: join(dir, 'web'), ...OPTIONS });
    base = await listen(app);
    const auth = new Auth(db);
    await auth.setPassword(PASSWORD);
    owner = auth.createSession('laptop');
  });
  afterEach(async () => {
    await shut(app);
    db.close();
  });
  const call = async (path: string, token: string | undefined, json?: unknown) => {
    const r = await fetch(base + path, {
      method: json ? 'POST' : 'GET', body: json ? JSON.stringify(json) : undefined,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'x-swanflowy': '1', 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    });
    return { status: r.status, text: await r.text() };
  };

  it('has them for the owner, without the address', async () => {
    const added = await call('/api/calendars', owner, { name: 'Work', address: url });
    expect([added.status, JSON.parse(added.text)]).toEqual([200, [expect.objectContaining({ name: 'Work' })]]);
    const found = await call('/api/appointments?from=2026-12-25&to=2026-12-26', owner);
    expect(JSON.parse(found.text)).toMatchObject({ calendars: [{ name: 'Work' }], appointments: [{ title: 'Dentist' }] });
    for (const wrong of ['', '?from=2026-12-25', '?from=2026-12-25&to=soon', '?from=2020-01-01&to=2026-01-01']) expect((await call(`/api/appointments${wrong}`, owner)).status).toBe(400);
    const failed = await call('/api/calendars', owner, { address: `http://127.0.0.1:1/${SECRET}` });
    expect(failed.status).toBe(424);
    for (const { text } of [added, found, failed, await call('/api/calendars', owner)]) expect(text).not.toContain(SECRET);
  });

  it('has nothing of them for agents, not even that there are any', async () => {
    await call('/api/calendars', owner, { name: 'Work', address: url });
    const agents = new Agents(db);
    // One that may do and see all that an agent can be allowed.
    const { agent, token } = agents.create('Robo', 'write');
    agents.showJournal(agent.id, true);
    for (const key of [token, undefined]) {
      for (const path of ['/api/calendars', '/api/appointments?from=2026-12-25&to=2026-12-26']) expect((await call(path, key)).status, path).toBe(401);
      expect((await call('/api/calendars', key, { address: url })).status).toBe(401);
    }
    const mcp = (method: string, params: object = {}) => call('/mcp', token, { jsonrpc: '2.0', id: 1, method, params });
    const said = [
      await call('/api/v1/openapi.json', token), await mcp('tools/list'), await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } }),
      await call('/api/v1/search', token, { query: 'Dentist' }), await call('/api/v1/tasks', token, {}), await call('/api/v1/tasks', token, { when: 'today' }), await call('/api/v1/fetch', token, {}),
    ];
    expect(said.slice(0, 5).map((s) => s.status)).toEqual([200, 200, 200, 200, 200]);
    for (const { text } of said) expect(text).not.toMatch(/dentist"|calendar|appointment/i);
    for (const tool of ['calendars', 'appointments']) expect((await call(`/api/v1/${tool}`, token, {})).text).toMatch(/There is no tool called/);
  });

  it('does not bring one back with a backup', async () => {
    const [work] = JSON.parse((await call('/api/calendars', owner, { name: 'Work', address: url })).text);
    const file = makeBackup(db)!;
    expect(readFileSync(file).includes(SECRET)).toBe(false);
    await call('/api/calendars', owner, { remove: work.id });
    await shut(app);
    db.close();
    restoreBackup(join(dir, 'data'), file);
    expect(new Calendars(join(dir, 'data')).list).toEqual([]);
    db = new Database(join(dir, 'data'));
    app = createApp({ db, staticDir: join(dir, 'web'), ...OPTIONS });
    base = await listen(app);
  });
});
