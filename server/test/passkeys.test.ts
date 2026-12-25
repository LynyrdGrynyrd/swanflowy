import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as rawRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PasskeyInvite, PasskeyList } from '@swanflowy/core';
import { Agents } from '../src/agents.ts';
import { createApp } from '../src/app.ts';
import { Auth } from '../src/auth.ts';
import { makeBackup, restoreBackup } from '../src/backups.ts';
import { Database } from '../src/db.ts';
import { Passkeys } from '../src/passkeys.ts';
import { Cbor, userAt } from '../src/webauthn.ts';
import { listen, OPTIONS, PASSWORD, shut } from './helpers.ts';

let dir: string;
let db: Database;
let base: string;
let owner: string;
let said: ReturnType<typeof vi.spyOn>;
let stop: () => Promise<void>;
const ADDRESS = 'https://notes.example.com:8446';

async function start() {
  db = new Database(join(dir, 'data'));
  const app = createApp({ db, staticDir: dir, ...OPTIONS, trustProxy: true });
  base = await listen(app);
  stop = () => shut(app).then(() => db.close());
}
beforeEach(async () => {
  said = vi.spyOn(console, 'error').mockImplementation(() => {});
  dir = mkdtempSync(join(tmpdir(), 'swanflowy-'));
  await start();
  const auth = new Auth(db);
  await auth.setPassword(PASSWORD);
  owner = auth.createSession('laptop');
});
afterEach(async () => {
  vi.useRealTimers();
  await stop();
  said.mockRestore();
  rmSync(dir, { recursive: true, force: true });
});

// ---- what a browser and its passkeys do -----------------------------------------------------

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest();
const text = (b: Buffer) => b.toString('base64url');
function cbor(value: unknown): Buffer {
  const head = (kind: number, n: number) => {
    if (n < 24) return Buffer.from([(kind << 5) | n]);
    if (n < 256) return Buffer.from([(kind << 5) | 24, n]);
    return Buffer.from([(kind << 5) | 25, n >> 8, n & 255]);
  };
  if (typeof value === 'number') return value < 0 ? head(1, -1 - value) : head(0, value);
  if (typeof value === 'string') return Buffer.concat([head(3, value.length), Buffer.from(value)]);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  if (Array.isArray(value)) return Buffer.concat([head(4, value.length), ...value.map(cbor)]);
  const entries = [...(value as Map<unknown, unknown>)];
  return Buffer.concat([head(5, entries.length), ...entries.flat().map(cbor)]);
}

/** What can be wrong about an answer. */
interface Odd { type?: string; origin?: string; host?: string; flags?: number; count?: number; userHandle?: string | null; page?: object; key?: Map<number, unknown>; behind?: Buffer; id?: Buffer }

class Device {
  id = randomBytes(32);
  count = 0;
  readonly secret: KeyObject;
  readonly key: Map<number, unknown>;

  constructor(kind: 'ES256' | 'EdDSA' | 'RS256' = 'ES256') {
    const pair = kind === 'ES256' ? generateKeyPairSync('ec', { namedCurve: 'P-256' })
      : kind === 'EdDSA' ? generateKeyPairSync('ed25519') : generateKeyPairSync('rsa', { modulusLength: 2048 });
    this.secret = pair.privateKey;
    const jwk = pair.publicKey.export({ format: 'jwk' }) as Record<string, string>;
    const part = (name: string) => Buffer.from(jwk[name]!, 'base64url');
    this.key = new Map<number, unknown>(kind === 'ES256' ? [[1, 2], [3, -7], [-1, 1], [-2, part('x')], [-3, part('y')]]
      : kind === 'EdDSA' ? [[1, 1], [3, -8], [-1, 6], [-2, part('x')]] : [[1, 3], [3, -257], [-1, part('n')], [-2, part('e')]]);
  }

  private page(type: string, challenge: string, odd: Odd) {
    return Buffer.from(JSON.stringify({ type: odd.type ?? type, challenge, origin: odd.origin ?? ADDRESS, crossOrigin: false, ...odd.page }));
  }
  private data(flags: number, odd: Odd) {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(odd.count ?? this.count);
    return Buffer.concat([sha256(odd.host ?? 'notes.example.com'), Buffer.from([odd.flags ?? flags]), count]);
  }

  make(challenge: string, odd: Odd = {}) {
    const id = odd.id ?? this.id;
    const length = Buffer.from([id.length >> 8, id.length & 255]);
    const data = Buffer.concat([this.data(0x45, odd), Buffer.alloc(16), length, id, cbor(odd.key ?? this.key), odd.behind ?? Buffer.alloc(0)]);
    return {
      clientDataJSON: text(this.page('webauthn.create', challenge, odd)),
      attestationObject: text(cbor(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', data]]))),
    };
  }

  answer(challenge: string, odd: Odd = {}) {
    const page = this.page('webauthn.get', challenge, odd);
    const data = this.data(0x05, odd);
    return {
      id: text(this.id), clientDataJSON: text(page), authenticatorData: text(data),
      signature: text(sign(this.secret.asymmetricKeyType === 'ed25519' ? null : 'sha256', Buffer.concat([data, sha256(page)]), this.secret)),
      userHandle: odd.userHandle === undefined ? userAt(ADDRESS) : odd.userHandle,
    };
  }
}

let visitors = 0;
interface Sent { token?: string; address?: string; from?: string; headers?: Record<string, string>; method?: string }
/** At an address of our choice, as if through a proxy. Each time from somewhere else, so that failures don't add up. */
async function call(path: string, json?: unknown, { token, address = ADDRESS, from, headers, method }: Sent = {}) {
  const { protocol, host } = new URL(address);
  const r = await request(path, {
    method: method ?? (json === undefined ? 'GET' : 'POST'),
    headers: {
      host, 'x-forwarded-proto': protocol.slice(0, -1), 'x-forwarded-for': from ?? `10.${++visitors >> 8}.${visitors & 255}.1`, 'x-swanflowy': '1',
      ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers,
    },
    body: json === undefined ? undefined : typeof json === 'string' ? json : JSON.stringify(json),
  });
  return { ...r, json: () => JSON.parse(r.text) as any };
}
/** fetch does not let anybody choose the Host. */
const request = (path: string, { method, headers, body }: { method: string; headers: Record<string, string>; body?: string }) =>
  new Promise<{ status: number; text: string; headers: Record<string, unknown> }>((resolve, reject) => {
    rawRequest(base + path, { method, headers }, (res) => {
      let all = '';
      res.on('data', (d) => { all += d; }).on('end', () => resolve({ status: res.statusCode!, text: all, headers: res.headers }));
    }).on('error', reject).end(body);
  });

/** For another passkey, with one that is there or the password. */
const invite = async (address = ADDRESS, by?: Device) =>
  (await call('/api/passkeys/new', by ? { passkey: by.answer(await confirm()) } : { password: PASSWORD }, { token: owner, address })).json() as PasskeyInvite;
async function added(device = new Device(), odd: Odd = {}, address = ADDRESS, by?: Device) {
  const r = await call('/api/passkeys', { name: 'Laptop', passkey: device.make((await invite(address, by)).challenge, odd) }, { token: owner, address });
  return { device, status: r.status, body: r.json() as PasskeyList & { error?: string } };
}
const challenge = async () => (await call('/api/login/challenge')).json().challenge as string;
const confirm = async (token = owner) => (await call('/api/passkeys/challenge', undefined, { token })).json().challenge as string;
const login = async (passkey: unknown, sent: Sent = {}) => (await call('/api/login', { passkey, device: 'x', token: true }, sent));
const allowOnlyPasskeys = async (device: Device) => {
  expect((await login(device.answer(await challenge()))).status).toBe(200);
  expect((await call('/api/passkeys/only', { only: true, passkey: device.answer(await confirm()) }, { token: owner })).json().only).toBe(true);
};

// ---- the tests --------------------------------------------------------------------------------

describe('signing in with a passkey', () => {
  it('works with each kind of key, at its own address', async () => {
    for (const kind of ['ES256', 'EdDSA', 'RS256'] as const) {
      const { device, status, body } = await added(new Device(kind));
      expect([kind, status, body.passkeys.at(-1)]).toMatchObject([kind, 201, { name: 'Laptop', address: ADDRESS, seen: null }]);
      const r = await login(device.answer(await challenge()));
      expect(r.status).toBe(200);
      expect((await call('/api/sessions', undefined, { token: r.json().token })).status).toBe(200);
    }
    const list = (await call('/api/passkeys', undefined, { token: owner })).json() as PasskeyList;
    expect(list.only).toBe(false);
    expect(list.passkeys.every((p) => p.seen !== null)).toBe(true);
    // Nothing of the keys goes out, and nobody else sees the list.
    expect(Object.keys(list.passkeys[0]!).sort()).toEqual(['address', 'created', 'id', 'name', 'seen']);
    for (const path of ['/api/passkeys', '/api/passkeys/challenge']) expect((await call(path)).status).toBe(401);
  });

  it('gives a browser the same cookie as the password', async () => {
    const { device } = await added();
    const r = await call('/api/login', { passkey: device.answer(await challenge()) });
    expect(String(r.headers['set-cookie'])).toMatch(/HttpOnly; SameSite=Strict; Max-Age=\d+; Secure/);
    expect(r.json()).toEqual({});
  });

  it('is offered only at an address that has one', async () => {
    const at = async (address: string) => (await call('/api/status', undefined, { address })).json();
    expect(await at(ADDRESS)).toMatchObject({ passkey: false, onlyPasskeys: false });
    await added();
    expect(await at(ADDRESS)).toMatchObject({ passkey: true });
    for (const other of ['https://notes.example.com', 'http://notes.example.com:8446', 'https://example.com:8446']) expect(await at(other)).toMatchObject({ passkey: false });
  });

  it('refuses whatever is not exactly right, and always says the same', async () => {
    const { device } = await added();
    const other = new Device();
    const old = await challenge();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 5 * 60_000 + 1000 });
    const good = await challenge();
    const used = await challenge();
    expect((await login(device.answer(used))).status).toBe(200);
    const signed = device.answer(good);
    const swapped = { ...signed, clientDataJSON: device.answer(await challenge()).clientDataJSON };
    const refused: Record<string, unknown> = {
      'another website': device.answer(await challenge(), { origin: 'https://evil.example' }),
      'another port': device.answer(await challenge(), { origin: 'https://notes.example.com' }),
      'without https': device.answer(await challenge(), { origin: 'http://notes.example.com:8446' }),
      'a name that only begins like ours': device.answer(await challenge(), { origin: `${ADDRESS}.evil.example` }),
      'another hostname': device.answer(await challenge(), { host: 'example.com' }),
      'a hostname with the port': device.answer(await challenge(), { host: 'notes.example.com:8446' }),
      'a used challenge': device.answer(used),
      'an old challenge': device.answer(old),
      'a challenge of its own': device.answer(text(randomBytes(64))),
      'no challenge': device.answer(''),
      'a challenge for confirming': device.answer(await confirm()),
      'a challenge for adding': device.answer((await invite()).challenge),
      'another signature': { ...signed, signature: other.answer(good).signature },
      'no signature': { ...signed, signature: '' },
      'the signature of another page': swapped,
      'data that was not signed': { ...signed, authenticatorData: device.answer(good, { count: 9 }).authenticatorData },
      'a passkey that is not here': other.answer(await challenge()),
      'nobody who was verified': device.answer(await challenge(), { flags: 0x01 }),
      'nobody present': device.answer(await challenge(), { flags: 0x04 }),
      'a copy that can’t be copied': device.answer(await challenge(), { flags: 0x15 }),
      'the making of one': device.answer(await challenge(), { type: 'webauthn.create' }),
      'inside another website': device.answer(await challenge(), { page: { crossOrigin: true } }),
      'on top of another website': device.answer(await challenge(), { page: { topOrigin: ADDRESS } }),
      'another user': device.answer(await challenge(), { userHandle: userAt('https://notes.example.com') }),
      'no user': device.answer(await challenge(), { userHandle: null }),
      nothing: null,
    };
    const answers = new Set<string>();
    for (const [what, answer] of Object.entries(refused)) {
      const r = await login(answer);
      expect([what, r.status]).toEqual([what, 401]);
      expect(r.headers['set-cookie']).toBeUndefined();
      answers.add(r.text);
    }
    expect(answers.size).toBe(1);
    // What was only looked at above still works, once.
    expect((await login(device.answer(await challenge()))).status).toBe(200);
  });

  it('uses up a challenge with the first try, also when several come at once', async () => {
    const { device } = await added();
    const one = await challenge();
    expect((await login({ ...device.answer(one), signature: device.answer(await challenge()).signature })).status).toBe(401);
    expect((await login(device.answer(one))).status).toBe(401);
    const answer = device.answer(await challenge());
    const all = await Promise.all(Array.from({ length: 5 }, () => login(answer)));
    expect(all.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it('takes no challenge from before the server started again', async () => {
    const { device } = await added();
    const before = await challenge();
    await stop();
    await start();
    expect((await login(device.answer(before))).status).toBe(401);
    expect((await login(device.answer(await challenge()))).status).toBe(200);
  });

  it('notices a copy of a passkey that counts, and does not mind one that never does', async () => {
    const { device } = await added();
    for (const [count, status] of [[0, 200], [0, 200], [7, 200], [8, 200], [8, 401], [3, 401], [0, 401], [9, 200]] as const) {
      expect([count, (await login(device.answer(await challenge(), { count }))).status]).toEqual([count, status]);
    }
    expect(said.mock.calls.flat().join()).toContain('somebody may have a copy');
  });

  it('ends for a passkey that was removed', async () => {
    const { device } = await added();
    const ready = await challenge();
    expect((await call(`/api/passkeys/${text(device.id)}`, undefined, { method: 'DELETE' })).status).toBe(401);
    expect((await call(`/api/passkeys/${text(device.id)}`, undefined, { method: 'DELETE', token: owner })).json()).toEqual({ passkeys: [], only: false });
    expect((await login(device.answer(ready))).status).toBe(401);
  });

  it('slows down failures as for the password, and together with them', async () => {
    const { device } = await added();
    const from = '192.0.2.5';
    const codes: number[] = [];
    for (let i = 0; i < 3; i++) codes.push((await login(new Device().answer(await challenge()), { from })).status);
    for (let i = 0; i < 3; i++) codes.push((await call('/api/login', { password: 'nope' }, { from })).status);
    expect(codes).toEqual([401, 401, 401, 401, 401, 429]);
    expect((await login(device.answer(await challenge()), { from })).status).toBe(429);
    expect((await login(device.answer(await challenge()))).status).toBe(200);
  });
});

describe('adding a passkey', () => {
  it('asks who it is again, even somebody who is signed in', async () => {
    expect((await call('/api/passkeys/new', { password: PASSWORD })).status).toBe(401);
    for (const wrong of [{}, { password: 'nope' }, { passkey: null }, { passkey: new Device().answer(await confirm()) }]) {
      expect((await call('/api/passkeys/new', wrong, { token: owner })).status).toBe(403);
    }
    // One that is there can take the place of the password, but not with what was signed for something else.
    const { device } = await added();
    expect((await call('/api/passkeys/new', { passkey: device.answer(await challenge()) }, { token: owner })).status).toBe(403);
    const next = await call('/api/passkeys/new', { passkey: device.answer(await confirm()) }, { token: owner });
    expect(next.json()).toMatchObject({ algorithms: [-7, -8, -257], exclude: [text(device.id)] });
    // The challenge is good for the one who asked, and for adding.
    const phone = new Auth(db).createSession('phone');
    const second = new Device();
    expect((await call('/api/passkeys', { passkey: second.make(next.json().challenge) }, { token: phone })).status).toBe(400);
    expect((await call('/api/passkeys', { passkey: second.make(await confirm(phone)) }, { token: phone })).status).toBe(400);
    expect((await call('/api/passkeys', { passkey: second.make(await challenge()) }, { token: phone })).status).toBe(400);
    expect((await call('/api/passkeys', { passkey: second.make(next.json().challenge) }, { token: owner })).status).toBe(201);
    expect((await call('/api/passkeys', { passkey: new Device().make(next.json().challenge) }, { token: owner })).status).toBe(400);
  });

  it('refuses what is not exactly right, and says why to the owner', async () => {
    const { device } = await added();
    const offCurve = new Map(new Device().key).set(-3, Buffer.alloc(32, 1));
    const rsa = new Device('RS256').key;
    const without = (n: number) => { const key = new Map(new Device().key); key.delete(n); return key; };
    const refused: [string, Odd][] = [
      ['another website', { origin: 'https://evil.example' }], ['another port', { origin: 'https://notes.example.com' }], ['another hostname', { host: 'example.com' }],
      ['a sign-in', { type: 'webauthn.get' }], ['nobody who was verified', { flags: 0x41 }], ['nobody present', { flags: 0x44 }], ['no key in it', { flags: 0x05 }],
      ['a copy that can’t be copied', { flags: 0x55 }], ['inside another website', { page: { crossOrigin: true } }], ['on top of another website', { page: { topOrigin: ADDRESS } }],
      ['a point that is not on the curve', { key: offCurve }], ['another curve', { key: new Map(new Device().key).set(-1, 2) }], ['no y', { key: without(-3) }],
      ['a compressed point', { key: new Map(new Device().key).set(-3, 1) }], ['another kind', { key: new Map(new Device().key).set(3, -36) }],
      ['a key that says it is another kind', { key: new Map(new Device('EdDSA').key).set(3, -7) }], ['a small RSA key', { key: new Map(rsa).set(-1, Buffer.alloc(128, 255)) }],
      ['an RSA key that signs nothing', { key: new Map(rsa).set(-2, Buffer.from([1])) }],
      ['something behind it', { behind: Buffer.from([0]) }], ['less than it says', { flags: 0xc5 }], ['no id', { id: Buffer.alloc(0) }], ['a long id', { id: Buffer.alloc(1024, 1) }],
    ];
    for (const [what, odd] of refused) {
      const { status, body } = await added(new Device(), odd, ADDRESS, device);
      expect([what, status]).toEqual([what, 400]);
      expect(body.error).toMatch(/^This passkey can’t be used: /);
    }
    expect((await added(new Device(), { origin: 'https://wrong.example' })).body.error).toContain(`it is for "https://wrong.example", and this is ${ADDRESS}`);
    expect((await call('/api/passkeys', undefined, { token: owner })).json().passkeys).toHaveLength(1);
    // More data about it is fine, when it says so.
    expect((await added(new Device(), { flags: 0xc5, behind: cbor(new Map([['credProtect', 2]])) })).status).toBe(201);
    expect((await added(device)).status).toBe(409);
  });

  it('keeps each at its own address, so that one of another port does not take its place', async () => {
    const elsewhere = 'https://notes.example.com';
    const { device } = await added();
    const second = new Device();
    expect((await added(second, { origin: elsewhere }, elsewhere)).body.passkeys.map((p) => p.address)).toEqual([ADDRESS, elsewhere]);
    const [here, there] = [await invite(), await invite(elsewhere)];
    expect(here.user).not.toBe(there.user);
    expect([here.exclude, there.exclude]).toEqual([[text(device.id)], [text(second.id)]]);
    expect((await login(second.answer(await challenge()))).status).toBe(401);
    const answer = second.answer(await challenge(), { origin: elsewhere, userHandle: userAt(elsewhere) });
    // What counts is what the browser signed. The headers of the request don't.
    expect((await login(answer, { address: 'https://made.up' })).status).toBe(200);
  });
});

describe('only allowing passkeys', () => {
  it('needs one that has worked, and a passkey to turn it on and off', async () => {
    const only = async (only: unknown, passkey?: unknown, more = {}) => (await call('/api/passkeys/only', { only, passkey, ...more }, { token: owner })).status;
    expect(await only(true, null)).toBe(409);
    const { device } = await added();
    expect(await only(true, device.answer(await confirm()))).toBe(409);
    await login(device.answer(await challenge()));
    expect(await only('yes', device.answer(await confirm()))).toBe(400);
    expect(await only(true, undefined, { password: PASSWORD })).toBe(403);
    expect(await only(true, device.answer(await challenge()))).toBe(403);
    expect(await only(true, device.answer(await confirm()))).toBe(200);
    expect((await call('/api/status')).json()).toMatchObject({ passkey: true, onlyPasskeys: true });
    // The last one that has worked can't go, or nobody would get in.
    const spare = (await added(new Device())).device;
    expect(spare).toBeDefined();
    expect((await call(`/api/passkeys/${text(device.id)}`, undefined, { method: 'DELETE', token: owner })).status).toBe(409);
    expect(await only(false, undefined, { password: PASSWORD })).toBe(403);
    expect(await only(false, device.answer(await confirm()))).toBe(200);
    expect((await call('/api/login', { password: PASSWORD })).status).toBe(200);
    expect((await call(`/api/passkeys/${text(device.id)}`, undefined, { method: 'DELETE', token: owner })).status).toBe(200);
  });

  it('refuses the password everywhere, right or wrong, and keeps those who are in', async () => {
    const { device } = await added();
    await allowOnlyPasskeys(device);
    const page = `/oauth/authorize?${await program()}`;
    const form = (path: string, fields: Record<string, string>) => call(path, new URLSearchParams(fields).toString(), { headers: { 'sec-fetch-site': 'same-origin' } });
    for (const password of [PASSWORD, 'nope']) {
      const answers = [
        await call('/api/login', { password }),
        await call('/api/password', { current: password, password: 'another long password' }, { token: owner }),
        await call('/api/passkeys/new', { password }, { token: owner }),
        await form('/oauth/authorize', { ...Object.fromEntries(new URL(page, base).searchParams), access: 'write', answer: 'yes', password }),
        await form('/api/app/sign-in', { ...APP, password }),
      ];
      for (const r of answers) {
        expect(r.status).toBe(403);
        expect(r.text).toContain('Only passkeys are allowed');
      }
    }
    for (const path of [page, `/api/app/sign-in?${new URLSearchParams(APP)}`]) {
      const { text } = await call(path);
      expect(text).not.toContain('type="password"');
      expect(text).toContain('Use a passkey');
      expect((await call(path, undefined, { address: 'https://agents.example.com' })).text).toContain('none of them belongs to this address');
    }
    expect((await call('/api/sessions', undefined, { token: owner })).status).toBe(200);
    // A passkey takes the place of the password for changing it.
    const change = async (passkey: unknown) => (await call('/api/password', { passkey, password: 'another long password' }, { token: owner })).status;
    expect(await change(device.answer(await challenge()))).toBe(403);
    expect(await change(device.answer(await confirm()))).toBe(200);
    expect(await new Auth(db).checkPassword('another long password')).toBe(true);
    expect((await login(device.answer(await challenge()))).status).toBe(200);
  });

  it('ends with reset-password, as do all passkeys', async () => {
    const { device } = await added();
    await allowOnlyPasskeys(device);
    const ready = await challenge();
    const adding = (await call('/api/passkeys/new', { passkey: device.answer(await confirm()) }, { token: owner })).json().challenge as string;
    const { status, stdout } = spawnSync(process.execPath, ['server/src/main.ts', 'reset-password'], { env: { ...process.env, DATA_DIR: join(dir, 'data') }, encoding: 'utf8' });
    expect([status, stdout]).toEqual([0, expect.stringContaining('Password and passkeys removed')]);
    expect((await login(device.answer(ready))).status).toBe(409);
    const code = stdout.match(/\w{4}-\w{4}-\w{4}/)![0];
    expect((await call('/api/setup', { code, password: 'another long password' })).status).toBe(200);
    expect((await login(device.answer(await challenge()))).status).toBe(401);
    expect((await call('/api/passkeys', { passkey: new Device().make(adding) }, { token: owner })).status).toBe(401);
    expect((await call('/api/status')).json()).toMatchObject({ passkey: false, onlyPasskeys: false });
    expect((await call('/api/login', { password: 'another long password' })).status).toBe(200);
  }, 30_000);

  it('ends with a new setup code from an older server too, which knows of no passkeys', async () => {
    const { device } = await added();
    await allowOnlyPasskeys(device);
    db.setMeta('password', null);
    const code = new Auth(db).setupCode();
    expect((await call('/api/setup', { code, password: 'another long password' })).status).toBe(200);
    expect(new Passkeys(db).list()).toEqual({ passkeys: [], only: false });
  });
});

/** What a program on the web asks our page for. */
async function program(redirect = 'https://claude.ai/callback', address = ADDRESS) {
  const { client_id } = (await call('/oauth/register', { client_name: 'Claude', redirect_uris: [redirect] }, { address })).json();
  return new URLSearchParams({ response_type: 'code', client_id, redirect_uri: redirect, state: 's', code_challenge: APP.code_challenge, code_challenge_method: 'S256' });
}
const VERIFIER = 'v'.repeat(43);
const APP = { code_challenge: text(sha256(VERIFIER)), state: 's'.repeat(43) };
const challengeIn = (html: string) => html.match(/data-challenge="([\w-]+)"/)?.[1] ?? '';
const send = (path: string, fields: Record<string, string>, headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) =>
  call(path, new URLSearchParams(fields).toString(), { headers });

describe('the page for agents', () => {
  it('takes a passkey that said yes to this program', async () => {
    const asked = await program();
    const page = async (of = asked) => (await call(`/oauth/authorize?${of}`));
    expect((await page()).text).not.toContain('data-challenge="');
    const { device } = await added();
    const shown = await page();
    // The one script there is known by its hash.
    const script = shown.text.match(/<script>(.*)<\/script>/s)![1]!;
    expect(shown.headers['content-security-policy']).toContain(`script-src 'sha256-${sha256(script).toString('base64')}';`);
    const answer = async (passkey: unknown, of = asked) =>
      send('/oauth/authorize', { ...Object.fromEntries(of), access: 'read', passkey: typeof passkey === 'string' ? passkey : JSON.stringify(passkey) });
    const other = await program('https://evil.example/callback');
    for (const wrong of ['nonsense', '{}', device.answer(await challenge()), device.answer(await confirm()), device.answer(challengeIn((await page(other)).text))]) {
      const r = await answer(wrong);
      expect([r.status, r.headers.location]).toEqual([401, undefined]);
      expect(r.text).toContain('That passkey did not work');
    }
    const fine = device.answer(challengeIn(shown.text));
    const done = await answer(fine);
    expect(done.status).toBe(303);
    const code = new URL(String(done.headers.location)).searchParams.get('code')!;
    expect((await answer(fine)).status).toBe(401);
    // Such a code is for agents: the app's way in does not know it, and trying that does not even use it up.
    expect((await call('/api/login', { code, verifier: VERIFIER, token: true })).status).toBe(401);
    const given = await send('/oauth/token', { grant_type: 'authorization_code', code, client_id: asked.get('client_id')!, code_verifier: VERIFIER });
    expect(given.status).toBe(200);
    expect(new Agents(db).list()).toMatchObject([{ name: 'Claude', access: 'read' }]);
    expect((await call('/api/sessions', undefined, { token: given.json().access_token })).status).toBe(401);
  });
});

describe('signing in the app through the browser', () => {
  const codeIn = (html: string) => html.match(/intent:\/\/signed-in\?code=([\w-]{43})&#38;state=s{43}#Intent;scheme=app\.swanflowy;package=app\.swanflowy;end/)?.[1] ?? '';
  const redeem = (code: string, verifier: unknown = VERIFIER) => call('/api/login', { code, verifier, device: 'Android app', token: true });

  it('gives the app a session for a code that works once, with its own secret', async () => {
    const { device } = await added();
    const shown = await call(`/api/app/sign-in?${new URLSearchParams(APP)}`);
    expect(shown.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    const done = await send('/api/app/sign-in', { ...APP, passkey: JSON.stringify(device.answer(challengeIn(shown.text))) });
    expect(done.headers['set-cookie']).toBeUndefined();
    const code = codeIn(done.text);
    const r = await redeem(code);
    expect(r.status).toBe(200);
    expect((await call('/api/sessions', undefined, { token: r.json().token })).json()).toHaveLength(2);
    expect((await redeem(code)).status).toBe(401);

    const again = async () => {
      const asked = (await call(`/api/app/sign-in?${new URLSearchParams(APP)}`)).text;
      return codeIn((await send('/api/app/sign-in', { ...APP, passkey: JSON.stringify(device.answer(challengeIn(asked))) })).text);
    };
    // Somebody who caught the code does not have the secret, and the wrong try uses it up.
    const caught = await again();
    expect((await redeem(caught, 'w'.repeat(43))).status).toBe(401);
    expect((await redeem(caught)).status).toBe(401);
    for (const nothing of [null, {}, '']) expect((await redeem(await again(), nothing)).status).toBe(401);
    expect((await call('/api/login', { code: await again(), token: true })).status).toBe(401);
    // It is of no use as the code of an agent.
    const { client_id } = Object.fromEntries(await program());
    const asAgent = await send('/oauth/token', { grant_type: 'authorization_code', code: await again(), client_id: client_id!, code_verifier: VERIFIER });
    expect([asAgent.status, asAgent.json().error]).toEqual([400, 'invalid_grant']);
    expect(new Agents(db).list()).toEqual([]);

    const late = await again();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 121_000 });
    expect((await redeem(late)).status).toBe(401);
    const stale = await again();
    await new Auth(db).setPassword('another long password');
    expect((await redeem(stale)).status).toBe(401);
  });

  it('asks the owner each time, and only on its own page', async () => {
    const { device } = await added();
    const page = `/api/app/sign-in?${new URLSearchParams(APP)}`;
    // Being signed in there is not enough: any app can open this page.
    const cookie = `swanflowy=${owner}`;
    expect((await call(page, undefined, { headers: { cookie } })).text).toContain('Sign in the app?');
    expect(codeIn((await send('/api/app/sign-in', APP, { cookie, 'sec-fetch-site': 'same-origin' })).text)).toBe('');
    for (const other of [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { origin: 'https://evil.example' }]) {
      expect((await send('/api/app/sign-in', { ...APP, password: PASSWORD }, other as unknown as Record<string, string>)).status).toBe(403);
    }
    expect((await send('/api/app/sign-in', { ...APP, password: PASSWORD }, { origin: ADDRESS })).status).toBe(200);
    // What was signed for one app that asked is no yes to another one.
    const passkey = JSON.stringify(device.answer(challengeIn((await call(page)).text)));
    expect((await send('/api/app/sign-in', { ...APP, state: 't'.repeat(43), passkey })).status).toBe(401);
    for (const odd of [{ state: 'x' }, { state: `${'s'.repeat(43)}"` }, { code_challenge: '' }, { state: '#Intent;package=evil;'.padEnd(43, 'x') }]) {
      expect((await call(`/api/app/sign-in?${new URLSearchParams({ ...APP, ...odd })}`)).status).toBe(400);
      expect((await send('/api/app/sign-in', { ...APP, ...odd, password: PASSWORD })).status).toBe(400);
    }
    expect((await call('/api/app/sign-in', undefined, { method: 'DELETE' })).status).toBe(405);
  });
});

describe('what is stored', () => {
  it('is one more table, which an older server does not mind', async () => {
    await stop();
    const file = join(dir, 'data', 'swanflowy.db');
    let sql = new DatabaseSync(file);
    const all = () => sql.prepare(`SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name`).all();
    const [now, meta] = [all(), sql.prepare('SELECT * FROM meta ORDER BY key').all()];
    // As the last version left it.
    sql.exec('DROP TABLE passkeys');
    const before = all();
    sql.close();
    await start();
    await stop();
    sql = new DatabaseSync(file);
    expect(all()).toEqual(now);
    expect(now.filter((t) => t.name !== 'passkeys')).toEqual(before);
    expect(sql.prepare('SELECT * FROM meta ORDER BY key').all()).toEqual(meta);
    sql.close();
    await start();
  });

  it('does not come back with a backup when it was removed since', async () => {
    const { device: lost } = await added();
    const file = makeBackup(db, '2026-01-02')!;
    await call(`/api/passkeys/${text(lost.id)}`, undefined, { method: 'DELETE', token: owner });
    const { device: newer } = await added();
    await allowOnlyPasskeys(newer);
    await stop();
    restoreBackup(join(dir, 'data'), file);
    await start();
    expect((await login(lost.answer(await challenge()))).status).toBe(401);
    expect((await login(newer.answer(await challenge()))).status).toBe(200);
    expect((await call('/api/login', { password: PASSWORD })).status).toBe(403);
    // Also from before there were passkeys.
    await stop();
    const older = join(dir, 'older.db');
    copyFileSync(file, older);
    const sql = new DatabaseSync(older);
    sql.exec('DROP TABLE passkeys');
    sql.close();
    restoreBackup(join(dir, 'data'), older);
    await start();
    expect((await login(newer.answer(await challenge()))).status).toBe(200);
    // After a broken disk, there is only what the backup has.
    await stop();
    writeFileSync(join(dir, 'data', 'swanflowy.db'), 'not a database any more, '.repeat(500));
    restoreBackup(join(dir, 'data'), file, true);
    await start();
    expect(new Passkeys(db).list()).toMatchObject({ passkeys: [{ id: text(lost.id) }], only: false });
  }, 30_000);
});

describe('whatever is sent', () => {
  const anything = fc.oneof(fc.anything({ withBigInt: false, maxDepth: 2 }), fc.string(), fc.base64String(), fc.uint8Array({ maxLength: 200 }).map((b) => text(Buffer.from(b))));

  it('never signs in, adds something, or breaks the server', async () => {
    const { device } = await added();
    const fields = ['id', 'clientDataJSON', 'authenticatorData', 'signature', 'userHandle'] as const;
    await fc.assert(fc.asyncProperty(fc.constantFrom(...fields), anything, fc.boolean(), async (field, value, whole) => {
      const good = device.answer(await challenge());
      if (!whole && value === good[field]) return;
      const r = await login(whole ? value : { ...good, [field]: value });
      expect(r.status).toBe(401);
    }), { numRuns: 300 });
    await fc.assert(fc.asyncProperty(fc.constantFrom('clientDataJSON', 'attestationObject'), anything, fc.boolean(), async (field, value, whole) => {
      const good = new Device().make((await invite(ADDRESS, device)).challenge);
      expect((await call('/api/passkeys', { name: value, passkey: whole ? value : { ...good, [field]: value } }, { token: owner })).status).toBe(400);
    }), { numRuns: 100 });
    // This cannot be turned into a text.
    const odd = { toString: 1 };
    expect((await call('/api/login', { password: odd })).status).toBe(401);
    expect((await call('/api/passkeys', { name: odd, passkey: odd }, { token: owner })).status).toBe(400);
    // Bodies, codes and forms.
    for (const body of ['', '[]', 'null', '{', '{"passkey":[]}', '{"code":{}}', '{"code":null}', '{"code":["a"],"verifier":["a"]}', '{"passkey":{"id":{}}}']) {
      expect([400, 401]).toContain((await call('/api/login', body)).status);
    }
    for (const passkey of ['null', '[]', '1', '"x"', '{"id":1}', '\0']) expect((await send('/api/app/sign-in', { ...APP, passkey })).status).toBe(401);
    expect(said.mock.calls.flat().filter((m: unknown) => /failed:/.test(String(m)))).toEqual([]);
  }, 120_000);

  it('is refused when one bit of it is another', async () => {
    const { device } = await added();
    await fc.assert(fc.asyncProperty(fc.constantFrom('clientDataJSON', 'authenticatorData', 'signature', 'userHandle'), fc.nat(), async (field, n) => {
      const good = device.answer(await challenge());
      const raw = Buffer.from(good[field]!, 'base64url');
      raw[Math.floor(n / 8) % raw.length]! ^= 1 << (n % 8);
      expect((await login({ ...good, [field]: text(raw) })).status).toBe(401);
    }), { numRuns: 300 });
  }, 120_000);

  it('is read as CBOR only when it is, and never for long', async () => {
    await fc.assert(fc.property(fc.uint8Array({ maxLength: 400 }), (data) => {
      const reader = new Cbor(Buffer.from(data));
      try {
        while (!reader.isAtEnd) reader.read();
      } catch (error) {
        expect((error as Error).message).toMatch(/^CBOR: /);
      }
    }), { numRuns: 20_000 });
    const read = (hex: string) => new Cbor(Buffer.from(hex, 'hex')).read();
    expect(read('a301020326206161')).toEqual(new Map<unknown, unknown>([[1, 2], [3, -7], [-1, 'a']]));
    expect(read('83f4f5f6')).toEqual([false, true, null]);
    expect(read('1b001fffffffffffff')).toBe(Number.MAX_SAFE_INTEGER);
    for (const bad of [
      '', '18', '1b0020000000000000', '41', '9bffffffffffffffff', '9affffffff', 'bb001fffffffffffff', '5f4101ff', '9f01ff', 'bf0101ff', 'c001', 'f90000', 'fb0000000000000000', 'f7', 'f820', '1c',
      'a201010102', 'a1410101', 'a18001', '81'.repeat(10) + '01',
    ]) expect(() => read(bad), bad).toThrow(/^CBOR: /);
  });
});
