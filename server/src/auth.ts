import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import type { Database } from './db.ts';

export interface Session {
  id: string;
  name: string;
  created: number;
  seen: number;
}

const COST = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, 32, COST, (error, key) => (error ? reject(error) : resolve(key))));
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export const MIN_PASSWORD = 10;

export class Auth {
  private db: Database;
  private failures = new Map<string, { count: number; until: number }>();
  private checking = 0;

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

  /** Forget the password and sign every device out. A new setup code is needed to continue. */
  reset(): string {
    this.db.setMeta('password', null);
    this.db.setMeta('setup_code', null);
    this.db.query('DELETE FROM sessions').run();
    return this.setupCode();
  }

  // ---- guessing protection --------------------------------------------------

  /**
   * Runs a password or code check, slowing down repeated failures: five free
   * tries per address, then a wait that doubles each time, up to 15 minutes.
   * Returns the seconds to wait when the attempt was not even looked at.
   */
  async attempt(address: string, check: () => Promise<boolean> | boolean): Promise<boolean | { wait: number }> {
    const now = Date.now();
    const past = this.failures.get(address);
    if (past && past.until > now) return { wait: Math.ceil((past.until - now) / 1000) };
    // Checking a password is deliberately expensive; do not let that be used to tie up the NAS.
    if (this.checking >= 4) return { wait: 2 };
    this.checking++;
    try {
      if (await check()) {
        this.failures.delete(address);
        return true;
      }
    } finally {
      this.checking--;
    }
    const count = (this.failures.get(address)?.count ?? 0) + 1;
    const wait = count < 5 ? 0 : Math.min(2 ** (count - 5) * 5, 900);
    this.failures.set(address, { count, until: Date.now() + wait * 1000 });
    if (this.failures.size > 10_000) {
      for (const [key, f] of this.failures) if (f.until < now) this.failures.delete(key);
    }
    return false;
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
}
