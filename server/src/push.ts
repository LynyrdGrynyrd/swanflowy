import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign, type ECDH, type webcrypto } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isObject, type PushStatus, type Reminder } from '@swanflowy/core';
import type { Auth } from './auth.ts';
import type { Database } from './db.ts';
import { HttpError, textOf } from './http.ts';
import { keepSecret, readAddress, readSecret } from './secrets.ts';
import { open } from './webpage.ts';

/** How late a reminder may still come, when the server or the laptop was off at its time. */
const LATE = 60 * 60_000;
const PATIENCE = 10_000;
/** For how long the maker of a browser may take us at our word. Apple wants no new one more than once an hour. */
const TRUSTED = 12 * 60 * 60_000;
/** Whom the maker of a browser can turn to. Apple wants to know, and the address of this server is nobody's business. */
const ABOUT = 'https://github.com/LynyrdGrynyrd/swanflowy';

/** What a browser hands out for whoever may send it something. */
interface Keys { p256dh: string; auth: string }
interface Device extends Keys {
  /** The sign-in it belongs to. Without that one, it gets nothing more. */
  session: string;
  endpoint: string;
  zone: string;
  /** How many minutes earlier it reminds as well; 0 is not at all. */
  ahead: number;
  /** The last one that it got, or the time up to which there is nothing more to send. */
  sent: string;
  problem?: string;
}
interface Kept { key: webcrypto.JsonWebKey; devices: Device[] }
/** One that comes earlier says in `of` when it is for, just as in the app. */
type Ring = Reminder & { of?: string };

export interface PushOptions { post?: typeof post }

/**
 * Sends reminders to the browsers in which the owner allowed notifications, so that they also come while no window of
 * Swanflowy is open. They go through the maker of the browser, who can't read them. What is known of the browsers is in a
 * file of its own and not in the backups: a backup that is opened on another server must not ring here.
 */
export class Push {
  readonly #db: Database;
  readonly #auth: Auth;
  readonly #post: typeof post;
  readonly #file: string;
  readonly #stop = new AbortController();
  /** Who we say we are, by the address of who gets to hear it. */
  readonly #said = new Map<string, { token: string; until: number }>();
  #kept: Kept | null;

  constructor(db: Database, auth: Auth, options: PushOptions = {}) {
    this.#db = db;
    this.#auth = auth;
    this.#post = options.post ?? post;
    this.#file = join(db.dir, 'push.json');
    this.#kept = readSecret<Kept>(this.#file, 'open Swanflowy again in each browser that reminds you', (it) => isObject(it) && isObject(it.key) && Array.isArray(it.devices));
  }

  /** What a browser needs to know, and whether it is one of them. Never includes the private key. */
  status(session: string): PushStatus {
    if (!this.#kept) this.#keep({ key: generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }), devices: [] });
    const own = this.#devices.find((d) => d.session === session);
    return { key: this.#publicKey, on: own !== undefined, problem: own?.problem };
  }

  /** A browser that wants reminders, or one that is somewhere else now. */
  add(session: string, it: Record<string, unknown>): PushStatus {
    const keys = isObject(it.keys) ? it.keys : {};
    const { href: endpoint, protocol } = readAddress(it.endpoint);
    const fresh = { session, endpoint, p256dh: textOf(keys.p256dh), auth: textOf(keys.auth), zone: textOf(it.zone), ahead: Number(it.ahead ?? 0) };
    if (protocol !== 'https:' || !Number.isInteger(fresh.ahead) || fresh.ahead < 0 || fresh.ahead > 60 || !works(fresh)) throw new HttpError(400, 'That is not a browser that can be reminded');
    const { key } = this.status(session);
    const old = this.#devices.find((d) => d.endpoint === endpoint);
    const now = `${clockIn(fresh.zone)}~`;
    const next: Device = { ...fresh, sent: old?.zone === fresh.zone && old.sent < now ? old.sent : now, problem: old?.problem };
    if (!old || Object.entries(fresh).some(([field, value]) => old[field as keyof Device] !== value)) {
      this.#devices = [...this.#devices.filter((d) => d !== old && d.session !== session), next];
    }
    return { key, on: true, problem: next.problem };
  }

  /** Looks once a minute: that is how exact reminders are. */
  async run(): Promise<void> {
    const { signal } = this.#stop;
    while (!signal.aborted) {
      await sleep(60_000 - (Date.now() % 60_000), undefined, { signal }).catch(() => {});
      if (!signal.aborted) await this.look().catch((error: unknown) => console.error('Could not send the reminders:', error));
    }
  }

  stop(): void {
    this.#stop.abort();
    if (!this.#devices.length) return;
    try {
      // Or a time in the past that was typed just now would ring after the start.
      this.#keep(this.#kept);
    } catch (error) {
      console.error('Could not write down which reminders were sent:', error);
    }
  }

  async look(): Promise<void> {
    if (!this.#devices.length) return;
    const signedIn = new Set(this.#auth.sessions().map((s) => s.id));
    if (this.#devices.some((d) => !signedIn.has(d.session))) this.#devices = this.#devices.filter((d) => signedIn.has(d.session));
    if (!this.#devices.length) return;
    const reminders = this.#db.reminders();
    await Promise.all(this.#devices.map((d) => this.#remind(d, reminders)));
  }

  /** Sends what is due there. Goes by its clock, as text: then a change of the clock needs no thought. */
  async #remind(d: Device, reminders: Reminder[]): Promise<void> {
    const now = clockIn(d.zone);
    for (const r of ringsOf(reminders, d.ahead)) {
      const mark = `${r.at} ${r.id}`;
      const left = (r.of ? read(r.of) : read(r.at) + LATE) - read(now);
      if (mark <= d.sent || r.at > now || left <= 0) continue;
      const status = await this.#send(d, { ...r, title: r.title.slice(0, 200) }, left / 1000);
      // It allows no notifications any more, or was thrown away.
      if (status === 404 || status === 410) {
        this.#devices = this.#devices.filter((other) => other !== d);
        return;
      }
      const didArrive = status >= 200 && status < 300;
      const { host } = new URL(d.endpoint);
      d.problem = didArrive ? undefined : status ? `${host} answered with error ${status}` : `The server can’t reach ${host}`;
      if (!didArrive) console.error('Could not send a reminder:', d.problem);
      // It is tried again in a minute. With any other answer, it would be the same again.
      if (!status || status === 429 || status >= 500) return;
      d.sent = mark;
      this.#keep(this.#kept);
    }
    // This is not written down: the disk may sleep.
    if (d.sent < `${now}~`) d.sent = `${now}~`;
  }

  async #send(d: Device, ring: Ring, seconds: number): Promise<number> {
    const headers = {
      Authorization: `vapid t=${this.#tokenFor(new URL(d.endpoint).origin)}, k=${this.#publicKey}`,
      'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(seconds), Urgency: 'high',
    };
    return this.#post(d.endpoint, headers, seal(JSON.stringify(ring), d), AbortSignal.any([this.#stop.signal, AbortSignal.timeout(PATIENCE)])).catch(() => 0);
  }

  /** Says who sends (RFC 8292), so that nobody else can with the address of a browser alone. */
  #tokenFor(origin: string): string {
    const known = this.#said.get(origin);
    if (known && known.until > Date.now() + LATE) return known.token;
    const until = Date.now() + TRUSTED;
    const part = (it: object) => Buffer.from(JSON.stringify(it)).toString('base64url');
    const text = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: origin, exp: Math.floor(until / 1000), sub: ABOUT })}`;
    const key = createPrivateKey({ key: this.#kept!.key, format: 'jwk' });
    const token = `${text}.${sign('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
    this.#said.set(origin, { token, until });
    return token;
  }

  get #publicKey(): string {
    const { x, y } = this.#kept!.key;
    return Buffer.concat([Buffer.from([4]), Buffer.from(x!, 'base64url'), Buffer.from(y!, 'base64url')]).toString('base64url');
  }

  get #devices(): Device[] {
    return this.#kept?.devices ?? [];
  }
  set #devices(devices) {
    this.#keep({ ...this.#kept!, devices });
  }

  #keep(to: Kept | null): void {
    keepSecret(this.#file, to);
    this.#kept = to;
  }
}

/** The time on the clocks there, "2026-12-25 15:00", just as reminders have it. */
const clockIn = (timeZone: string, at = Date.now()) => new Date(at).toLocaleString('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' });
/** Such a time in milliseconds, only to compare it with another one. */
const read = (time: string) => Date.parse(`${time.replace(' ', 'T')}Z`);

/** What there is to send, the first one first. When another date of the same bullet is at the minute of an early one, that one counts. */
function ringsOf(reminders: Reminder[], ahead: number): Ring[] {
  const early: Ring[] = ahead ? reminders.map((r) => ({ ...r, at: new Date(read(r.at) - ahead * 60_000).toISOString().slice(0, 16).replace('T', ' '), of: r.at })) : [];
  const all = new Map([...early, ...reminders].map((r: Ring) => [`${r.at} ${r.id}`, r]));
  return [...all].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, r]) => r);
}

/** Whether something can be sent with what a browser told. */
function works(d: Keys & { zone: string }): boolean {
  try {
    clockIn(d.zone);
    seal('', d);
    return Buffer.from(d.auth, 'base64url').length === 16;
  } catch {
    return false;
  }
}

const derive = (secret: Buffer, salt: Buffer, info: string | Buffer, size: number) => Buffer.from(hkdfSync('sha256', secret, salt, info, size));

function newKey(): ECDH {
  const key = createECDH('prime256v1');
  key.generateKeys();
  return key;
}

/** So that only that browser can read it (RFC 8291). Only the test hands in the last two, which have to be new each time. */
export function seal(text: string, { p256dh, auth }: Keys, mine = newKey(), salt = randomBytes(16)): Buffer {
  const [theirs, own] = [Buffer.from(p256dh, 'base64url'), mine.getPublicKey()];
  const secret = derive(mine.computeSecret(theirs), Buffer.from(auth, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, own]), 32);
  const cipher = createCipheriv('aes-128-gcm', derive(secret, salt, 'Content-Encoding: aes128gcm\0', 16), derive(secret, salt, 'Content-Encoding: nonce\0', 12));
  return Buffer.concat([salt, Buffer.from([0, 0, 16, 0, own.length]), own, cipher.update(`${text}\x02`), cipher.final(), cipher.getAuthTag()]);
}

async function post(address: string, headers: Record<string, string>, body: Buffer, signal: AbortSignal): Promise<number> {
  const { response } = await open(address, { headers, body, signal });
  response.destroy();
  return response.statusCode ?? 0;
}
