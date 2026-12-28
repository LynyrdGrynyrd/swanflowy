import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync, type statfsSync } from 'node:fs';
import { request as rawRequest } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blankNode, create, formatDate, fromCopy, insertTrees, moveTo, orderAfter, Outline, purge, remove, ROOT, type Op, type RestoreOp, type SyncResponse, type Version } from '@swanflowy/core';
import { Agents } from '../src/agents.ts';
import { createApp } from '../src/app.ts';
import { Auth } from '../src/auth.ts';
import { Backups, checkSnapshot, makeBackup, pruneBackups, restoreBackup } from '../src/backups.ts';
import { Database } from '../src/db.ts';
import { Desk } from '../src/desk.ts';
import { Files } from '../src/files.ts';
import { listen, OPTIONS, PASSWORD, shut } from './helpers.ts';

let dir: string;
let db: Database;
let base: string;
let stop: () => Promise<void>;

async function start(options: { trustProxy?: boolean; backups?: Backups } = {}) {
  db = new Database(join(dir, 'data'));
  const app = createApp({ db, staticDir: join(dir, 'web'), ...OPTIONS, ...options });
  base = await listen(app);
  stop = () => shut(app).then(() => db.close());
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'swanflowy-'));
  mkdirSync(join(dir, 'web', 'assets'), { recursive: true });
  writeFileSync(join(dir, 'web', 'index.html'), '<title>Swanflowy</title>');
  writeFileSync(join(dir, 'web', 'assets', 'a.js'), 'x');
  writeFileSync(join(dir, 'secret.txt'), 'secret');
  await start();
});
afterEach(async () => {
  await stop();
  rmSync(dir, { recursive: true, force: true });
});

const call = (path: string, init: RequestInit & { token?: string; json?: unknown } = {}) => {
  const { token, json, ...rest } = init;
  return fetch(base + path, {
    ...rest,
    method: init.method ?? (json === undefined ? 'GET' : 'POST'),
    headers: {
      'x-swanflowy': '1', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(json === undefined ? {} : { 'content-type': 'application/json' }),
      ...(init.headers as Record<string, string>),
    },
    body: json === undefined ? init.body : JSON.stringify(json),
  });
};
async function setUp(): Promise<string> {
  const r = await call('/api/setup', { json: { code: new Auth(db).setupCode(), password: PASSWORD, token: true, device: 'first' } });
  expect(r.status).toBe(200);
  return ((await r.json()) as { token: string }).token;
}
async function sync(o: Outline, token: string) {
  for (let i = 0; i < 50; i++) {
    const request = o.nextRequest();
    const r = await call('/api/sync', { json: request, token });
    expect(r.status).toBe(200);
    const response = (await r.json()) as SyncResponse;
    o.receive(request, response);
    if (!response.more && !response.reset && !o.pendingCount) return;
  }
  throw new Error('did not settle');
}
const add = (o: Outline, text: string, parent = ROOT) => {
  const made = create(parent, orderAfter(o, parent, o.children(parent).at(-1) ?? null), { text });
  o.run([made.draft]);
  return made.id;
};
const texts = (o: Outline) => [...o.walk()].map((n) => n.text);

describe('signing in', () => {
  it('needs the setup code from the log for the first password', async () => {
    expect(await (await call('/api/status')).json()).toMatchObject({ setUp: false, signedIn: false });
    expect((await call('/api/setup', { json: { code: 'WRONG', password: PASSWORD } })).status).toBe(401);
    expect((await call('/api/setup', { json: { code: new Auth(db).setupCode(), password: 'short' } })).status).toBe(400);
    await setUp();
    expect((await call('/api/setup', { json: { code: 'x', password: PASSWORD } })).status).toBe(409);
  });

  it('gives browsers a locked-down cookie', async () => {
    await setUp();
    const r = await call('/api/login', { json: { password: PASSWORD }, headers: { 'x-forwarded-proto': 'https' } });
    const cookie = r.headers.get('set-cookie')!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Secure/);
    expect(await r.json()).toEqual({});
    const jar = cookie.split(';')[0]!;
    expect((await call('/api/reminders', { headers: { cookie: jar } })).status).toBe(200);
    // Another website could make the browser send the cookie, but not the header.
    const forged = await fetch(`${base}/api/sync`, { method: 'POST', headers: { cookie: jar }, body: '{}' });
    expect(forged.status).toBe(403);
    await call('/api/logout', { json: {}, headers: { cookie: jar } });
    expect((await call('/api/reminders', { headers: { cookie: jar } })).status).toBe(401);
  });

  it('refuses everything else without signing in', async () => {
    const token = await setUp();
    for (const path of ['/api/reminders', '/api/sessions', '/api/wait?cursor=0', `/api/files/${'a'.repeat(64)}`, '/api/nothing']) {
      expect((await call(path)).status).toBe(401);
      expect((await call(path, { token: 'made-up' })).status).toBe(401);
    }
    expect((await call('/api/sync', { json: { ops: [] } })).status).toBe(401);
    // Only the owner hears what is not there: another address, or another method.
    for (const [path, method] of [['/api/nothing', 'GET'], ['/api/reminders', 'HEAD'], ['/api/status', 'DELETE'], ['/api/agents/0123', 'DELETE']] as const) {
      expect((await call(path, { token, method })).status).toBe(404);
    }
  });

  it('slows down guessing, even for the right password', async () => {
    await setUp();
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) codes.push((await call('/api/login', { json: { password: `guess number ${i}` } })).status);
    expect(codes).toEqual([401, 401, 401, 401, 401, 429, 429]);
    const r = await call('/api/login', { json: { password: PASSWORD } });
    expect(r.status).toBe(429);
    expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('changing the password signs out other devices', async () => {
    const first = await setUp();
    const { token: second } = (await (await call('/api/login', { json: { password: PASSWORD, token: true, device: 'phone' } })).json()) as { token: string };
    expect(await (await call('/api/sessions', { token: first })).json()).toHaveLength(2);
    expect((await call('/api/password', { token: first, json: { current: 'nope nope nope', password: 'another long one' } })).status).toBe(403);
    expect((await call('/api/password', { token: first, json: { current: PASSWORD, password: 'another long one' } })).status).toBe(200);
    expect((await call('/api/sessions', { token: second })).status).toBe(401);
    expect((await call('/api/sessions', { token: first })).status).toBe(200);
  });

  it('looks up titles unless the owner turns that off, and nobody else can', async () => {
    const token = await setUp();
    expect((await call('/api/services')).status).toBe(401);
    expect((await call('/api/services', { json: { titles: false } })).status).toBe(401);
    expect(await (await call('/api/services', { token })).json()).toMatchObject({ titles: true, tags: false, canTag: false });
    expect(await (await call('/api/services', { token, json: { titles: false } })).json()).toMatchObject({ titles: false });
    expect(await (await call('/api/services', { token })).json()).toMatchObject({ titles: false });
  });

  it('looks up the weather only of a place that the owner chose, next to what else it looks up', async () => {
    const token = await setUp();
    const place = { name: 'Springfield', latitude: 39.8, longitude: -89.6, timezone: 'America/Chicago' };
    expect((await call('/api/services/places?name=springfield')).status).toBe(401);
    expect(await (await call('/api/services/places?name=', { token })).json()).toEqual([]);
    expect(await (await call('/api/services', { token })).json()).toMatchObject({ titles: true, weather: { place: null } });
    expect((await call('/api/services', { token, json: { weather: 'Springfield' } })).status).toBe(400);
    expect(await (await call('/api/services', { token, json: { weather: place } })).json()).toMatchObject({ titles: true, weather: { place: 'Springfield' } });
    expect(await (await call('/api/services', { token, json: { titles: false } })).json()).toMatchObject({ titles: false, weather: { place: 'Springfield' } });
    expect(await (await call('/api/services', { token, json: { weather: null } })).json()).toMatchObject({ titles: false, weather: { place: null } });
  });

  it('stores no usable password or token', async () => {
    const token = await setUp();
    const rows = JSON.stringify([db.query('SELECT * FROM meta').all(), db.query('SELECT * FROM sessions').all()]);
    expect(rows).not.toContain(PASSWORD);
    expect(rows).not.toContain(token);
  });

  it('answers the Android app but no other website', async () => {
    const ok = await call('/api/sync', { method: 'OPTIONS', headers: { origin: 'https://localhost' } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://localhost');
    const other = await call('/api/status', { headers: { origin: 'https://evil.example' } });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('syncing over http', () => {
  it('carries edits between devices and wakes a waiting one', async () => {
    const token = await setUp();
    const a = new Outline();
    const b = new Outline();
    add(a, 'hello');
    await sync(a, token);
    await sync(b, token);
    expect(texts(b)).toEqual(['hello']);
    expect(await (await call(`/api/wait?cursor=${b.cursor}`, { token })).json()).toEqual({ changed: false });
    const waiting = call(`/api/wait?cursor=${b.cursor}`, { token }).then((r) => r.json());
    await new Promise((r) => setTimeout(r, 50));
    add(a, 'world');
    await sync(a, token);
    expect(await waiting).toEqual({ changed: true });
    await sync(b, token);
    expect(texts(b)).toEqual(['hello', 'world']);
  });

  it('applies a resent request once', async () => {
    const token = await setUp();
    const a = new Outline();
    const id = add(a, 'one');
    await sync(a, token);
    a.run([{ t: 'text', id, f: 'text', base: 'one', v: 'one two' }]);
    const request = a.nextRequest();
    await call('/api/sync', { json: request, token });
    await sync(a, token);
    expect(texts(a)).toEqual(['one two']);
  });

  it.each([false, true])('undoes an insertion between tied siblings and then the ZIP (later edit: %s)', async (edit) => {
    const token = await setUp();
    const device = new Outline();
    const other = new Outline();
    const nodes = ['C', 'A', 'B'].map((id) => blankNode(id, ROOT, 'a0', { text: id }));
    device.run(fromCopy(device, JSON.stringify({ app: 'swanflowy', copy: 1, nodes })).drafts);
    await sync(device, token);
    await sync(other, token);
    device.run(insertTrees(device, [{ text: 'New', children: [] }], ROOT, 'A').drafts);
    await sync(device, token);
    expect(texts(device)).toEqual(['A', 'New', 'B', 'C']);
    device.undo();
    await sync(device, token);
    expect(texts(device)).toEqual(['A', 'B', 'C']);
    if (edit) {
      other.run([{ t: 'text', id: 'C', f: 'text', base: 'C', v: 'Keep this' }]);
      await sync(other, token);
    }
    device.undo();
    await sync(device, token);
    await sync(other, token);
    expect(texts(other)).toEqual(edit ? ['Keep this'] : []);
    expect(texts(device)).toEqual(texts(other));
  });

  it('only undoes rows the ZIP actually inserted, even after a retry and a server restart', async () => {
    const token = await setUp();
    const send = async (ops: Op[]) => {
      const reply = await call('/api/sync', { token, json: { epoch: null, cursor: 0, ops } });
      expect(reply.status).toBe(200);
      const response = await reply.json() as SyncResponse;
      expect(response.refused).toEqual([]);
      return response.cursor;
    };
    const device = new Outline();
    const existing = add(device, 'On the server');
    await sync(device, token);
    const restore = (id: string): RestoreOp => ({
      op: 'zip-' + id, t: 'restore', id, ts: 10, node: blankNode(id, ROOT, 'a0', { text: 'From the ZIP' }),
    });
    const copy = [existing, 'changed', 'list', 'new'].map(restore);
    expect(await send(copy)).toBe(4);
    expect(await send(copy)).toBe(4);
    await sync(device, token);
    device.run([{ t: 'text', id: 'changed', f: 'text', base: 'From the ZIP', v: 'New words' }]);
    add(device, 'Unseen child', 'list');
    await sync(device, token);
    await stop();
    await start();
    const undo = copy.map((op) => ({ ...op, reverse: op.op, op: 'undo-' + op.id, node: { ...op.node, deleted: 20 } }));
    expect(await send(undo)).toBe(7);
    expect(db.get(existing)).toMatchObject({ text: 'On the server', deleted: null });
    expect(db.get('changed')).toMatchObject({ text: 'New words', deleted: null });
    expect(db.get('list')?.deleted).toBeNull();
    expect(db.get('new')?.deleted).toBe(20);
    expect(await send([{ ...restore('new'), op: 'redo', reverse: 'undo-new' }])).toBe(8);
    expect(db.get('new')?.deleted).toBeNull();
  });

  it('handles an outline larger than one page, and survives a restart', async () => {
    const token = await setUp();
    const a = new Outline();
    a.run(insertTrees(a, Array.from({ length: 5000 }, (_, i) => ({ text: `n${i}`, children: [] })), ROOT, null).drafts);
    await sync(a, token);
    await stop();
    await start();
    const b = new Outline();
    await sync(b, token);
    expect(texts(b)).toEqual(texts(a));
  });

  it('keeps a bullet that one device moved out of a list which another deleted for good', async () => {
    const token = await setUp();
    const [phone, laptop] = [new Outline(), new Outline()];
    const list = add(phone, 'Trip');
    const id = add(phone, 'Photos', list);
    const file = { id: 'f', hash: 'a'.repeat(64), name: 'beach.jpg', type: 'image/jpeg', size: 5 };
    phone.run([{ t: 'file+', id, file }]);
    // More than what fits into one request, or into one answer.
    phone.run(insertTrees(phone, Array.from({ length: 2500 }, (_, i) => ({ text: `n${i}`, children: [] })), id, null).drafts);
    add(phone, 'Hotel', list);
    await sync(phone, token);
    await sync(laptop, token);
    phone.run(moveTo(phone, [id], ROOT, null));
    laptop.run(remove(laptop, [list]));
    laptop.run(purge(laptop, list));
    await sync(laptop, token);
    await sync(phone, token);
    await sync(laptop, token);
    const kept = ['Photos', ...Array.from({ length: 2500 }, (_, i) => `n${i}`)];
    expect(texts(phone)).toEqual(kept);
    expect(texts(laptop)).toEqual(kept);
    expect(laptop.get(id)!.files).toEqual([file]);
    expect(db.filesInUse()).toContain(file.hash);
  });

  it('leaves in the trash what a device deletes for good without having seen the last of it', async () => {
    const token = await setUp();
    const [phone, laptop] = [new Outline(), new Outline()];
    const id = add(phone, 'Hotel', add(phone, 'Trip'));
    await sync(phone, token);
    await sync(laptop, token);
    phone.run([{ t: 'text', id, f: 'text', base: 'Hotel', v: 'Hotel, booked' }]);
    await sync(phone, token);
    const list = laptop.get(id)!.parent;
    laptop.run(remove(laptop, [list]));
    laptop.run(purge(laptop, list));
    await sync(laptop, token);
    expect(laptop.trash().map((n) => n.id)).toEqual([list]);
    expect(laptop.get(id)!.text).toBe('Hotel, booked');
  });

  it('ignores malformed edits without getting stuck on them', async () => {
    const token = await setUp();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const a = new Outline();
    add(a, 'good');
    const request = a.nextRequest();
    const bad = [
      { op: 'b1', t: 'create', id: 'x', ts: 1, node: { text: 5 } }, { op: 'b2', t: 'set', id: 'x', ts: 1, f: 'text', v: 'x' },
      { op: 'b3', t: 'set', id: 'x', ts: 1, f: '__proto__', v: true }, { op: 'b4', t: 'nonsense', id: 'x', ts: 1, f: 'text', v: 'a secret' }, null, 7,
      // Nothing could ever be put next to a bullet with this place in the order.
      { op: 'b5', t: 'move', id: 'x', ts: 1, parent: 'root', order: 'a0000' },
    ];
    const r = (await (await call('/api/sync', { json: { ...request, ops: [...bad, ...request.ops] }, token })).json()) as SyncResponse;
    expect(r.acked).toEqual(expect.arrayContaining(['b1', 'b2', 'b3', 'b4', 'b5', request.ops[0]!.op]));
    expect(r.refused).toEqual(['b1', 'b2', 'b3', 'b4', 'b5']);
    expect(r.rows.map((n) => n.text)).toEqual(['good']);
    expect(log).toHaveBeenCalledTimes(7);
    // Enough to look into it, and nothing that somebody wrote.
    expect(log.mock.calls[3]![1]).toBe('{"t":"nonsense","f":"text","id":"x","op":"b4"}');
    log.mockRestore();
  });
});

describe('attachments', () => {
  const body = 'file content';
  const hash = createHash('sha256').update(body).digest('hex');
  it('stores and returns files, never as something a browser would run', async () => {
    const token = await setUp();
    expect((await call(`/api/files/${hash}`, { token })).status).toBe(404);
    expect((await call(`/api/files/${hash}`, { token, method: 'PUT', body })).status).toBe(201);
    expect((await call(`/api/files/${hash}`, { token, method: 'PUT', body })).status).toBe(200);
    const r = await call(`/api/files/${hash}`, { token });
    expect(await r.text()).toBe(body);
    expect(r.headers.get('content-type')).toBe('application/octet-stream');
    expect(r.headers.get('content-disposition')).toBe('attachment');
  });
  it('takes one again of which only a part is here', async () => {
    const token = await setUp();
    await call(`/api/files/${hash}`, { token, method: 'PUT', body });
    const [path] = readdirSync(join(dir, 'data', 'files'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
    truncateSync(path!, 5);
    expect((await call(`/api/files/${hash}`, { token, method: 'PUT', body })).status).toBe(201);
    expect(await (await call(`/api/files/${hash}`, { token })).text()).toBe(body);
  });
  it('refuses damaged and oversized uploads and leaves nothing behind', async () => {
    const token = await setUp();
    expect((await call(`/api/files/${'0'.repeat(64)}`, { token, method: 'PUT', body })).status).toBe(400);
    expect((await call(`/api/files/${hash}`, { token, method: 'PUT', body: 'x'.repeat(5000) })).status).toBe(413);
    expect(readdirSync(join(dir, 'data', 'files'))).toEqual([]);
  });
  it('cleans up only old files no bullet uses, even ones in the trash', async () => {
    const token = await setUp();
    const o = new Outline();
    const id = add(o, 'pic');
    const used = createHash('sha256').update('used').digest('hex');
    const prune = () => new Files(db.dir).prune(db.filesInUse());
    o.run([{ t: 'file+', id, file: { id: 'f', hash: used, name: 'a', type: 'text/plain', size: 4 } }]);
    o.run(remove(o, [id]));
    await sync(o, token);
    await call(`/api/files/${used}`, { token, method: 'PUT', body: 'used' });
    await call(`/api/files/${hash}`, { token, method: 'PUT', body });
    expect(prune()).toBe(0);
    for (const h of [used, hash]) utimesSync(join(dir, 'data', 'files', h.slice(0, 2), h), 1, 1);
    expect(prune()).toBe(1);
    expect((await call(`/api/files/${used}`, { token })).status).toBe(200);
    // Taking it out by mistake leaves plenty of time to undo that.
    o.run([{ t: 'file-', id, file: o.get(id)!.files[0]! }]);
    await sync(o, token);
    expect(prune()).toBe(0);
  });
  it('is not stopped by an upload that is under way, or that was never finished', async () => {
    await setUp();
    const at = join(dir, 'data', 'files');
    writeFileSync(join(at, 'now.partial'), 'x');
    writeFileSync(join(at, 'broken off.partial'), 'x');
    utimesSync(join(at, 'broken off.partial'), 1, 1);
    db.query('INSERT INTO applied_ops VALUES (?, ?)').run('long ago', 1);
    const backups = new Backups(db, null);
    await backups.run();
    expect(backups.status().problem).toBeNull();
    expect(readdirSync(at)).toEqual(['now.partial']);
    expect(db.query('SELECT COUNT(*) AS n FROM applied_ops').get()!.n).toBe(0);
  });
});

describe('reminders', () => {
  it('lists upcoming times of open bullets', async () => {
    const token = await setUp();
    const o = new Outline();
    const soon = formatDate(new Date(Date.now() + 3_600_000), true);
    add(o, `call @${soon}`);
    const done = add(o, `done @${soon}`);
    const gone = add(o, 'gone');
    add(o, `inside @${soon}`, gone);
    add(o, 'old @2020-01-01 09:00');
    add(o, 'no time @2090-01-01');
    o.run([{ t: 'set', id: done, f: 'done', v: 1 }, ...remove(o, [gone])]);
    await sync(o, token);
    expect(await (await call('/api/reminders', { token })).json()).toMatchObject([{ at: soon, title: 'call' }]);
  });
  it('takes what was done on a notification, wherever the phone is, and only once', async () => {
    const token = await setUp();
    const o = new Outline();
    const id = add(o, 'water @2026-12-23 23:30 every day');
    const log = add(o, 'Log', id);
    const once = add(o, 'call @2026-12-23 09:00');
    const other = add(o, 'moved @2026-12-24 09:00');
    await sync(o, token);
    // Half past eleven in the evening there, which is another day here.
    const time = Date.now() - 1000;
    const press = (id: string, at: string) => ({ id, at, time, now: '2026-12-23 23:31' });
    const done = [press(id, '2026-12-23 23:30'), press(once, '2026-12-23 09:00'), press(other, '2026-12-23 09:00'), press('gone', '2026-12-23 09:00'), 'nonsense', { id }];
    for (let i = 0; i < 2; i++) expect((await call('/api/reminders', { token, json: { done } })).status).toBe(200);
    expect(await (await call('/api/reminders', { token, json: {} })).json()).toEqual(db.reminders());
    await sync(o, token);
    expect(o.get(id)).toMatchObject({ text: 'water @2026-12-24 23:30 every day', done: null, lastDone: time });
    expect(o.children(log).map((k) => o.get(k)!.text)).toEqual(['Wed, Dec 23, 2026']);
    expect(o.get(once)!.done).toBe(time);
    expect(o.get(other)!.done).toBeNull();
    expect(new Desk(db).log()).toEqual([]);
  });
});

describe('what bullets have said', () => {
  const MINUTE = 60_000;
  let token: string;
  let o: Outline;
  const pass = (minutes: number) => vi.setSystemTime(Date.now() + minutes * MINUTE);
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    token = await setUp();
    o = new Outline();
  });
  afterEach(() => void vi.useRealTimers());
  const write = async (id: string, v: string, minutes: number, f: 'text' | 'note' = 'text') => {
    pass(minutes);
    o.run([{ t: 'text', id, f, base: o.get(id)![f], v }]);
    await sync(o, token);
  };
  const versions = async (id: string) => {
    const r = await call(`/api/versions/${id}`, { token });
    expect(r.status).toBe(200);
    return (await r.json()) as Version[];
  };
  const said = async (id: string) => (await versions(id)).map((v) => v.text + (v.note && ` | ${v.note}`));

  it('has a version once when it was put back and that was undone', async () => {
    const [rome, ben] = ['Call Ana about the trip to Rome', 'Call Ben'];
    const id = add(o, '');
    for (const v of [rome, ben, rome, ben]) await write(id, v, 1);
    expect(await said(id)).toEqual([ben, rome]);
  });

  it('has one version for each time that somebody worked on it', async () => {
    const id = add(o, '');
    for (const v of ['Call', 'Call Ana', 'Call Ana about the trip to Rome']) await write(id, v, 1);
    expect(await said(id)).toEqual(['Call Ana about the trip to Rome']);
    // All of it gone by accident, a moment later.
    await write(id, '', 1);
    await write(id, 'x', 1);
    expect(await said(id)).toEqual(['x', 'Call Ana about the trip to Rome']);
    await write(id, 'x and y', 60);
    await write(id, 'ask for a window', 1, 'note');
    o.run([{ t: 'set', id, f: 'priority', v: 1 }]);
    await sync(o, token);
    const all = await versions(id);
    expect(all.map((v) => v.text)).toEqual(['x and y', 'x', 'Call Ana about the trip to Rome']);
    expect(all[0]).toEqual({ at: Date.now(), text: 'x and y', note: 'ask for a window' });
    // The text and the note, put back together.
    pass(1);
    const now = o.get(id)!;
    o.run([{ t: 'text', id, f: 'text', base: now.text, v: 'Call Ana about the trip to Rome' }, { t: 'text', id, f: 'note', base: now.note, v: '' }]);
    await sync(o, token);
    expect(await said(id)).toEqual(['Call Ana about the trip to Rome', 'x and y | ask for a window', 'x', 'Call Ana about the trip to Rome']);
  });

  it('keeps what was written while another device was offline', async () => {
    const first = 'Pack the big tent and the stove, then leave early';
    const id = add(o, first);
    const other = new Outline();
    await sync(o, token);
    await sync(other, token);
    pass(60);
    other.run([{ t: 'text', id, f: 'text', base: first, v: 'Pack, then leave early' }]);
    await write(id, `${first} on Monday`, 60);
    await sync(other, token);
    expect(await said(id)).toEqual(['Pack, then leave early on Monday', `${first} on Monday`, first]);
  });

  it('starts with what a bullet said before there was a history', async () => {
    const id = add(o, 'from long ago');
    await sync(o, token);
    const written = Date.now();
    await write(id, 'from today', 200);
    expect(await versions(id)).toEqual([{ at: Date.now(), text: 'from today', note: '' }, { at: written, text: 'from long ago', note: '' }]);
  });

  it('is only for the owner, is not endless, and goes with the bullet', async () => {
    const id = add(o, 'v');
    for (let i = 0; i < 110; i++) await write(id, `v${i}`, 11);
    expect(await said(id)).toHaveLength(100);
    expect((await said(id))[0]).toBe('v109');
    const agent = new Agents(db).create('Agent', 'write').token;
    for (const token of [undefined, agent]) expect((await call(`/api/versions/${id}`, { token })).status).toBe(401);
    expect(await versions('nothing')).toEqual([]);
    db.query('UPDATE versions SET at = 1 WHERE text = ?').run('v50');
    db.clearOld();
    expect(await said(id)).toHaveLength(99);
    o.run(remove(o, [id]));
    o.run(purge(o, id));
    await sync(o, token);
    expect(await versions(id)).toEqual([]);
  });
});

describe('a second backup folder', () => {
  afterEach(() => void vi.useRealTimers());
  const content = Buffer.from('a holiday picture');
  const hash = createHash('sha256').update(content).digest('hex');
  const listed = (folder: string) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort();

  it('has everything that is needed when the first disk is gone', async () => {
    const token = await setUp();
    const o = new Outline();
    const id = add(o, 'precious');
    o.run([{ t: 'file+', id, file: { id: 'f', hash, name: 'a.txt', type: 'text/plain', size: content.length } }]);
    await call(`/api/files/${hash}`, { token, method: 'PUT', body: content });
    await sync(o, token);
    const second = join(dir, 'second');
    mkdirSync(second);
    const backups = new Backups(db, second);
    await backups.run();
    expect(backups.status()).toMatchObject({ made: expect.any(Number), second: { copied: expect.any(Number) }, problem: null });
    const late = add(o, 'written after the last backup');

    await stop();
    rmSync(join(dir, 'data'), { recursive: true });
    cpSync(second, join(dir, 'data'), { recursive: true });
    const file = readdirSync(join(dir, 'data', 'backups')).find((f) => f.endsWith('.db'))!;
    expect(restoreBackup(join(dir, 'data'), join(dir, 'data', 'backups', file), true)).toEqual({ aside: null, wasDamaged: false });
    await start();
    const fresh = new Outline();
    await sync(fresh, token);
    expect(fresh.get(id)!.text).toBe('precious');
    expect(await (await call(`/api/files/${hash}`, { token })).text()).toBe('a holiday picture');
    await sync(o, token);
    await sync(fresh, token);
    expect(fresh.get(late)!.text).toBe('written after the last backup');
  });

  it('refuses to count the data folder itself as another copy', async () => {
    const backups = new Backups(db, db.dir);
    await expect(backups.copy()).rejects.toThrow(/same folder.*BACKUP_FOLDER/);
  });

  it('checks where a linked folder goes every time, even after a good copy', async () => {
    const second = join(dir, 'second');
    const link = join(dir, 'link');
    mkdirSync(second);
    fs.symlinkSync(second, link, 'junction');
    const backups = new Backups(db, link);
    await backups.run();
    expect(backups.status()).toMatchObject({ second: { copied: expect.any(Number) }, problem: null });
    const original = listed(second);
    expect(original.some((name) => name.endsWith('.db'))).toBe(true);

    fs.unlinkSync(link);
    fs.symlinkSync(db.dir, link, 'junction');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      makeBackup(db, 'manual');
      await backups.run();
      expect(backups.status()).toMatchObject({ second: { copied: null }, problem: expect.stringMatching(/same folder.*BACKUP_FOLDER/) });
      expect(listed(second)).toEqual(original);
    } finally {
      log.mockRestore();
    }

    fs.unlinkSync(link);
    fs.symlinkSync(second, link, 'junction');
    await backups.run();
    expect(listed(second)).toContain('swanflowy-manual.db');
    expect(backups.status()).toMatchObject({ second: { copied: expect.any(Number) }, problem: null });
  });

  it('copies a backup that is made by hand right away, or says why not', () => {
    const second = join(dir, 'second');
    const backup = () => spawnSync(process.execPath, [join(import.meta.dirname, '../src/main.ts'), 'backup'],
      { env: { ...process.env, DATA_DIR: join(dir, 'data'), BACKUP_DIR: second }, encoding: 'utf8' });
    const failed = backup();
    expect(failed).toMatchObject({ status: 1, stdout: expect.stringMatching(/^Wrote .*manual-/), stderr: expect.stringMatching(/could not be copied to the second folder/) });
    mkdirSync(second);
    expect(backup()).toMatchObject({ status: 0, stderr: '', stdout: expect.stringMatching(/Copied to the second folder/) });
    expect(readdirSync(join(second, 'backups'))).toEqual(readdirSync(join(dir, 'data', 'backups')));
  });

  it('never loses an attachment there, and lets old backups go', async () => {
    await setUp();
    const second = join(dir, 'second');
    mkdirSync(second);
    const at = join(dir, 'data', 'files', hash.slice(0, 2));
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, hash), content);
    const backups = new Backups(db, second);
    await backups.run();
    expect(listed(join(second, 'files'))).toEqual([hash]);
    rmSync(join(at, hash));
    for (let d = 1; d <= 28; d++) writeFileSync(join(second, 'backups', `swanflowy-2025-01-${String(d).padStart(2, '0')}.db`), '');
    writeFileSync(join(second, 'backups', 'swanflowy-2025-01-29.db.partial'), 'half');
    writeFileSync(join(second, 'my own file.txt'), 'x');
    await backups.run();
    expect(listed(join(second, 'files'))).toEqual([hash]);
    // The first of the month and the last fourteen days, today included.
    expect(listed(join(second, 'backups')).filter((f) => f.endsWith('.db'))).toHaveLength(1 + 13 + 1);
    expect(existsSync(join(second, 'my own file.txt'))).toBe(true);
  });

  it('keeps a snapshot warning when an attachment folder then fails to open', async () => {
    const second = join(dir, 'second');
    mkdirSync(second);
    makeBackup(db, 'manual');
    const backups = new Backups(db, second);
    await backups.run();
    expect(backups.status()).toMatchObject({ second: { copied: expect.any(Number) }, problem: null });
    truncateSync(join(second, 'backups', 'swanflowy-manual.db'), 1);
    mkdirSync(join(db.dir, 'files', 'ab'), { recursive: true });
    writeFileSync(join(second, 'files'), 'This is not a folder');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await backups.run();
      expect(backups.status()).toMatchObject({ second: { copied: null }, problem: expect.stringMatching(/manual.db differ in size/) });
    } finally {
      log.mockRestore();
    }
  });

  it.each(['first', 'second'])('warns about a shorter backup on the %s disk without replacing either one', async (shorter) => {
    const second = join(dir, 'second');
    mkdirSync(second);
    const primary = makeBackup(db, 'manual')!;
    const name = 'swanflowy-manual.db';
    const copy = join(second, 'backups', name);
    const backups = new Backups(db, second);
    await backups.run();
    expect(backups.status()).toMatchObject({ second: { copied: expect.any(Number) }, problem: null });
    const good = readFileSync(primary);
    const damaged = shorter === 'first' ? primary : copy;
    truncateSync(damaged, good.length / 2);
    const another = makeBackup(db, 'manual-new')!;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await backups.run();
      expect(backups.status()).toMatchObject({ second: { copied: null }, problem: expect.stringContaining(name) });
      expect(readFileSync(damaged)).toEqual(good.subarray(0, good.length / 2));
      expect(readFileSync(shorter === 'first' ? copy : primary)).toEqual(good);
      expect(readFileSync(join(second, 'backups', 'swanflowy-manual-new.db'))).toEqual(readFileSync(another));
    } finally {
      log.mockRestore();
    }
    writeFileSync(damaged, good);
    await backups.run();
    expect(backups.status()).toMatchObject({ second: { copied: expect.any(Number) }, problem: null });
  });

  it.each(['db', 'opml'])('spots a changed byte in the %s backup, even when the size and date match', async (ext) => {
    const second = join(dir, 'second');
    mkdirSync(second);
    const primary = makeBackup(db, 'manual')!.replace(/db$/, ext);
    const name = `swanflowy-manual.${ext}`;
    const copy = join(second, 'backups', name);
    const backups = new Backups(db, second);
    await backups.run();
    const date = new Date('2025-06-11T01:00:00Z');
    utimesSync(copy, date, date);
    await backups.run();
    expect(backups.status().problem).toBeNull();
    const reads = vi.spyOn(fs, 'createReadStream');
    syncBuiltinESMExports();
    try {
      await backups.run();
      expect(reads).not.toHaveBeenCalledWith(copy);
    } finally {
      reads.mockRestore();
      syncBuiltinESMExports();
    }
    const good = readFileSync(primary);
    const changed = Buffer.from(good);
    changed[0] = changed[0]! ^ 1;
    writeFileSync(copy, changed);
    utimesSync(copy, date, date);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await backups.run();
      expect(backups.status()).toMatchObject({ second: { copied: null }, problem: expect.stringContaining(name) });
      expect(readFileSync(primary)).toEqual(good);
      expect(readFileSync(copy)).toEqual(changed);
    } finally {
      log.mockRestore();
    }
    writeFileSync(copy, good);
    await backups.run();
    expect(backups.status().problem).toBeNull();
  });

  it('rejects a second folder whose backups lead to the original directory', async () => {
    const second = join(dir, 'second');
    mkdirSync(second);
    const original = makeBackup(db, 'manual')!;
    fs.symlinkSync(join(db.dir, 'backups'), join(second, 'backups'), 'junction');
    const backups = new Backups(db, second);
    await expect(backups.copy()).rejects.toThrow(/same folder/);
    expect(existsSync(original)).toBe(true);
  });

  it('replaces a damaged attachment there, but never by one that is damaged here', async () => {
    await setUp();
    const second = join(dir, 'second');
    const [here, copy] = [join(dir, 'data', 'files', hash.slice(0, 2)), join(second, 'files', hash.slice(0, 2))];
    mkdirSync(here, { recursive: true });
    mkdirSync(second);
    writeFileSync(join(here, hash), content);
    const backups = new Backups(db, second);
    await backups.run();
    writeFileSync(join(copy, hash), '');
    await backups.run();
    expect(readFileSync(join(copy, hash))).toEqual(content);
    const damaged = Buffer.alloc(content.length);
    writeFileSync(join(copy, hash), damaged);
    await backups.run();
    expect(readFileSync(join(copy, hash))).toEqual(content);
    writeFileSync(join(here, hash), damaged);
    await backups.run();
    expect(readFileSync(join(copy, hash))).toEqual(content);
    writeFileSync(join(here, hash), 'half');
    await backups.run();
    expect(readFileSync(join(copy, hash))).toEqual(content);
    expect(listed(copy)).toEqual([hash]);
    expect(backups.status().problem).toBeNull();
  });

  it('checks a changed copy again, and reports damage right away when neither disk has the right bytes', async () => {
    const second = join(dir, 'second');
    const here = join(db.dir, 'files', hash.slice(0, 2));
    const copy = join(second, 'files', hash.slice(0, 2), hash);
    mkdirSync(here, { recursive: true });
    mkdirSync(second);
    writeFileSync(join(here, hash), content);
    const backups = new Backups(db, second);
    await backups.run();
    const date = new Date('2025-06-11T01:00:00Z');
    utimesSync(copy, date, date);
    await backups.run();
    const reads = vi.spyOn(fs, 'createReadStream');
    syncBuiltinESMExports();
    try {
      await backups.run();
      expect(reads).not.toHaveBeenCalledWith(copy);
      // If even the file's change time is unreliable, the cached result still expires.
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 7 * 86_400_000 });
      await backups.copy();
      expect(reads).toHaveBeenCalledWith(copy);
    } finally {
      reads.mockRestore();
      syncBuiltinESMExports();
    }
    writeFileSync(join(here, hash), Buffer.alloc(content.length, 1));
    const other = Buffer.alloc(content.length, 2);
    writeFileSync(copy, other);
    utimesSync(copy, date, date);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await backups.run();
    log.mockRestore();
    expect(backups.status().problem).toContain(hash);
    expect(readFileSync(copy)).toEqual(other);
    writeFileSync(join(here, hash), content);
    await backups.run();
    expect(backups.status().problem).toBeNull();
    expect(readFileSync(copy)).toEqual(content);
  });

  it.each(['ENOSPC', 'EIO'])('reports a damaged copy immediately when replacing it fails with %s', async (code) => {
    const second = join(dir, 'second');
    const here = join(db.dir, 'files', hash.slice(0, 2));
    const copy = join(second, 'files', hash.slice(0, 2), hash);
    mkdirSync(here, { recursive: true });
    mkdirSync(second);
    writeFileSync(join(here, hash), content);
    const backups = new Backups(db, second);
    await backups.run();
    expect(backups.status()).toMatchObject({ second: { copied: expect.any(Number) }, problem: null });
    const damaged = Buffer.alloc(content.length);
    writeFileSync(copy, damaged);
    const rename = fs.promises.rename;
    const disk = vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
      if (to === copy) throw Object.assign(new Error(`${code}: rename to ${copy}`), { code });
      await rename(from, to);
    });
    syncBuiltinESMExports();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await backups.run();
      expect(backups.status()).toMatchObject({ second: { copied: null }, problem: expect.stringContaining(`Attachment ${hash} is damaged`) });
      expect(backups.status().problem).toContain(code === 'ENOSPC' ? 'disk is full' : code);
      expect(readFileSync(copy)).toEqual(damaged);
      expect(listed(join(second, 'files'))).toEqual([hash]);
    } finally {
      disk.mockRestore();
      syncBuiltinESMExports();
      log.mockRestore();
    }
    await backups.run();
    expect(readFileSync(copy)).toEqual(content);
    expect(backups.status()).toMatchObject({ second: { copied: expect.any(Number) }, problem: null });
  });

  it('checks a chosen backup and its attachments on either disk, without writing to it or opening live data', async () => {
    const token = await setUp();
    const o = new Outline();
    const id = add(o, 'Receipt');
    const also = add(o, 'Invoice');
    const file = { id: 'f', hash, name: 'receipt.txt', type: 'text/plain', size: content.length };
    o.run([{ t: 'file+', id, file }, { t: 'file+', id: also, file }]);
    await call(`/api/files/${hash}`, { token, method: 'PUT', body: content });
    o.run(remove(o, [id]));
    await sync(o, token);
    const second = join(dir, 'second');
    mkdirSync(second);
    const first = makeBackup(db, 'manual')!;
    await new Backups(db, second).copy();
    const backup = join(second, 'backups', 'swanflowy-manual.db');
    const copy = join(second, 'files', hash.slice(0, 2), hash);
    const absent = join(dir, 'no live server');
    const check = (file: string) => spawnSync(process.execPath, [join(import.meta.dirname, '../src/main.ts'), 'check-backup', file],
      { env: { ...process.env, DATA_DIR: absent }, encoding: 'utf8' });
    const before = listed(second);
    const snapshot = readFileSync(backup);
    expect(check(first)).toMatchObject({ status: 0, stdout: expect.stringMatching(/1 attachment.*\d+ ms/) });
    expect(await checkSnapshot(backup)).toBe(1);
    writeFileSync(copy, Buffer.alloc(1));
    await expect(checkSnapshot(backup)).rejects.toThrow(hash);
    const damaged = Buffer.alloc(content.length);
    writeFileSync(copy, damaged);
    const result = check(backup);
    expect(result.status).toBe(1);
    for (const part of [hash, id, also, backup]) expect(result.stderr).toContain(part);
    expect(result.stderr).toMatch(/\d+ ms/);
    expect(result.stderr).not.toMatch(/Receipt|Invoice|receipt.txt/);
    expect(readFileSync(copy)).toEqual(damaged);
    expect(readFileSync(backup)).toEqual(snapshot);
    expect(listed(second)).toEqual(before);
    rmSync(copy);
    await expect(checkSnapshot(backup)).rejects.toThrow(hash);
    expect(existsSync(copy)).toBe(false);
    writeFileSync(backup, 'bad database');
    await expect(checkSnapshot(backup)).rejects.toThrow('damaged');
    expect(await checkSnapshot(first)).toBe(1);
    expect(existsSync(absent)).toBe(false);
  });

  it('says so when the folder is not there, instead of filling an empty place', async () => {
    const second = join(dir, 'not mounted');
    const backups = new Backups(db, second);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await backups.run();
    expect(log).toHaveBeenCalled();
    expect(existsSync(second)).toBe(false);
    await stop();
    await start({ backups });
    const token = await setUp();
    expect((await call('/api/backups')).status).toBe(401);
    expect(await (await call('/api/backups', { token })).json()).toMatchObject({ second: { copied: null }, problem: expect.stringMatching(/second folder fails: ENOENT/) });
    mkdirSync(second);
    await backups.run();
    expect(backups.status().problem).toBeNull();
    log.mockRestore();
  });

  it('that does not answer any more holds up nothing else, and after a day the app says so', async () => {
    const second = join(dir, 'second');
    mkdirSync(second);
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    const backups = new Backups(db, second);
    await backups.run();
    vi.spyOn(backups, 'copy').mockReturnValue(new Promise(() => {}));
    backups.start();
    const hours = (n: number) => vi.advanceTimersByTime(n * 3_600_000);
    hours(25);
    expect(backups.status().problem).toBeNull();
    hours(2);
    expect(backups.status().problem).toMatch(/second folder fails: it was not finished/);
    hours(5 * 24 - 27);
    backups.stop();
    expect(listed(join(dir, 'data', 'backups')).filter((f) => f.endsWith('.db'))).toHaveLength(6);
  });

  it('gets everything else when one file here cannot be read', async () => {
    await setUp();
    const second = join(dir, 'second');
    mkdirSync(second);
    const at = (h: string) => join(dir, 'data', 'files', h.slice(0, 2));
    for (const h of ['00'.repeat(32), hash]) mkdirSync(at(h), { recursive: true });
    writeFileSync(join(at(hash), hash), content);
    const bad = join(at('00'), '00'.repeat(32));
    writeFileSync(bad, 'x');
    const real = fs.createReadStream;
    const disk = vi.spyOn(fs, 'createReadStream').mockImplementation((path, options) => real(path === bad ? join(dir, 'a bad sector') : path, options as object));
    syncBuiltinESMExports();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const backups = new Backups(db, second);
    await backups.run();
    disk.mockRestore();
    syncBuiltinESMExports();
    log.mockRestore();
    expect(backups.status().problem).toMatch(/second folder fails/);
    expect(listed(join(second, 'files')).filter((f) => !f.endsWith('.partial'))).toEqual([hash]);
    expect(listed(join(second, 'backups'))).toEqual(listed(join(dir, 'data', 'backups')));
  });

  it('gets no half files, also when the disk says that all went well', async () => {
    const second = join(dir, 'second');
    mkdirSync(second);
    const real = fs.createWriteStream;
    const disk = vi.spyOn(fs, 'createWriteStream').mockImplementation((path, options) => {
      const stream = real(path, options as object);
      stream.write = () => true;
      return stream;
    });
    syncBuiltinESMExports();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const backups = new Backups(db, second);
    await backups.run();
    expect(backups.status().problem).toMatch(/was not copied completely/);
    expect(listed(join(second, 'backups')).filter((f) => !f.endsWith('.partial'))).toEqual([]);
    disk.mockRestore();
    syncBuiltinESMExports();
    log.mockRestore();
    await backups.run();
    expect(backups.status().problem).toBeNull();
    expect(listed(join(second, 'backups'))).toEqual(listed(join(dir, 'data', 'backups')));
  });
});

describe('backups', () => {
  it('writes one a day, prunes old ones, and can be restored', async () => {
    const token = await setUp();
    const o = new Outline();
    const id = add(o, 'precious');
    await sync(o, token);
    const lost = new Agents(db).create('Lost', 'write');
    const file = makeBackup(db, '2026-01-02')!;
    expect(makeBackup(db, '2026-01-02')).toBeNull();
    expect(readFileSync(file.replace('.db', '.opml'), 'utf8')).toContain('text="precious"');
    const backups = join(dir, 'data', 'backups');
    for (let m = 1; m <= 12; m++) for (let d = 1; d <= 28; d++) {
      writeFileSync(join(backups, `swanflowy-2025-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}.db`), '');
    }
    pruneBackups(db.dir);
    expect(readdirSync(backups).filter((f) => f.endsWith('.db'))).toHaveLength(14 + 11);

    o.run([{ t: 'text', id, f: 'text', base: 'precious', v: 'ruined' }]);
    const extra = add(o, 'written after the backup');
    await sync(o, token);
    new Agents(db).remove(lost.agent.id);
    const newer = new Agents(db).create('Newer', 'read');
    const browser = new Agents(db).connect('Through a browser', 'read', 'claude.ai', 'its id');
    // A server that is still running would write on into the replaced file.
    expect(() => restoreBackup(join(dir, 'data'), file)).toThrow(/still running/);
    await sync(o, token);
    await stop();
    restoreBackup(join(dir, 'data'), file);
    await start();
    // Going back does not let anyone in who was removed since.
    expect(new Agents(db).find(lost.token)).toBeNull();
    expect(new Agents(db).find(newer.token)).toMatchObject({ name: 'Newer' });
    expect(new Agents(db).renew(browser.refresh, 'its id')).not.toBeNull();
    // A device that is ahead of the restored server adds what is missing and takes the restored text.
    await sync(o, token);
    expect(o.get(id)!.text).toBe('precious');
    expect(o.get(extra)!.text).toBe('written after the backup');
    expect(readdirSync(backups).some((f) => f.startsWith('before-restore-'))).toBe(true);

    // A backup from before agents could be shown the journal.
    await stop();
    const older = join(dir, 'older.db');
    copyFileSync(file, older);
    const sql = new DatabaseSync(older);
    sql.exec('ALTER TABLE agents DROP COLUMN journal');
    sql.close();
    restoreBackup(join(dir, 'data'), older);
    await start();
    expect(new Agents(db).find(newer.token)).toMatchObject({ name: 'Newer', journal: false });

    await stop();
    writeFileSync(join(dir, 'data', 'swanflowy.db'), 'not a database any more, '.repeat(500));
    const { aside, wasDamaged } = restoreBackup(join(dir, 'data'), file);
    expect(wasDamaged).toBe(true);
    await start();
    expect(readFileSync(aside!, 'utf8')).toContain('not a database any more');
    const fresh = new Outline();
    await sync(fresh, token);
    expect(fresh.get(id)!.text).toBe('precious');
  });

  it('bring back who may get in after the server started once in an empty folder', async () => {
    const token = await setUp();
    const file = makeBackup(db, 'manual')!;
    copyFileSync(file, join(dir, 'kept.db'));
    await stop();
    rmSync(join(dir, 'data'), { recursive: true });
    await start();
    expect(db.meta('password')).toBeUndefined();
    await stop();
    restoreBackup(join(dir, 'data'), join(dir, 'kept.db'));
    await start();
    expect((await call('/api/backups', { token })).status).toBe(200);
  });

  it('can be the database of a copy of the folder, with its newest words still next to it', async () => {
    const token = await setUp();
    const o = new Outline();
    add(o, 'Plan');
    await sync(o, token);
    // As a snapshot of the disk has it: in the middle of the work, and only to read.
    const snapshot = join(dir, 'snapshot');
    cpSync(join(dir, 'data'), snapshot, { recursive: true });
    expect(statSync(join(snapshot, 'swanflowy.db-wal')).size).toBeGreaterThan(0);
    chmodSync(join(snapshot, 'swanflowy.db'), 0o444);
    await stop();
    rmSync(join(dir, 'data'), { recursive: true });
    mkdirSync(join(dir, 'data'));
    restoreBackup(join(dir, 'data'), join(snapshot, 'swanflowy.db'));
    expect(statSync(join(dir, 'data', 'swanflowy.db')).mode & 0o200).toBeTruthy();
    await start();
    const other = new Outline();
    await sync(other, token);
    expect(texts(other)).toEqual(['Plan']);
  });
});

describe('a backup that went wrong', () => {
  it('is one that is more than a day old, whatever the reason', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const backups = new Backups(db, null);
    await backups.run();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const later = (hours: number) => vi.setSystemTime(Date.now() + hours * 3_600_000);
    later(25);
    expect(backups.status().problem).toBeNull();
    later(2);
    expect(backups.status().problem).toBe('The server cannot make backups: the last one is more than a day old');
    const disk = vi.spyOn(db.sql, 'prepare').mockImplementation(() => { throw Object.assign(new Error('database or disk is full'), { errcode: 13 }); });
    await backups.run();
    expect(backups.status().problem).toBe('The server cannot make backups: its disk is full');
    disk.mockRestore();
    log.mockRestore();
    await backups.run();
    expect(backups.status().problem).toBeNull();
    vi.useRealTimers();
  });

  it('is not one of which only the .opml could not be written, and what is old goes then too', async () => {
    const folder = join(dir, 'data', 'backups');
    mkdirSync(folder);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2025-02-01T12:00') });
    for (let d = 3; d <= 31; d++) writeFileSync(join(folder, `swanflowy-2025-01-${String(d).padStart(2, '0')}.db`), '');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    // As with an outline that is thousands of levels deep.
    vi.spyOn(db, 'toOpml').mockImplementation(() => { throw new RangeError('Maximum call stack size exceeded'); });
    const backups = new Backups(db, null);
    await backups.run();
    expect(backups.status()).toMatchObject({ made: expect.any(Number), problem: null });
    expect(log.mock.calls.flat().join()).toMatch(/not the \.opml/);
    log.mockRestore();
    expect(readdirSync(folder)).toContain(`swanflowy-${formatDate(new Date())}.db`);
    expect(readdirSync(folder)).toHaveLength(1 + 14);
    vi.useRealTimers();
  });

  it('is announced by a disk that is almost full', () => {
    const backups = new Backups(db, null);
    const disk = vi.spyOn(fs, 'statfsSync');
    const room = (bytes: number) => {
      disk.mockReturnValue({ blocks: 1e6, bavail: bytes / 4096, bsize: 4096 } as ReturnType<typeof statfsSync>);
      syncBuiltinESMExports();
      return backups.status().problem;
    };
    expect(room(5e9)).toBeNull();
    expect(room(640e6)).toMatch(/^The disk of your server is almost full: 640 MB left/);
    disk.mockRestore();
    syncBuiltinESMExports();
  });

  it.each<[string, RegExp, (file: string) => void]>([
    ['is damaged', /damaged/, (file) => { const bytes = readFileSync(file); const page = bytes.indexOf('Bullet 7 ') & ~4095; writeFileSync(file, bytes.fill(7, page, page + 4096)); }],
    ['is cut off', /damaged|malformed/, (file) => truncateSync(file, statSync(file).size / 2)],
    ['lacks a bullet', /not complete \(29 of 30 bullets\)/, (file) => { const sql = new DatabaseSync(file); sql.exec('DELETE FROM nodes WHERE seq = 3'); sql.close(); }],
  ])('%s: it is not kept, the older ones are, the app says so, and it is made again', async (_, problem, harm) => {
    const token = await setUp();
    const o = new Outline();
    for (let i = 0; i < 30; i++) add(o, `Bullet ${i} `.repeat(20));
    await sync(o, token);
    const folder = join(dir, 'data', 'backups');
    makeBackup(db, '2026-01-02');
    const good = readdirSync(folder);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const prepare = db.sql.prepare.bind(db.sql);
    const disk = vi.spyOn(db.sql, 'prepare').mockImplementation((text) => {
      const statement = prepare(text);
      return text.startsWith('VACUUM') ? { run: (file: string) => { statement.run(file); harm(file); } } as unknown as typeof statement : statement;
    });
    const backups = new Backups(db, null);
    await backups.run();
    expect(backups.status()).toMatchObject({ made: null, problem: expect.stringMatching(problem) });
    expect(readdirSync(folder)).toEqual(good);
    expect(() => makeBackup(db, 'manual')).toThrow(problem);
    expect(readdirSync(folder)).toEqual(good);
    disk.mockRestore();
    log.mockRestore();
    await backups.run();
    expect(backups.status()).toMatchObject({ made: expect.any(Number), problem: null });
    expect(readdirSync(folder)).toHaveLength(good.length + 2);
  });
});

describe('going back to a backup that is damaged', () => {
  it('is refused, and nothing changes', async () => {
    const o = new Outline();
    for (let i = 0; i < 30; i++) add(o, `Bullet ${i} `.repeat(20));
    const token = await setUp();
    await sync(o, token);
    const file = makeBackup(db, '2026-01-02')!;
    const bytes = readFileSync(file);
    const page = bytes.indexOf('Bullet 7 ') & ~4095;
    writeFileSync(file, bytes.fill(7, page, page + 4096));
    add(o, 'written since');
    await sync(o, token);
    await stop();
    const folder = readdirSync(join(dir, 'data', 'backups'));
    for (const damaged of [file, join(dir, 'secret.txt')]) expect(() => restoreBackup(join(dir, 'data'), damaged)).toThrow(/damaged, or not a backup/);
    expect(readdirSync(join(dir, 'data', 'backups'))).toEqual(folder);
    await start();
    const other = new Outline();
    await sync(other, token);
    expect(texts(other)).toEqual(texts(o));
  });
});

describe('going back to a backup, when that is cut short', () => {
  /** What a folder with data has when the server starts there. */
  const look = (at: string) => {
    const found = new Database(at);
    const { note } = [...found.query('SELECT data FROM nodes').all()].map((row) => JSON.parse(row.data as string) as { note: string })[0]!;
    const is = { note, password: found.meta('password'), devices: new Auth(found).sessions().map((s) => s.name), again: found.meta('lost') !== undefined };
    found.close();
    return is;
  };

  it.each([['a plain one', false], ['with what is newer', true]])('is all of it or nothing, and lets nobody in who was signed out: %s', async (_, keepNewer) => {
    const token = await setUp();
    const o = new Outline();
    const id = add(o, 'Plan');
    await sync(o, token);
    const auth = new Auth(db);
    auth.createSession('stolen');
    const file = makeBackup(db, 'manual')!.slice(join(dir, 'data').length);
    auth.endSession(auth.sessions().find((s) => s.name === 'stolen')!.id);
    await auth.setPassword('a new and better one');
    o.run([{ t: 'text', id, f: 'note', base: '', v: 'since then' }]);
    await sync(o, token);
    await stop();
    const before = look(join(dir, 'data'));
    expect(before).toMatchObject({ note: 'since then', devices: ['first'], again: false });

    // The power goes before each step, and when only half of a file is copied.
    const cuts: string[] = [];
    let busy = false;
    const cut = (half?: string) => {
      if (busy) return;
      busy = true;
      const at = join(dir, `cut ${cuts.length}`);
      cpSync(join(dir, 'data'), at, { recursive: true });
      if (half) truncateSync(join(at, half.slice(join(dir, 'data').length)), statSync(half).size / 2);
      cuts.push(at);
      busy = false;
    };
    const { exec, prepare } = DatabaseSync.prototype;
    const { renameSync, rmSync: remove } = fs;
    const spies = [
      vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: DatabaseSync, sql) { cut(); exec.call(this, sql); }),
      vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (this: DatabaseSync, sql) {
        cut();
        const statement = prepare.call(this, sql);
        if (sql !== 'VACUUM INTO ?') return statement;
        return { run: (to: string) => { statement.run(to); cut(to); } } as unknown as StatementSync;
      }),
      vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => { cut(); renameSync(from, to); }),
      vi.spyOn(fs, 'rmSync').mockImplementation((path, options) => { cut(); remove(path, options); }),
    ];
    syncBuiltinESMExports();
    restoreBackup(join(dir, 'data'), join(dir, 'data', file), keepNewer);
    for (const spy of spies) spy.mockRestore();
    syncBuiltinESMExports();

    const after = look(join(dir, 'data'));
    expect(after).toEqual({ note: '', password: before.password, devices: ['first'], again: true });
    expect(cuts.length).toBeGreaterThan(15);
    for (const at of cuts) {
      expect([before, after]).toContainEqual(look(at));
      // Those that are there under their name are whole.
      for (const name of readdirSync(join(at, 'backups')).filter((f) => f.endsWith('.db'))) {
        const sql = new DatabaseSync(join(at, 'backups', name), { readOnly: true });
        expect(sql.prepare('PRAGMA quick_check(1)').get()!.quick_check, name).toBe('ok');
        sql.close();
      }
      restoreBackup(at, join(at, file), keepNewer);
      expect(look(at)).toEqual(after);
      expect(readdirSync(at).filter((f) => f.startsWith('swanflowy.db'))).toEqual(['swanflowy.db']);
    }
    await start();
  });

  it('tells who has the name wrong which ones there are, and not to stop the server', async () => {
    const restore = (...args: string[]) => spawnSync(process.execPath, [join(import.meta.dirname, '../src/main.ts'), 'restore', ...args],
      { env: { ...process.env, DATA_DIR: join(dir, 'data') }, encoding: 'utf8' });
    expect(restore('/nas/a.db')).toMatchObject({ status: 1, stderr: `There is no /nas/a.db. There are none in ${join(dir, 'data')} either.\n` });
    const folder = join(dir, 'data', 'backups');
    const files = [1, 2, 3, 4, 5, 6].map((n) => join(folder, `swanflowy-2026-12-0${n}.db`));
    for (const [n, file] of files.entries()) {
      writeFileSync(file, '');
      utimesSync(file, n, n);
    }
    const said = restore('--keep-newer', '/nas/a.db');
    expect(said).toMatchObject({ status: 1, stdout: '', stderr: expect.stringMatching(/^There is no \/nas\/a\.db\. These are the newest/) });
    expect(said.stderr.match(/\S+\.db$/gm)).toEqual(files.slice(1).reverse());
    expect(restore().stderr).toMatch(/^Stop the server first/);
  });

  it('changes nothing when there is no room for it', async () => {
    const token = await setUp();
    const o = new Outline();
    add(o, 'Plan');
    await sync(o, token);
    const file = makeBackup(db, 'manual')!;
    add(o, 'Later');
    await sync(o, token);
    await stop();
    const there = () => readdirSync(join(dir, 'data'), { recursive: true }).filter((f) => f !== 'swanflowy.db-wal' && f !== 'swanflowy.db-shm').sort();
    const before = there();
    const { prepare } = DatabaseSync.prototype;
    const disk = vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (this: DatabaseSync, sql) {
      const statement = prepare.call(this, sql);
      if (sql !== 'VACUUM INTO ?') return statement;
      return {
        run: (to: string) => {
          if (!to.endsWith('.new')) return statement.run(to);
          writeFileSync(to, 'half');
          throw Object.assign(new Error('database or disk is full'), { errcode: 13 });
        },
      } as unknown as StatementSync;
    });
    expect(() => restoreBackup(join(dir, 'data'), file)).toThrow('There is not enough room on the disk. Nothing was changed.');
    disk.mockRestore();
    expect(there()).toEqual(before);
    await start();
    const other = new Outline();
    await sync(other, token);
    expect(texts(other)).toEqual(['Plan', 'Later']);
  });
});

describe('the daily clean-up', () => {
  it('forgets devices, programs and log entries after their time, and keeps the rest', async () => {
    const token = await setUp();
    const agents = new Agents(db);
    const key = agents.create('Key', 'read');
    agents.connect('Forgotten', 'read', 'claude.ai', 'x');
    agents.connect('In use', 'read', 'claude.ai', 'x');
    const auth = new Auth(db);
    auth.createSession('Old phone');
    const days = (n: number) => Date.now() - n * 86_400_000;
    db.query(`UPDATE sessions SET seen = ? WHERE name = 'Old phone'`).run(days(181));
    db.query(`UPDATE agents SET created = ?`).run(days(400));
    db.query(`UPDATE agents SET seen = ? WHERE name = 'In use'`).run(days(179));
    for (const [what, age] of [['long ago', 91], ['lately', 89]] as const) {
      db.query('INSERT INTO agent_log (at, agent, what) VALUES (?, ?, ?)').run(days(age), 'Key', what);
    }
    await new Backups(db, null).run();
    expect(auth.sessions()).toHaveLength(1);
    expect((await call('/api/sessions', { token })).status).toBe(200);
    expect(agents.list().map((a) => a.name).sort()).toEqual(['In use', 'Key']);
    expect(agents.find(key.token)).not.toBeNull();
    expect(new Desk(db).log().map((l) => l.what)).toEqual(['lately']);
  });

  it('waits when the clock is suddenly years ahead', async () => {
    const token = await setUp();
    const o = new Outline();
    const id = add(o, 'A long first version');
    await sync(o, token);
    o.run([{ t: 'text', id, f: 'text', base: 'A long first version', v: 'Short' }]);
    await sync(o, token);
    const backups = new Backups(db, null);
    await backups.run();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 800 * 86_400_000 });
    for (let day = 0; day < 14; day++) {
      await backups.run();
      vi.setSystemTime(Date.now() + 86_400_000);
    }
    expect(db.versions(id).map((v) => v.text)).toEqual(['Short', 'A long first version']);
    expect(new Auth(db).sessions()).toHaveLength(1);
    // Two weeks later nobody has set it back: it was right after all.
    await backups.run();
    expect(new Auth(db).sessions()).toHaveLength(0);
    vi.useRealTimers();
  });
});

describe('a server that went back in time', () => {
  afterEach(() => void vi.useRealTimers());
  const edit = (o: Outline, id: string, v: string) => o.run([{ t: 'text', id, f: 'text', base: o.get(id)!.text, v }]);

  it('has the newest state again when an earlier copy of the data folder was put back', async () => {
    const token = await setUp();
    const phone = new Outline();
    const laptop = new Outline();
    const plan = add(phone, 'Plan v1');
    const done = add(phone, 'to check');
    await sync(phone, token);
    await sync(laptop, token);
    await stop();
    cpSync(join(dir, 'data'), join(dir, 'copy'), { recursive: true });
    await start();
    // An ordinary restart is nothing special.
    const request = laptop.nextRequest();
    expect(await (await call('/api/sync', { json: request, token })).json()).not.toHaveProperty('reset');
    for (const v of ['Plan v2', 'Plan v3']) {
      edit(phone, plan, v);
      phone.run([{ t: 'set', id: done, f: 'done', v: 5 }]);
      await sync(phone, token);
    }
    await stop();
    rmSync(join(dir, 'data'), { recursive: true });
    cpSync(join(dir, 'copy'), join(dir, 'data'), { recursive: true });
    await start();
    // New edits come in before the phone connects, so the count alone does not show that something is missing.
    for (let i = 0; i < 20; i++) add(laptop, `new ${i}`);
    await sync(laptop, token);
    expect(laptop.get(plan)!.text).toBe('Plan v1');
    await sync(phone, token);
    await sync(laptop, token);
    for (const o of [phone, laptop]) {
      expect(o.get(plan)!.text).toBe('Plan v3');
      expect(o.get(done)!.done).toBe(5);
      expect(o.children(ROOT)).toHaveLength(22);
    }
  });

  it('keeps what devices have that is newer than a backup: in a list, or in its place after a broken disk', async () => {
    const token = await setUp();
    const o = new Outline();
    const id = add(o, 'Plan v1');
    await sync(o, token);
    const file = makeBackup(db, '2026-01-02')!;
    edit(o, id, 'Plan v2');
    await sync(o, token);
    await stop();
    restoreBackup(join(dir, 'data'), file);
    await start();
    await sync(o, token);
    expect(texts(o)).toEqual(['Newer versions', 'Plan v2', 'Plan v1']);
    await stop();
    restoreBackup(join(dir, 'data'), file, true);
    await start();
    edit(o, id, 'Plan v3');
    await sync(o, token);
    expect(o.get(id)!.text).toBe('Plan v3');
  });

  it.each<['restored' | 'restored, with what is newer' | 'copied back' | 'copied back, and started once more', string[]]>([
    ['restored', ['Newer versions', 'Funny speech', 'speech for Ana']],
    ['restored, with what is newer', ['Funny speech for Ana']],
    // Nobody told the server, so it does not know what this said before.
    ['copied back', ['Newer versions', 'Funny speech', 'speech for Ana']],
    ['copied back, and started once more', ['Newer versions', 'Funny speech', 'speech for Ana']],
  ])('loses nothing that was written on both sides since then: %s', async (how, expected) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const token = await setUp();
    const [phone, laptop, tablet] = [new Outline(), new Outline(), new Outline()];
    const speech = add(laptop, 'Notes for the speech');
    await sync(laptop, token);
    await sync(tablet, token);
    edit(laptop, speech, 'speech');
    for (const o of [laptop, phone]) await sync(o, token);
    const file = makeBackup(db, '2026-01-02')!;
    await stop();
    cpSync(join(dir, 'data'), join(dir, 'copy'), { recursive: true });
    await start();
    edit(phone, speech, 'Funny speech');
    await sync(phone, token);
    await stop();
    if (how.startsWith('restored')) restoreBackup(join(dir, 'data'), file, how !== 'restored');
    else {
      rmSync(join(dir, 'data'), { recursive: true });
      cpSync(join(dir, 'copy'), join(dir, 'data'), { recursive: true });
    }
    await start();
    // The laptop is there first, and the phone long after that.
    await sync(laptop, token);
    vi.setSystemTime(Date.now() + 400 * 86_400_000);
    edit(laptop, speech, 'speech for Ana');
    await sync(laptop, token);
    db.clearOld();
    if (how.endsWith('once more')) {
      await stop();
      await start();
    }
    for (const o of [phone, laptop, tablet, phone]) await sync(o, token);
    for (const o of [phone, laptop, tablet]) expect(texts(o)).toEqual(expected);
  });

  it.each([
    { keepNewer: false, when: 'before' }, { keepNewer: false, when: 'after' },
    { keepNewer: true, when: 'before' }, { keepNewer: true, when: 'after' },
  ])('keeps the phone’s edits when a newer backup is restored before it catches up (made $when the laptop edit, keep newer: $keepNewer)', async ({ keepNewer, when }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const token = await setUp();
    const [phone, laptop] = [new Outline(), new Outline()];
    const [plan, route, tickets] = [add(phone, 'Plan'), add(phone, 'Route'), add(phone, 'Tickets')];
    for (const device of [phone, laptop]) await sync(device, token);
    const first = makeBackup(db, '2026-01-02')!;
    const restore = async (path: string) => {
      await stop();
      restoreBackup(join(dir, 'data'), path, keepNewer);
      await start();
    };
    vi.setSystemTime(Date.now() + 2000);
    const body = 'Return ticket';
    const hash = createHash('sha256').update(body).digest('hex');
    const file = { id: 'ticket', hash, name: 'ticket.txt', type: 'text/plain', size: body.length };
    expect((await call(`/api/files/${hash}`, { token, method: 'PUT', body })).status).toBe(201);
    edit(phone, plan, 'Plan for summer');
    phone.run([{ t: 'text', id: route, f: 'note', base: '', v: 'Walk east' }, { t: 'file+', id: tickets, file }]);
    await sync(phone, token);
    await restore(first);
    await sync(laptop, token);
    const early = when === 'before' ? makeBackup(db, '2026-01-03') : null;
    if (when === 'before') expect(early).toBeTruthy();
    vi.setSystemTime(Date.now() + 2000);
    for (const id of [plan, route, tickets]) edit(laptop, id, `Family ${laptop.get(id)!.text}`);
    await sync(laptop, token);

    // The phone knows about the first restore, but its three offers still come from before it.
    const request = phone.nextRequest();
    const response = await (await call('/api/sync', { json: request, token })).json() as SyncResponse;
    expect(response.reset).toBe(true);
    phone.receive(request, response);
    expect(phone.pendingCount).toBe(3);
    vi.setSystemTime(Date.now() + 2000);
    await restore(early ?? makeBackup(db, '2026-01-03')!);
    const reopened = new Outline();
    reopened.load(structuredClone(phone.snapshot()));
    reopened.adopt(() => true);
    const fresh = new Outline();
    if (early) {
      // The laptop's newer copy arrives first. It cannot speak for the phone.
      await sync(laptop, token);
      await stop();
      await start();
    }
    for (const device of [reopened, laptop, reopened, fresh]) await sync(device, token);
    const rows = [...fresh.walk()];
    expect(rows.map((n) => n.text)).toEqual(expect.arrayContaining([
      expect.stringContaining('Family Plan'), 'Family Route', 'Family Tickets', expect.stringContaining('summer'),
    ]));
    expect(rows.map((n) => n.note)).toContain('Walk east');
    expect(rows.flatMap((n) => n.files)).toEqual([file]);
    expect(await (await call(`/api/files/${hash}`, { token })).text()).toBe(body);
    for (const device of [reopened, laptop]) {
      expect(device.pendingCount).toBe(0);
      expect([...device.walk()]).toEqual(rows);
    }
  });

  it.each([false, true])('recovers four devices after two restores, a lost reply and a restart (keep newer first: %s)', async (keepNewer) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const token = await setUp();
    const [phone, tablet, laptop, desktop] = [new Outline(), new Outline(), new Outline(), new Outline()];
    const trip = add(phone, 'Trip');
    const tickets = add(phone, 'Tickets', trip);
    for (const o of [phone, tablet, laptop, desktop]) await sync(o, token);
    const first = makeBackup(db, '2026-02-01')!;
    const restore = async (file: string, keep: boolean) => {
      await stop();
      vi.setSystemTime(Date.now() + 2000);
      restoreBackup(join(dir, 'data'), file, keep);
      await start();
    };
    const reopen = (o: Outline) => {
      const next = new Outline();
      next.load(structuredClone(o.snapshot()));
      next.adopt(() => true);
      return next;
    };
    // Each device works from the same list. Only the phone hears that its changes arrived.
    const contributions = Object.entries({ Oslo: phone, London: tablet, Berlin: laptop, Madrid: desktop }).map(([city, o]) => {
      const hash = createHash('sha256').update(city).digest('hex');
      const file = { id: city, hash, name: `${city}.txt`, type: 'text/plain', size: city.length };
      o.run([
        { t: 'text', id: trip, f: 'text', base: 'Trip', v: `Trip to ${city}` },
        { t: 'text', id: tickets, f: 'note', base: '', v: city },
        { t: 'file+', id: tickets, file },
      ]);
      return { city, file, id: add(o, `Hotel in ${city}`, trip) };
    });
    await sync(phone, token);
    const lost = tablet.nextRequest(2);
    const reply = await (await call('/api/sync', { json: lost, token })).json() as SyncResponse;
    expect(reply.acked).toEqual(lost.ops.map((op) => op.op));
    await restore(first, keepNewer);
    await sync(laptop, token);
    const second = makeBackup(db, '2026-02-02')!;
    // The phone has to offer its copy. Close it before it can do so.
    const request = phone.nextRequest();
    const reset = await (await call('/api/sync', { json: request, token })).json() as SyncResponse;
    expect(reset.reset).toBe(true);
    phone.receive(request, reset);
    await restore(second, !keepNewer);
    const devices = [reopen(tablet), laptop, reopen(phone), reopen(desktop)];
    for (const device of devices) await sync(device, token);
    // The files themselves arrive last, as they can when the devices were offline.
    for (const { city, file } of contributions) {
      expect((await call(`/api/files/${file.hash}`, { token, method: 'PUT', body: city })).status).toBe(201);
    }
    await stop();
    await start();
    const fresh = new Outline();
    await sync(fresh, token);
    const rows = [...fresh.walk()];
    // Each contribution must be visible in the right place, either in the original or under Newer versions.
    const titles = rows.filter((n) => n.text.startsWith('Trip')).flatMap((n) => n.text.split(' '));
    const copies = rows.filter((n) => n.text === 'Tickets');
    for (const { city, file, id } of contributions) {
      expect(titles).toContain(city);
      expect(copies.flatMap((n) => n.note.split(' '))).toContain(city);
      expect(copies.flatMap((n) => n.files)).toContainEqual(file);
      expect(rows.filter((n) => n.text === `Hotel in ${city}`)).toMatchObject([{ id, parent: trip }]);
      expect(await (await call(`/api/files/${file.hash}`, { token })).text()).toBe(city);
    }
    for (const device of devices) {
      await sync(device, token);
      expect(device.pendingCount).toBe(0);
      expect([...reopen(device).walk()]).toEqual(rows);
    }
  });

  it('can return to an earlier wording after the previous restore has finished', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const token = await setUp();
    const device = new Outline();
    const id = add(device, 'Plan');
    const restore = async (file: string) => {
      await stop();
      restoreBackup(join(dir, 'data'), file, true);
      await start();
      await sync(device, token);
    };
    await sync(device, token);
    await restore(makeBackup(db, '2026-01-02')!);
    vi.setSystemTime(Date.now() + 12 * 60_000);
    edit(device, id, 'Trip Plan');
    await sync(device, token);
    expect(db.hasSaid(id, 'Plan', '')).toBe(true);
    const later = makeBackup(db, '2026-01-03')!;
    vi.setSystemTime(Date.now() + 2000);
    edit(device, id, 'Plan');
    await sync(device, token);
    await restore(later);
    expect(device.get(id)?.text).toBe('Plan');
    expect(db.get(id)?.text).toBe('Plan');
  });

  it('has the words in the history that a newer version from a device replaced', async () => {
    const token = await setUp();
    const [phone, laptop] = [new Outline(), new Outline()];
    const id = add(phone, 'Call the bank');
    for (const o of [phone, laptop]) await sync(o, token);
    const file = makeBackup(db, '2026-01-02')!;
    edit(phone, id, 'Call the plumber');
    await sync(phone, token);
    await stop();
    restoreBackup(join(dir, 'data'), file, true);
    await start();
    for (const o of [laptop, phone, laptop]) await sync(o, token);
    expect(texts(laptop)).toEqual(['Call the plumber']);
    expect(db.versions(id).map((v) => v.text)).toEqual(['Call the plumber', 'Call the bank']);
  });
});

describe('a full disk', () => {
  // The limit of SQLite itself gives the same error.
  const limit = (pages: number) => db.sql.exec(`PRAGMA max_page_count = ${pages}`);

  it('is called that by the app and in the log, and when there is room again it is as if nothing had been', async () => {
    const token = await setUp();
    const o = new Outline();
    add(o, 'before');
    await sync(o, token);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    limit(1);
    add(o, 'written meanwhile '.repeat(1000));
    for (let i = 0; i < 3; i++) {
      const r = await call('/api/sync', { json: o.nextRequest(), token });
      expect([r.status, await r.json()]).toEqual([507, { error: 'The disk of your server is full' }]);
    }
    expect(log.mock.calls.flat().join()).toMatch(/^POST \/api\/sync failed: the disk is full/);
    log.mockRestore();
    expect(db.latest).toBe(db.query('SELECT MAX(seq) AS n FROM nodes').get()!.n);
    limit(100_000);
    await sync(o, token);
    await stop();
    await start();
    expect(await (await call('/api/sync', { json: o.nextRequest(), token })).json()).not.toHaveProperty('reset');
    expect(texts(o)).toHaveLength(2);
  });

  it('when the server starts is no reason to compare everything after the next start', async () => {
    const token = await setUp();
    const o = new Outline();
    add(o, 'one');
    await sync(o, token);
    await stop();
    await start();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    db.sql.exec(`CREATE TEMP TRIGGER no_room BEFORE INSERT ON starts BEGIN SELECT RAISE(ABORT, 'no room'); END`);
    expect((await call('/api/sync', { json: o.nextRequest(), token })).status).toBe(500);
    log.mockRestore();
    db.sql.exec('DROP TRIGGER no_room');
    add(o, 'two');
    await sync(o, token);
    await stop();
    await start();
    expect(await (await call('/api/sync', { json: o.nextRequest(), token })).json()).not.toHaveProperty('reset');
  });
});

describe('the web app', () => {
  it('is served with strict headers and nothing outside its folder', async () => {
    const page = await fetch(`${base}/`);
    expect(await page.text()).toContain('Swanflowy');
    expect(page.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect((await fetch(`${base}/assets/a.js`)).headers.get('cache-control')).toContain('immutable');
    expect((await fetch(`${base}/missing.js`)).status).toBe(404);
    // fetch would tidy these paths up, so send them as they are.
    for (const path of ['/../secret.txt', '/%2e%2e/secret.txt', '/assets/..%2f..%2fsecret.txt', '/..%5csecret.txt']) {
      const body = await new Promise<string>((resolve, reject) => {
        rawRequest(base, { path }, (r) => { let s = ''; r.on('data', (c) => (s += c)).on('end', () => resolve(s)); }).on('error', reject).end();
      });
      expect(body).not.toBe('secret');
    }
  });

  it('takes an address that is none for what it is, and not for a failure of its own', async () => {
    const status = await new Promise((resolve, reject) => {
      rawRequest(base, { path: '//' }, (r) => resolve(r.resume().statusCode)).on('error', reject).end();
    });
    expect(status).toBe(400);
  });
});
