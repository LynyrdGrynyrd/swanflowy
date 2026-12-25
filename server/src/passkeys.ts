import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isObject, type Passkey, type PasskeyInvite, type PasskeyList } from '@swanflowy/core';
import type { Database } from './db.ts';
import { HttpError } from './http.ts';
import { ALGORITHMS, checkAnswer, readNew, userAt, type PublicPasskey } from './webauthn.ts';

const LIFE = 5 * 60_000;

/** The owner's passkeys, and the challenges that they sign. */
export class Passkeys {
  private db: Database;
  private secret = randomBytes(32);
  /** Challenges that were answered, until they would have been too old anyway. */
  private used = new Map<string, number>();

  constructor(db: Database) {
    this.db = db;
  }

  list(): PasskeyList {
    return {
      passkeys: this.db.query('SELECT id, name, address, created, seen FROM passkeys ORDER BY created').all() as unknown as Passkey[],
      only: this.only,
    };
  }

  private idsAt(address: string): string[] {
    return this.db.query('SELECT id FROM passkeys WHERE address = ?').all(address).map((row) => row.id as string);
  }

  isAt(address: string): boolean {
    return this.idsAt(address).length > 0;
  }

  // ---- challenges -------------------------------------------------------------

  /**
   * Something random to sign, for one purpose, a few minutes, and one answer. Strangers can ask for as many as they like,
   * so it is sealed and not kept: only those that were used are, and guessing is slowed down.
   */
  challenge(purpose: string): string {
    const body = randomBytes(32);
    body.writeDoubleBE(Date.now() + LIFE);
    return Buffer.concat([body, this.seal(body, purpose)]).toString('base64url');
  }

  private take(challenge: Buffer, purpose: string): boolean {
    const now = Date.now();
    for (const [old, until] of this.used) {
      if (until > now) break;
      this.used.delete(old);
    }
    const [body, seal] = [challenge.subarray(0, 32), challenge.subarray(32)];
    if (seal.length !== 32 || !timingSafeEqual(seal, this.seal(body, purpose)) || body.readDoubleBE() < now) return false;
    const key = body.toString('base64url');
    if (this.used.has(key)) return false;
    this.used.set(key, now + LIFE);
    return true;
  }

  private seal(body: Buffer, purpose: string): Buffer {
    return createHmac('sha256', this.secret).update(purpose).update(body).digest();
  }

  // ---- adding and using one ---------------------------------------------------

  /** For somebody who has just proved to be the owner: whoever gets this can add a passkey. */
  invite(address: string, purpose: string): PasskeyInvite {
    return { challenge: this.challenge(purpose), user: userAt(address), algorithms: ALGORITHMS, exclude: this.idsAt(address) };
  }

  add(name: string, answer: unknown, address: string, purpose: string): PasskeyList {
    let made: PublicPasskey;
    try {
      made = readNew(isObject(answer) ? answer : {}, address, (challenge) => this.take(challenge, purpose));
    } catch (error) {
      throw new HttpError(400, `This passkey can’t be used: ${error instanceof Error ? error.message : error}`);
    }
    if (this.db.query('SELECT 1 FROM passkeys WHERE id = ?').get(made.id)) throw new HttpError(409, 'This passkey is there already');
    this.db.query('INSERT INTO passkeys VALUES (?, ?, ?, ?, ?, ?, NULL)')
      .run(made.id, name.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 60) || 'Passkey', address, made.key, made.count, Date.now());
    return this.list();
  }

  /** Whether this is the answer of a passkey that is here, to a challenge for this purpose. Whatever is wrong with it, the visitor only hears no. */
  check(answer: unknown, purpose: string): boolean {
    if (!isObject(answer) || typeof answer.id !== 'string') return false;
    const passkey = this.db.query('SELECT id, name, address, key, count FROM passkeys WHERE id = ?').get(answer.id) as unknown as
      (PublicPasskey & Passkey) | undefined;
    if (!passkey) return false;
    let count: number;
    try {
      count = checkAnswer(answer, passkey, (challenge) => this.take(challenge, purpose));
    } catch (error) {
      console.error(`Did not accept the passkey "${passkey.name}": ${error instanceof Error ? error.message : error}`);
      return false;
    }
    this.db.query('UPDATE passkeys SET count = ?, seen = ? WHERE id = ?').run(count, Date.now(), passkey.id);
    return true;
  }

  remove(id: string): PasskeyList {
    if (this.only && !this.hasWorked(id)) throw new HttpError(409, 'It is the only one that has worked. Allow the password again first.');
    this.db.query('DELETE FROM passkeys WHERE id = ?').run(id);
    return this.list();
  }

  removeAll(): void {
    this.setOnly(false);
    this.db.query('DELETE FROM passkeys').run();
  }

  // ---- nothing but passkeys -----------------------------------------------------

  /** Whether the password is refused everywhere. */
  get only(): boolean {
    return this.db.meta('only_passkeys') === '1';
  }

  setOnly(only: boolean): void {
    this.db.setMeta('only_passkeys', only ? '1' : null);
  }

  /** Whether the owner has got in with a passkey, of those that are still here, or are left without this one. */
  hasWorked(without = ''): boolean {
    return this.db.query('SELECT 1 FROM passkeys WHERE seen IS NOT NULL AND id <> ?').get(without) !== undefined;
  }
}
