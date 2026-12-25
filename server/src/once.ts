import { randomBytes } from 'node:crypto';
import { sha256 } from './auth.ts';

/** Keys that work once, and not for long. Only a hash of them is kept here. */
export class Once<T> {
  private readonly given = new Map<string, { what: T; until: number }>();
  private readonly ms: number;

  constructor(ms: number) {
    this.ms = ms;
  }

  give(what: T): string {
    for (const [key, { until }] of this.given) if (until < Date.now()) this.given.delete(key);
    const key = randomBytes(32).toString('base64url');
    this.given.set(sha256(key), { what, until: Date.now() + this.ms });
    return key;
  }

  /** What the key was given for. One try only, right or wrong. */
  take(key: string): T | undefined {
    const found = this.given.get(sha256(key));
    this.given.delete(sha256(key));
    return found && found.until >= Date.now() ? found.what : undefined;
  }
}
