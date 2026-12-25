import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { DAY, type Access, type Agent, type NewAgent } from '@swanflowy/core';
import type { Database } from './db.ts';

const LEVELS: Access[] = ['read', 'add', 'write'];
export const isAccess = (v: unknown): v is Access => LEVELS.includes(v as Access);
export const allows = (has: Access, needs: Access) => LEVELS.indexOf(has) >= LEVELS.indexOf(needs);

export interface Tokens {
  token: string;
  refresh: string;
  /** Seconds until the token has to be renewed. */
  expiresIn: number;
}

const COLUMNS = 'id, name, access, journal, client, created, seen';
const readAgent = (row: object) => ({ ...row, journal: (row as { journal: number }).journal === 1 }) as Agent;
const MINUTE = 60_000;
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
/** The prefix lets people, and tools that scan for leaked secrets, recognise it. */
const newToken = () => `swan_${randomBytes(32).toString('base64url')}`;

/** The name of the server itself in the list of what agents did, for what a service has written about links. No agent gets it. */
export const WRITER = 'OpenAI';

/** Programs that may use the outline, and what each of them may do. */
export class Agents {
  private db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  list(): Agent[] {
    return this.db.query(`SELECT ${COLUMNS} FROM agents ORDER BY created DESC`).all().map(readAgent);
  }

  /** Two connections with one name could not be told apart in the log. */
  freeName(wanted: string): string {
    const base = wanted.replace(/\s+/g, ' ').trim().slice(0, 60) || 'Agent';
    const taken = new Set([WRITER, ...this.list().map((a) => a.name)].map((name) => name.toLowerCase()));
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    return name;
  }

  /** A key that stays valid until it is removed. It can be read only now: just its hash is stored. */
  create(name: string, access: Access): NewAgent {
    const token = newToken();
    const id = randomBytes(8).toString('hex');
    this.db.query('INSERT INTO agents (id, name, access, token_hash, created) VALUES (?, ?, ?, ?, ?)')
      .run(id, this.freeName(name), access, hash(token), Date.now());
    return { agent: readAgent(this.db.query(`SELECT ${COLUMNS} FROM agents WHERE id = ?`).get(id)!), token };
  }

  find(token: string | undefined): Agent | null {
    if (!token) return null;
    const row = this.db.query(`SELECT ${COLUMNS}, expires, last_refresh_hash FROM agents WHERE token_hash = ?`).get(hash(token));
    if (!row || (row.expires !== null && Number(row.expires) < Date.now())) return null;
    const { expires: _e, last_refresh_hash: last, ...columns } = row;
    const agent = readAgent(columns);
    if (Date.now() - (agent.seen ?? 0) > 60_000) this.db.query('UPDATE agents SET seen = ? WHERE id = ?').run(Date.now(), agent.id);
    // The new token arrived, so the refresh token it was traded for is not needed any more. Whoever still sends it has a copy.
    if (last) this.db.query('UPDATE agents SET last_refresh_hash = NULL WHERE id = ?').run(agent.id);
    return agent;
  }

  setAccess(id: string, access: Access): void {
    this.db.query('UPDATE agents SET access = ? WHERE id = ?').run(access, id);
  }

  showJournal(id: string, journal: boolean): void {
    this.db.query('UPDATE agents SET journal = ? WHERE id = ?').run(journal ? 1 : 0, id);
  }

  remove(id: string): void {
    this.db.query('DELETE FROM agents WHERE id = ?').run(id);
  }

  removeAll(): void {
    this.db.query('DELETE FROM agents').run();
  }

  /** Disconnects programs that signed in but were not used for half a year. A key stays until it is removed. */
  clearOld(): void {
    this.db.query('DELETE FROM agents WHERE client IS NOT NULL AND COALESCE(seen, created) < ?').run(Date.now() - 180 * DAY);
  }

  // ---- signing in through a browser (OAuth) --------------------------------------------

  /** Tokens for a program that the owner has just let in. */
  connect(name: string, access: Access, client: string, clientId: string): Tokens {
    const id = randomBytes(8).toString('hex');
    const tokens = this.newTokens(id);
    this.db.query('INSERT INTO agents (id, name, access, token_hash, expires, client, client_hash, refresh_hash, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, this.freeName(name), access, hash(tokens.token), Date.now() + DAY, client, hash(clientId), hash(tokens.refresh), Date.now());
    return tokens;
  }

  /**
   * Trades a refresh token for new tokens. The answer can get lost on the way,
   * so the old refresh token keeps working until one of the new ones is used.
   */
  renew(refresh: string, clientId: string | null): Tokens | null {
    const id = this.idIn(refresh);
    const row = id && this.db.query('SELECT name, client_hash, expires, refresh_hash, last_refresh_hash FROM agents WHERE id = ?').get(id);
    if (!row || (clientId !== null && hash(clientId) !== row.client_hash)) return null;
    const used = hash(refresh);
    if (used !== row.refresh_hash && used !== row.last_refresh_hash) {
      // We made this one, and it was traded in before: somebody has a copy, and there is no telling who is the thief.
      // Two windows of one program can also do this, but then within moments of each other.
      if (Date.now() - (Number(row.expires) - DAY) > MINUTE) {
        console.error(`Disconnected the agent "${row.name}": a token that it had already traded in was used again. If that was not you, change your password.`);
        this.remove(id);
      }
      return null;
    }
    const tokens = this.newTokens(id);
    this.db.query('UPDATE agents SET token_hash = ?, expires = ?, refresh_hash = ?, last_refresh_hash = ? WHERE id = ?')
      .run(hash(tokens.token), Date.now() + DAY, hash(tokens.refresh), used, id);
    return tokens;
  }

  private newTokens(id: string): Tokens {
    // The refresh token says which connection it is for, so that an old one is recognised however often it was renewed since.
    const body = `${id}${randomBytes(32).toString('base64url')}`;
    return { token: newToken(), refresh: `swan_${body}.${this.seal(body)}`, expiresIn: DAY / 1000 };
  }

  private idIn(refresh: string): string | null {
    const [, id, rest, mark] = refresh.match(/^swan_([0-9a-f]{16})([\w-]{43})\.([\w-]{27})$/) ?? [];
    return mark && timingSafeEqual(Buffer.from(mark), Buffer.from(this.seal(`${id}${rest}`))) ? id! : null;
  }

  /**
   * Any program may introduce itself, before anyone has signed in. Nothing is
   * stored for that: the id it gets contains what it said, sealed by us.
   */
  sealClient(client: { name: string; redirects: string[] }): string {
    const body = Buffer.from(JSON.stringify([client.name, client.redirects])).toString('base64url');
    return `${body}.${this.seal(body)}`;
  }

  openClient(id: string): { name: string; redirects: string[] } | null {
    const [body = '', mark = ''] = id.split('.');
    const expected = Buffer.from(this.seal(body));
    if (mark.length !== expected.length || !timingSafeEqual(Buffer.from(mark), expected)) return null;
    // What passes the seal was written by us.
    const [name, redirects] = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as [string, string[]];
    return { name, redirects };
  }

  private seal(body: string): string {
    let key = this.db.meta('client_key');
    if (!key) this.db.setMeta('client_key', (key = randomBytes(32).toString('hex')));
    return createHmac('sha256', Buffer.from(key, 'hex')).update(body).digest('base64url').slice(0, 27);
  }
}
