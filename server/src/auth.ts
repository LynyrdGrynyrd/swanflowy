import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { DAY, type Session } from '@swanflowy/core';
import { ACCESS, type Database } from './db.ts';

const COST = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, 32, COST, (error, key) => (error ? reject(error) : resolve(key))));
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Who a visitor counts as when guessing is slowed down, from the closest
 * neighbours to the widest: one customer has a whole /64 of IPv6 addresses,
 * often a /48, and can rent a /32.
 */
export function networksOf(address: string): string[] {
  let ip = address.replace(/^\[([^\]]*)\](:\d+)?$/, '$1').replace(/%.*$/, '').toLowerCase();
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (mapped) ip = mapped;
  if (isIP(ip) === 4) return [ip, `${ip.replace(/\.\d+$/, '')}.*`];
  if (isIP(ip) !== 6) return [address.slice(0, 100)];
  // The last groups do not matter here, and only they can be written as an IPv4 address.
  const [start = '', end] = ip.split('::').map((half) => half.replace(/\d+\.\d+\.\d+\.\d+$/, '0:0'));
  const groups = start ? start.split(':') : [];
  const rest = end ? end.split(':') : [];
  while (groups.length + rest.length < 8) groups.push('0');
  const all = [...groups, ...rest].map((g) => parseInt(g, 16).toString(16));
  return [4, 3, 2].map((n) => `${all.slice(0, n).join(':')}::/${n * 16}`);
}
/** Failures that are free, and the longest wait in seconds, for each of those. The wider ones have other people in them too. */
const PATIENCE = [{ free: 5, longest: 900 }, { free: 20, longest: 60 }, { free: 100, longest: 60 }];

export class Auth {
  private db: Database;
  private failures = new Map<string, { count: number; until: number }>();
  private checking = 0;
  private busy = new Set<string>();
  /** Networks that the owner's signed-in devices use. */
  private known = new Set<string>();

  constructor(db: Database) {
    this.db = db;
  }

  get isSetUp(): boolean {
    return this.db.meta('password') !== undefined;
  }

  /**
   * Whoever sets the first password owns the server, so that needs a code
   * which only appears in the server's own log.
   */
  setupCode(): string {
    let code = this.db.meta('setup_code');
    if (!code) {
      const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      code = Array.from({ length: 12 }, (_, i) => (i && i % 4 === 0 ? '-' : '') + letters[randomInt(letters.length)]).join('');
      this.db.setMeta('setup_code', code);
    }
    return code;
  }

  checkSetupCode(input: string): boolean {
    const clean = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const a = Buffer.from(sha256(clean(input)));
    const b = Buffer.from(sha256(clean(this.setupCode())));
    return timingSafeEqual(a, b);
  }

  async setPassword(password: string): Promise<void> {
    const salt = randomBytes(16);
    const key = await derive(password, salt);
    this.db.setMeta('password', `${salt.toString('hex')}:${key.toString('hex')}`);
    this.db.setMeta('setup_code', null);
  }

  async checkPassword(password: string): Promise<boolean> {
    const [salt, key] = (this.db.meta('password') ?? '').split(':');
    if (!salt || !key) return false;
    return timingSafeEqual(await derive(password, Buffer.from(salt, 'hex')), Buffer.from(key, 'hex'));
  }

  /** Changes when the password does. */
  get passwordMark(): string {
    return sha256(this.db.meta('password') ?? '');
  }

  /** Forget the password and all passkeys, sign every device out and disconnect every agent. A new setup code is needed to continue. */
  reset(): string {
    // That one lets nobody in by itself, and with it a program that was connected can ask again.
    for (const key of ACCESS.keys) if (key !== 'client_key') this.db.setMeta(key, null);
    for (const table of ACCESS.tables) this.db.query(`DELETE FROM ${table}`).run();
    return this.setupCode();
  }

  // ---- guessing protection --------------------------------------------------

  /**
   * Runs a password or code check, slowing down repeated failures: five free
   * tries per address, then a wait that doubles each time, up to 15 minutes.
   * Whole networks have a limit as well. Returns the seconds to wait when the
   * attempt was not even looked at.
   */
  async attempt(address: string, check: () => Promise<boolean> | boolean): Promise<boolean | { wait: number }> {
    const now = Date.now();
    const networks = networksOf(address);
    const own = networks[0]!;
    const known = this.known.has(own);
    // A stranger who shares the owner's provider must not be able to keep the owner out.
    const counted = known ? [own] : networks;
    const until = Math.max(...counted.map((n) => this.failures.get(n)?.until ?? 0));
    if (until > now) return { wait: Math.ceil((until - now) / 1000) };
    // Checking a password is deliberately expensive; do not let that be used to tie up the NAS. One place is kept for the owner.
    if (this.busy.has(own) || this.checking >= (known ? 5 : 4)) return { wait: 2 };
    this.checking++;
    this.busy.add(own);
    try {
      if (await check()) {
        for (const n of networks) this.failures.delete(n);
        return true;
      }
    } finally {
      this.checking--;
      this.busy.delete(own);
    }
    counted.forEach((n, i) => {
      const { free, longest } = PATIENCE[i]!;
      const past = this.failures.get(n);
      const count = (past && past.until > now - DAY ? past.count : 0) + 1;
      const wait = count < free ? 0 : Math.min(2 ** (count - free) * 5, longest);
      this.failures.set(n, { count, until: Date.now() + wait * 1000 });
    });
    if (this.failures.size > 10_000) {
      for (const [key, f] of this.failures) if (f.until < now) this.failures.delete(key);
    }
    return false;
  }

  /** Remembers where a signed-in device is. */
  sawOwner(address: string): void {
    const own = networksOf(address)[0]!;
    if (this.known.has(own)) return;
    if (this.known.size >= 100) this.known.clear();
    this.known.add(own);
  }

  // ---- sessions -------------------------------------------------------------

  createSession(name: string): string {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    this.db.query('INSERT INTO sessions VALUES (?, ?, ?, ?, ?)').run(randomBytes(8).toString('hex'), sha256(token), name.slice(0, 100) || 'Device', now, now);
    return token;
  }

  /** Only a hash of each token is stored: a copy of the database cannot be used to sign in. */
  session(token: string | undefined): Session | null {
    if (!token) return null;
    const row = this.db.query('SELECT id, name, created, seen FROM sessions WHERE token_hash = ?').get(sha256(token));
    if (!row) return null;
    const session = row as unknown as Session;
    if (Date.now() - session.seen > 3_600_000) this.db.query('UPDATE sessions SET seen = ? WHERE id = ?').run(Date.now(), session.id);
    return session;
  }

  sessions(): Session[] {
    return this.db.query('SELECT id, name, created, seen FROM sessions ORDER BY seen DESC').all() as unknown as Session[];
  }

  endSession(id: string): void {
    this.db.query('DELETE FROM sessions WHERE id = ?').run(id);
  }

  endOtherSessions(id: string): void {
    this.db.query('DELETE FROM sessions WHERE id <> ?').run(id);
  }

  /** Signs out devices that were not used for half a year. */
  clearOld(): void {
    this.db.query('DELETE FROM sessions WHERE seen < ?').run(Date.now() - 180 * DAY);
  }
}
