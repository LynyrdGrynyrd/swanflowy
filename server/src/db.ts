import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import {
  applyOp, compareSiblings, remindersIn, ROOT, toOpml,
  type Node, type Op, type Reminder, type Store, type SyncRequest, type SyncResponse,
} from '@swanflowy/core';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
-- One row per bullet. 'data' is the whole bullet as JSON; the other columns are copies for lookups.
CREATE TABLE IF NOT EXISTS nodes (
  id TEXT PRIMARY KEY, parent TEXT NOT NULL, seq INTEGER NOT NULL, purged INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS nodes_seq ON nodes (seq);
CREATE INDEX IF NOT EXISTS nodes_parent ON nodes (parent);
CREATE INDEX IF NOT EXISTS nodes_mirror ON nodes (json_extract(data, '$.mirrorOf')) WHERE json_extract(data, '$.mirrorOf') IS NOT NULL;
-- Each time the server started, and how far it had come. Shows when somebody puts an earlier copy of the data folder back.
CREATE TABLE IF NOT EXISTS starts (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, seq INTEGER NOT NULL);
-- Ids of edits already applied, so that a resent edit is recognised.
CREATE TABLE IF NOT EXISTS applied_ops (op TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL
);
-- Programs that may use the outline. Those that signed in through a browser have a token that expires, and one to renew it.
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, access TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, expires INTEGER,
  client TEXT, client_hash TEXT, refresh_hash TEXT UNIQUE, last_refresh_hash TEXT, created INTEGER NOT NULL, seen INTEGER
);
-- What they changed, with the edits that would undo it.
CREATE TABLE IF NOT EXISTS agent_log (
  n INTEGER PRIMARY KEY, at INTEGER NOT NULL, agent TEXT NOT NULL, what TEXT NOT NULL, node TEXT, undo TEXT
);
`;

const PAGE = 2000;
const DAY = 86_400_000;

export class Database implements Store {
  readonly dir: string;
  readonly sql: DatabaseSync;
  private seq: number;
  private start: string | null = null;
  private statements = new Map<string, StatementSync>();
  private waiters = new Set<() => void>();

  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
    this.sql = new DatabaseSync(join(dir, 'swanflowy.db'));
    // FULL: once a device is told its edit is saved, a power cut must not undo that.
    this.sql.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
    this.sql.exec(SCHEMA);
    if (!this.meta('epoch')) this.setMeta('epoch', randomUUID());
    this.seq = Number(this.query('SELECT COALESCE(MAX(seq), 0) AS n FROM nodes').get()!.n);
  }

  query(text: string): StatementSync {
    let s = this.statements.get(text);
    if (!s) this.statements.set(text, (s = this.sql.prepare(text)));
    return s;
  }

  transaction<T>(fn: () => T): T {
    this.sql.exec('BEGIN IMMEDIATE');
    const seq = this.seq;
    try {
      const result = fn();
      this.sql.exec('COMMIT');
      return result;
    } catch (error) {
      this.sql.exec('ROLLBACK');
      this.seq = seq;
      throw error;
    }
  }

  meta(key: string): string | undefined {
    return this.query('SELECT value FROM meta WHERE key = ?').get(key)?.value as string | undefined;
  }

  setMeta(key: string, value: string | null): void {
    if (value === null) this.query('DELETE FROM meta WHERE key = ?').run(key);
    else this.query('INSERT INTO meta VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  // ---- outline ----------------------------------------------------------

  get(id: string): Node | undefined {
    const row = this.query('SELECT data, seq FROM nodes WHERE id = ?').get(id);
    return row && readRow(row);
  }

  put(row: Node): void {
    this.query(
      `INSERT INTO nodes (id, parent, seq, purged, data) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET parent = excluded.parent, seq = excluded.seq, purged = excluded.purged, data = excluded.data`,
    ).run(row.id, row.parent, ++this.seq, row.purged ? 1 : 0, JSON.stringify(row));
  }

  hasLiveChildren(id: string): boolean {
    return this.query('SELECT 1 FROM nodes WHERE parent = ? AND purged = 0 LIMIT 1').get(id) !== undefined;
  }

  mirrorsOf(id: string): Node[] {
    return this.query(`SELECT data, seq FROM nodes WHERE json_extract(data, '$.mirrorOf') = ? AND purged = 0`).all(id).map(readRow);
  }

  get wentBack(): boolean {
    return this.meta('went_back') === '1';
  }

  /** Whether everything a device has seen is still here, by the epoch and cursor it got from an earlier answer. */
  private remembers(theirs: string, cursor: number): boolean {
    const [epoch, start] = theirs.split('.');
    if (epoch !== this.meta('epoch') || cursor > this.seq) return false;
    if (start === undefined || start === this.start) return true;
    const n = this.query('SELECT n FROM starts WHERE id = ?').get(start)?.n;
    // It ended where the next one began. If the device has seen more than that, this is an earlier copy.
    if (n !== undefined && cursor <= Number(this.query('SELECT seq FROM starts WHERE n > ? ORDER BY n LIMIT 1').get(n)!.seq)) return true;
    // This is not the backup that the owner went back to, but a new loss: the newest state has to win again.
    this.setMeta('went_back', null);
    return false;
  }

  sync(request: Omit<SyncRequest, 'ops'>, ops: Op[], refused: string[]): SyncResponse {
    if (!this.start) {
      this.start = randomUUID();
      this.query('INSERT INTO starts (id, seq) VALUES (?, ?)').run(this.start, this.seq);
    }
    const epoch = `${this.meta('epoch')}.${this.start}`;
    if (request.epoch !== null && !this.remembers(request.epoch, request.cursor)) {
      return { epoch, cursor: 0, rows: [], acked: [], refused: [], more: false, reset: true };
    }
    const before = this.seq;
    if (ops.length) {
      this.transaction(() => {
        const now = Date.now();
        for (const op of ops) {
          if (this.query('SELECT 1 FROM applied_ops WHERE op = ?').get(op.op)) continue;
          applyOp(this, op);
          this.query('INSERT INTO applied_ops VALUES (?, ?)').run(op.op, now);
        }
      });
    }
    const found = this.query('SELECT data, seq FROM nodes WHERE seq > ? ORDER BY seq LIMIT ?').all(request.cursor, PAGE + 1);
    const more = found.length > PAGE;
    const rows = found.slice(0, PAGE).map(readRow);
    if (this.seq !== before) this.wake();
    return {
      // The first version of the app only looks at the confirmed ones, and would send a refused edit again for ever.
      epoch, rows, more, refused, acked: [...ops.map((o) => o.op), ...refused], cursor: more ? rows.at(-1)!.seq : this.seq,
    };
  }

  /** Resolves true as soon as there is something newer than `cursor`, or false after `ms`. */
  waitForChange(cursor: number, ms: number, signal: AbortSignal): Promise<boolean> {
    if (this.seq !== cursor) return Promise.resolve(true);
    return new Promise((resolve) => {
      const finish = (changed: boolean) => {
        clearTimeout(timer);
        this.waiters.delete(wake);
        signal.removeEventListener('abort', stop);
        resolve(changed);
      };
      const wake = () => finish(true);
      const stop = () => finish(false);
      const timer = setTimeout(stop, ms);
      this.waiters.add(wake);
      signal.addEventListener('abort', stop);
    });
  }

  private wake() {
    for (const fn of [...this.waiters]) fn();
  }

  /** Reminders from yesterday on. Times are wall-clock; the device knows its own time zone. */
  reminders(limit = 200): Reminder[] {
    const from = new Date(Date.now() - DAY).toISOString().slice(0, 10);
    return this.query(`SELECT data, seq FROM nodes WHERE purged = 0 AND data LIKE '%@20%:%'`).all()
      .map(readRow)
      .filter((n) => n.done === null && !this.inTrash(n))
      .flatMap(remindersIn)
      .filter((r) => r.at >= from)
      .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1))
      .slice(0, limit);
  }

  private inTrash(node: Node): boolean {
    for (let n: Node | undefined = node; n; n = n.parent === ROOT ? undefined : this.get(n.parent)) {
      if (n.deleted !== null) return true;
    }
    return false;
  }

  toOpml(): string {
    const nodes = new Map<string, Node>();
    const kids = new Map<string, Node[]>();
    for (const row of this.query('SELECT data, seq FROM nodes WHERE purged = 0').iterate()) {
      const n = readRow(row);
      nodes.set(n.id, n);
      if (n.deleted !== null) continue;
      const list = kids.get(n.parent);
      if (list) list.push(n);
      else kids.set(n.parent, [n]);
    }
    for (const list of kids.values()) list.sort(compareSiblings);
    const children = (id: string) => (kids.get(id) ?? []).map((n) => n.id);
    return toOpml({ get: (id) => nodes.get(id), children }, children(ROOT));
  }

  /** The attachments that bullets refer to, those in the trash included. */
  filesInUse(): Set<string> {
    const used = new Set<string>();
    for (const row of this.query(`SELECT data, seq FROM nodes WHERE data LIKE '%"hash"%'`).iterate()) {
      for (const f of readRow(row).files) used.add(f.hash);
    }
    return used;
  }

  /** No device sends an edit again after a year. */
  clearOld(): void {
    this.query('DELETE FROM applied_ops WHERE at < ?').run(Date.now() - 365 * DAY);
  }

  close(): void {
    this.wake();
    this.sql.close();
  }
}

const readRow = (row: Record<string, unknown>): Node => ({ ...(JSON.parse(row.data as string) as Node), seq: Number(row.seq) });
