import { mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import { Auth, networksOf } from '../src/auth.ts';
import { Database } from '../src/db.ts';
import { readBody } from '../src/http.ts';
import { listen, OPTIONS, PASSWORD, shut } from './helpers.ts';
import { createServer } from 'node:http';

let dir: string;
let db: Database;
let auth: Auth;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'swanflowy-'));
  db = new Database(dir);
  auth = new Auth(db);
});
afterEach(() => {
  vi.useRealTimers();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
const wrong = (address: string) => auth.attempt(address, () => false);
const right = (address: string) => auth.attempt(address, () => true);

describe('slowing down guesses', () => {
  it('knows which addresses belong together', () => {
    expect(networksOf('203.0.113.9')).toEqual(['203.0.113.9', '203.0.113.*']);
    expect(networksOf('::ffff:203.0.113.9')).toEqual(networksOf('203.0.113.9'));
    expect(networksOf('2001:DB8:1:2:3:4:5:6')).toEqual(['2001:db8:1:2::/64', '2001:db8:1::/48', '2001:db8::/32']);
    expect(networksOf('2001:0db8:0001:0002::1')[0]).toBe('2001:db8:1:2::/64');
    expect(networksOf('[2001:db8::7]:443')[0]).toBe('2001:db8:0:0::/64');
    expect(networksOf('fe80::1%eth0')[0]).toBe('fe80:0:0:0::/64');
    expect(networksOf('::1')[0]).toBe('0:0:0:0::/64');
    expect(networksOf('64:ff9b::192.0.2.1')[0]).toBe('64:ff9b:0:0::/64');
    expect(networksOf('unknown')).toEqual(['unknown']);
  });

  it('counts one customer with many addresses once', async () => {
    for (let i = 0; i < 5; i++) expect(await wrong(`2001:db8:1:2::${i}`)).toBe(false);
    expect(await right('2001:db8:1:2:ffff::1')).toEqual({ wait: 5 });
    expect(await right('2001:db8:1:3::1')).toBe(true);
  });

  it('counts whole networks too', async () => {
    let looked = 0;
    for (let i = 0; i < 200; i++) if ((await wrong(`2001:db8:1:${i.toString(16)}::1`)) === false) looked++;
    expect(looked).toBe(20);
    for (let i = 0; i < 5000; i++) if ((await wrong(`2001:db8:${i.toString(16)}::1`)) === false) looked++;
    expect(looked).toBe(100);
  });

  it('does not let strangers with the same provider keep the owner out', async () => {
    auth.sawOwner('2001:db8:1:77::5');
    for (let i = 0; i < 40; i++) await wrong(`2001:db8:1:${i.toString(16)}::1`);
    expect(await right('2001:db8:1:78::1')).toMatchObject({ wait: expect.any(Number) });
    expect(await right('2001:db8:1:77::9')).toBe(true);
    // Not even while they keep the server busy.
    let finish!: (ok: boolean) => void;
    const slow = new Promise<boolean>((r) => { finish = r; });
    const busy = [1, 2, 3, 4].map((n) => auth.attempt(`198.51.${n}.1`, () => slow));
    expect(await right('192.0.2.1')).toEqual({ wait: 2 });
    expect(await right('2001:db8:1:77::9')).toBe(true);
    finish(false);
    await Promise.all(busy);
    // The owner's own network still has a limit.
    for (let i = 0; i < 5; i++) await wrong('2001:db8:1:77::9');
    expect(await right('2001:db8:1:77::9')).toEqual({ wait: 5 });
  });

  it('checks one at a time for each visitor', async () => {
    const all = await Promise.all(Array.from({ length: 10 }, () => auth.attempt('192.0.2.7', async () => { await new Promise((r) => setTimeout(r, 5)); return false; })));
    expect(all.filter((r) => r === false)).toHaveLength(1);
  });

  it('waits longer each time, and forgets after a day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (let i = 0; i < 5; i++) await wrong('192.0.2.1');
    const waits: number[] = [];
    for (let i = 0; i < 10; i++) {
      const { wait } = (await wrong('192.0.2.1')) as { wait: number };
      waits.push(wait);
      vi.setSystemTime(Date.now() + wait * 1000 + 1);
      await wrong('192.0.2.1');
    }
    expect(waits).toEqual([5, 10, 20, 40, 80, 160, 320, 640, 900, 900]);
    vi.setSystemTime(Date.now() + 25 * 3_600_000);
    for (let i = 0; i < 4; i++) expect(await wrong('192.0.2.1')).toBe(false);
    expect(await right('192.0.2.1')).toBe(true);
  });
});

it('gives up on small requests that are never finished', async () => {
  const seen: unknown[] = [];
  const server = createServer((req) => void readBody(req, 10_000, 0.1).catch((e: Error) => seen.push(e.message)));
  const { port } = new URL(await listen(server));
  const socket = connect(Number(port), '127.0.0.1');
  socket.on('error', () => {});
  const closed = new Promise((r) => socket.on('close', r));
  socket.write('POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 5000\r\n\r\n{"a":');
  await closed;
  expect(seen).toEqual(['That took too long']);
  server.close();
});

it('says so when a proxy is in front that it was not told about', async () => {
  const said = vi.spyOn(console, 'error').mockImplementation(() => {});
  await auth.setPassword(PASSWORD);
  const app = createApp({ db, staticDir: dir, ...OPTIONS });
  const base = await listen(app);
  const login = () => fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'x-swanflowy': '1', 'x-forwarded-for': '192.0.2.1' }, body: '{"password":"nope"}',
  });
  await login();
  await login();
  expect(said.mock.calls.filter(([m]) => String(m).includes('TRUST_PROXY'))).toHaveLength(1);
  said.mockRestore();
  await shut(app);
});

it('counts guesses for each visitor behind a proxy, whatever the visitor writes in the header', async () => {
  await auth.setPassword(PASSWORD);
  const app = createApp({ db, staticDir: dir, ...OPTIONS, trustProxy: true });
  const base = await listen(app);
  // Tailscale, Caddy and Cloudflare all put the real address last, behind what the visitor sent.
  const login = async (made: string, real: string, password: string) => (await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'x-swanflowy': '1', 'x-forwarded-for': `${made}, ${real}` }, body: JSON.stringify({ password }),
  })).status;
  const guesses: number[] = [];
  for (let i = 0; i < 7; i++) guesses.push(await login(`203.0.113.${i}`, '192.0.2.1', 'nope'));
  expect(guesses.at(0)).toBe(401);
  expect(guesses.at(-1)).toBe(429);
  expect(await login('192.0.2.1', '198.51.100.7', PASSWORD)).toBe(200);
  await shut(app);
});
