import { createDecipheriv, createECDH, hkdfSync, randomBytes, webcrypto } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addTo, fromText, INBOX, remove, setDone, type Node } from '@swanflowy/core';
import { createApp } from '../src/app.ts';
import { Auth } from '../src/auth.ts';
import { Database } from '../src/db.ts';
import { Desk } from '../src/desk.ts';
import { Push, seal, type PushOptions } from '../src/push.ts';
import { listen, OPTIONS, problem, shut } from './helpers.ts';

const bytes = (text: string) => Buffer.from(text, 'base64url');

it('locks a message just as the example in the standard', () => {
  // RFC 8291, section 5.
  const mine = createECDH('prime256v1');
  mine.setPrivateKey(bytes('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'));
  const keys = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
  expect(seal('When I grow up, I want to be a watermelon', keys, mine, bytes('DGv6ra1nlYgDCS1FRnbzlw')).toString('base64url')).toBe(
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  );
});

/** A browser that allowed notifications: what it hands out, and what it gets to read. */
function madeUpBrowser(endpoint = 'https://push.example/one') {
  const own = createECDH('prime256v1');
  own.generateKeys();
  const auth = randomBytes(16);
  const derive = (secret: Buffer, salt: Buffer, info: string | Buffer, size: number) => Buffer.from(hkdfSync('sha256', secret, salt, info, size));
  return {
    endpoint, keys: { p256dh: own.getPublicKey('base64url'), auth: auth.toString('base64url') },
    read(body: Buffer): { id: string; at: string; title: string; of?: string } {
      const [salt, theirs, rest] = [body.subarray(0, 16), body.subarray(21, 86), body.subarray(86)];
      const secret = derive(own.computeSecret(theirs), auth, Buffer.concat([Buffer.from('WebPush: info\0'), own.getPublicKey(), theirs]), 32);
      const open = createDecipheriv('aes-128-gcm', derive(secret, salt, 'Content-Encoding: aes128gcm\0', 16), derive(secret, salt, 'Content-Encoding: nonce\0', 12));
      open.setAuthTag(rest.subarray(-16));
      return JSON.parse(Buffer.concat([open.update(rest.subarray(0, -16)), open.final()]).toString().replace(/\x02$/, ''));
    },
  };
}

describe('reminders for a browser without an open window', () => {
  let dir: string;
  let db: Database;
  let auth: Auth;
  let desk: Desk;
  let push: Push;
  let status: number;
  let sent: { to: string; headers: Record<string, string>; body: Buffer }[];
  const laptop = madeUpBrowser();
  const options: PushOptions = {
    post: async (to, headers, body) => {
      if (!status) throw new Error('ECONNREFUSED');
      sent.push({ to, headers, body });
      return status;
    },
  };

  /** Sets the clock, in UTC. */
  const at = (iso: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${iso}Z`) });
  const start = () => { push = new Push(db, auth, options); };
  const signIn = () => { auth.createSession('laptop'); return auth.sessions().at(-1)!.id; };
  const subscribe = (session: string, more: object = {}, browser = laptop) => push.add(session, { endpoint: browser.endpoint, keys: browser.keys, zone: 'UTC', ...more });
  const write = (text: string) => desk.edit((o) => addTo(o, INBOX, fromText(`- ${text}`)).drafts);
  const find = (text: string) => [...desk.readFor({ journal: true }).walk()].find((n: Node) => n.text.startsWith(text))!;
  /** What has come since the last time that somebody looked. */
  const look = async (iso?: string) => {
    if (iso) at(iso);
    sent = [];
    await push.look();
    return sent.map((s) => { const { title, at: time } = laptop.read(s.body); return `${time.slice(11)} ${title}`; });
  };

  beforeEach(() => {
    at('2026-12-25T08:00');
    dir = mkdtempSync(join(tmpdir(), 'swanflowy-'));
    db = new Database(dir);
    [auth, desk, status, sent] = [new Auth(db), new Desk(db), 201, []];
    start();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('come once, at their time', async () => {
    const session = signIn();
    expect(push.status(session)).toMatchObject({ on: false });
    expect(subscribe(session)).toMatchObject({ on: true });
    write('Medicine @2026-12-25 09:00');
    write('Call Zoé 📞 @2026-12-25 09:00');
    write('Bus @2026-12-25 09:01');
    write('Only a day @2026-12-25');
    expect(await look('2026-12-25T08:59:59')).toEqual([]);
    expect((await look('2026-12-25T09:00')).sort()).toEqual(['09:00 Call Zoé 📞', '09:00 Medicine']);
    expect(await look('2026-12-25T09:00:59')).toEqual([]);
    expect(await look('2026-12-25T09:01')).toEqual(['09:01 Bus']);
    expect(await look('2026-12-25T09:02')).toEqual([]);
  });

  it('say who sends them, and are only for a while', async () => {
    const { key } = subscribe(signIn());
    write('Medicine @2026-12-25 09:00');
    write('Bus @2026-12-25 09:10');
    await look('2026-12-25T09:15');
    const [first, second] = sent;
    expect(first).toMatchObject({ to: laptop.endpoint, headers: { TTL: '2700', Urgency: 'high', 'Content-Encoding': 'aes128gcm' } });
    expect(second!.headers.TTL).toBe('3300');
    const [, token, by] = first!.headers.Authorization!.match(/^vapid t=(.+), k=(.+)$/)!;
    expect(by).toBe(key);
    const [head, claims, signature] = token!.split('.') as [string, string, string];
    const known = await webcrypto.subtle.importKey('raw', bytes(key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    expect(await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, known, bytes(signature), Buffer.from(`${head}.${claims}`))).toBe(true);
    const { aud, exp, sub } = JSON.parse(bytes(claims).toString());
    expect([aud, exp - Date.now() / 1000, new URL(sub).protocol]).toEqual(['https://push.example', 12 * 3600, 'https:']);
    // Apple wants the same one for a while.
    expect(second!.headers.Authorization).toBe(first!.headers.Authorization);
    write('Late @2026-12-25 20:30');
    await look('2026-12-25T20:30');
    expect(sent[0]!.headers.Authorization).not.toBe(first!.headers.Authorization);
  });

  it('come some minutes earlier as well, where that is wanted', async () => {
    const session = signIn();
    subscribe(session, { ahead: 15 });
    write('Medicine @2026-12-25 09:00');
    write('Twice @2026-12-25 09:00 @2026-12-25 09:15');
    expect((await look('2026-12-25T08:45')).sort()).toEqual(['08:45 Medicine', '08:45 Twice']);
    expect(laptop.read(sent[0]!.body).of).toBe('2026-12-25 09:00');
    expect(sent[0]!.headers.TTL).toBe('900');
    expect((await look('2026-12-25T09:00')).sort()).toEqual(['09:00 Medicine', '09:00 Twice']);
    expect(sent.map((s) => laptop.read(s.body).of)).toEqual([undefined, undefined]);
    expect(await look('2026-12-25T09:15')).toEqual(['09:15 Twice']);
    // Too late for the early one.
    write('Bus @2026-12-25 11:00');
    expect(await look('2026-12-25T11:05')).toEqual(['11:00 Bus']);
    subscribe(session, { ahead: 0 });
    write('Tea @2026-12-25 13:00');
    expect(await look('2026-12-25T12:45')).toEqual([]);
  });

  it('may be an hour late, but come only once when the server starts again', async () => {
    subscribe(signIn());
    write('First @2026-12-25 09:00');
    write('Second @2026-12-25 09:30');
    push.stop();
    at('2026-12-25T10:15');
    start();
    expect(await look()).toEqual(['09:30 Second']);
    push.stop();
    start();
    expect(await look()).toEqual([]);
    // What is typed for a time that is over is no reminder, also not after a start.
    await look('2026-12-25T10:20');
    write('Past @2026-12-25 10:18');
    push.stop();
    start();
    expect(await look('2026-12-25T10:21')).toEqual([]);
  });

  it('wait while the service can’t be reached, and say so', async () => {
    const session = signIn();
    subscribe(session);
    write('Medicine @2026-12-25 09:00');
    status = 0;
    expect(await look('2026-12-25T09:00')).toEqual([]);
    expect(push.status(session).problem).toBe('The server can’t reach push.example');
    status = 503;
    await look('2026-12-25T09:01');
    expect(push.status(session).problem).toBe('push.example answered with error 503');
    status = 201;
    expect(await look('2026-12-25T09:02')).toEqual(['09:00 Medicine']);
    expect(push.status(session).problem).toBeUndefined();
    // It would be refused again.
    status = 400;
    write('Bus @2026-12-25 09:05');
    expect(await look('2026-12-25T09:05')).toHaveLength(1);
    expect(await look('2026-12-25T09:06')).toEqual([]);
    expect(push.status(session).problem).toBe('push.example answered with error 400');
  });

  it('go by the clock where the browser is, whatever that does', async () => {
    const chicago = signIn();
    subscribe(chicago, { zone: 'America/Chicago' });
    write('Breakfast @2026-12-25 08:00');
    expect(await look('2026-12-25T13:59')).toEqual([]);
    expect(await look('2026-12-25T14:00')).toEqual(['08:00 Breakfast']);
    // On a journey: what is still ahead there rings by the clock there.
    write('Lunch @2026-12-25 12:00');
    expect(await look('2026-12-25T18:00')).toEqual(['12:00 Lunch']);
    subscribe(chicago, { zone: 'America/Los_Angeles' });
    expect(await look('2026-12-25T18:01')).toEqual([]);
    expect(await look('2026-12-25T20:00')).toEqual(['12:00 Lunch']);
    // 2:30 is skipped in spring, and 1:30 comes twice in fall.
    at('2027-03-14T05:00');
    subscribe(chicago, { zone: 'America/Chicago' });
    write('Skipped @2027-03-14 02:30');
    expect(await look('2027-03-14T07:59')).toEqual([]);
    expect(await look('2027-03-14T08:00')).toEqual(['02:30 Skipped']);
    at('2027-11-07T05:00');
    subscribe(chicago);
    subscribe(chicago, { zone: 'America/Chicago' });
    write('Twice @2027-11-07 01:30');
    expect(await look('2027-11-07T06:30')).toEqual(['01:30 Twice']);
    expect(await look('2027-11-07T07:30')).toEqual([]);
  });

  it('go only to browsers that are signed in and still want them', async () => {
    const [one, two] = [signIn(), signIn()];
    const other = madeUpBrowser('https://push.example/two');
    subscribe(one);
    subscribe(two, {}, other);
    write('Medicine @2026-12-25 09:00');
    await look('2026-12-25T09:00').catch(() => {});
    expect(sent.map((s) => s.to).sort()).toEqual([laptop.endpoint, other.endpoint]);
    auth.endSession(two);
    write('Bus @2026-12-25 09:01');
    expect(await look('2026-12-25T09:01')).toEqual(['09:01 Bus']);
    expect(readFileSync(join(dir, 'push.json'), 'utf8')).not.toContain(other.endpoint);
    status = 410;
    write('Tea @2026-12-25 09:02');
    await look('2026-12-25T09:02');
    expect(push.status(one).on).toBe(false);
    expect(await look('2026-12-25T09:03')).toEqual([]);
  });

  it('are not for what is done or deleted', async () => {
    subscribe(signIn());
    write('Done @2026-12-25 09:00');
    write('Deleted @2026-12-25 09:00');
    const [done, deleted] = [find('Done').id, find('Deleted').id];
    desk.edit((o) => setDone(o, [done], true));
    desk.edit((o) => remove(o, [deleted]));
    expect(await look('2026-12-25T09:00')).toEqual([]);
  });

  it('keep the key to themselves, and take no odd browser', async () => {
    const session = signIn();
    subscribe(session);
    const file = join(dir, 'push.json');
    const { key } = JSON.parse(readFileSync(file, 'utf8'));
    expect(JSON.stringify(push.status(session))).not.toContain(key.d);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const before = statSync(file).mtimeMs;
    subscribe(session);
    expect(statSync(file).mtimeMs).toBe(before);
    const odd = async (more: object) => problem((async () => subscribe(session, more))());
    expect(await odd({ endpoint: 'http://push.example/one' })).toContain('400');
    expect(await odd({ endpoint: 'https://me:pw@push.example/one' })).toContain('400');
    for (const more of [
      { zone: 'Mars/Base' }, { zone: undefined }, { ahead: -5 }, { ahead: 1.5 }, { ahead: 600 }, { ahead: 'soon' }, { keys: null },
      { keys: { ...laptop.keys, auth: 'AAAA' } }, { keys: { ...laptop.keys, p256dh: laptop.keys.p256dh.slice(0, -4) } }, { keys: { ...laptop.keys, p256dh: Buffer.alloc(65, 4).toString('base64url') } },
    ]) expect(await odd(more), JSON.stringify(more)).toBe('400 That is not a browser that can be reminded');
  });

  it('are asked for by a signed-in device', async () => {
    const token = auth.createSession('laptop');
    const app = createApp({ db, staticDir: dir, ...OPTIONS, push: options });
    const base = await listen(app);
    const ask = async (headers: Record<string, string>, body?: object) => {
      const r = await fetch(`${base}/api/push`, { method: body ? 'POST' : 'GET', headers: { 'x-swanflowy': '1', 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
      return { status: r.status, body: (await r.json()) as any };
    };
    const own = { authorization: `Bearer ${token}` };
    expect((await ask({})).status).toBe(401);
    const { body: { key } } = await ask(own);
    expect(bytes(key)).toHaveLength(65);
    expect(await ask(own, { endpoint: laptop.endpoint, expirationTime: null, keys: laptop.keys, zone: 'America/Chicago', ahead: 10 })).toEqual({ status: 200, body: { key, on: true } });
    expect(await ask(own)).toEqual({ status: 200, body: { key, on: true } });
    await shut(app);
  });
});
