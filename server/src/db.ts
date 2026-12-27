import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import {
  addressOf, compareSiblings, DAY, goBack, isInTrash, receiveOp, remindersAround, remindersIn, ROOT, toOpml, withoutUnseen, type Content, type Node,
  UNKNOWN, type Op, type Reminder, type Store, type SyncRequest, type SyncResponse, type Version,
} from '@swanflowy/core';

const SCHEMA = `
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
-- What bullets have said, the last one being what they say now. With a ~ before the id it is JSON, and what one said when
-- the server went back to an earlier state: see 'lost' in core/src/apply.ts.
CREATE TABLE IF NOT EXISTS versions (n INTEGER PRIMARY KEY, node TEXT NOT NULL, at INTEGER NOT NULL, text TEXT NOT NULL, note TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS versions_node ON versions (node);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL
);
-- Each signs in at the address where it was made. 'key' is the public half, in the form that is called SPKI, and no secret.
CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, address TEXT NOT NULL, key TEXT NOT NULL, count INTEGER NOT NULL, created INTEGER NOT NULL, seen INTEGER
);
-- Programs that may use the outline. Those that signed in through a browser have a token that expires, and one to renew it.
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, access TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, expires INTEGER,
  client TEXT, client_hash TEXT, refresh_hash TEXT UNIQUE, last_refresh_hash TEXT, created INTEGER NOT NULL, seen INTEGER,
  journal INTEGER NOT NULL DEFAULT 0
);
-- What they changed, with the edits that would undo it.
CREATE TABLE IF NOT EXISTS agent_log (
  n INTEGER PRIMARY KEY, at INTEGER NOT NULL, agent TEXT NOT NULL, what TEXT NOT NULL, node TEXT, undo TEXT
);
`;

/**
 * Who may get in: tables, and keys in `meta`. A backup that is put back leaves these as they are, `reset-password` clears
 * them out, and a new password some of them. `client_key` seals what agents that signed in through a browser show.
 */
export const ACCESS = {
  tables: ['sessions', 'passkeys', 'agents'],
  keys: ['password', 'setup_code', 'only_passkeys', 'client_key'],
} as const;
/** The rest is the outline and its settings, and goes back in time with a backup. A test finds a table that is in neither, and the type check a key. */
export const OUTLINE = {
  tables: ['meta', 'nodes', 'starts', 'applied_ops', 'versions', 'agent_log'],
  keys: ['epoch', 'went_back', 'lost', 'titles', 'tags', 'weather'],
} as const;
type Key = (typeof ACCESS | typeof OUTLINE)['keys'][number];

/** Makes the tables that are not there yet, and adds what an earlier version did not have. */
export function makeTables(sql: DatabaseSync): void {
  sql.exec(SCHEMA);
  // Like in a new table it comes last: a backup that is put back copies whole rows.
  if (!sql.prepare(`SELECT 1 FROM pragma_table_info('agents') WHERE name = 'journal'`).get()) {
    sql.exec('ALTER TABLE agents ADD COLUMN journal INTEGER NOT NULL DEFAULT 0');
  }
}

/**
 * Makes a backup the database to go on from, in the place of the one that was `replaced`, or null when that can't be read. A new
 * identity tells every device to compare notes with the server from scratch. Those with the old one went on from here: with
 * `keepNewer` what they have wins, and otherwise what is here. See 'lost' in core/src/apply.ts.
 */
export function goOnFrom(sql: DatabaseSync, keepNewer: boolean, replaced: string | null): void {
  makeTables(sql);
  sql.exec(`
    DELETE FROM meta WHERE key IN ('went_back', 'lost');
    INSERT INTO meta SELECT 'lost', value FROM meta WHERE key = 'epoch';
    DELETE FROM versions WHERE node LIKE '~%' AND NOT EXISTS
      (SELECT 1 FROM nodes WHERE id = substr(versions.node, 2) AND purged = 0);
  `);
  // These bullets changed after an earlier restore. Its starting point still identifies a stale
  // copy, but its date cannot tell us which devices have seen a later edit.
  sql.prepare("UPDATE versions SET at = ? WHERE node LIKE '~%'").run(UNKNOWN.updated);
  sql.prepare(`UPDATE meta SET value = ? WHERE key = 'epoch'`).run(randomUUID());
  if (!keepNewer) sql.prepare(`INSERT INTO meta VALUES ('went_back', '1')`).run();
  if (!replaced) return;
  // The outline goes back in time, but not who may get in: a device, passkey or agent that was removed since has to stay out,
  // and the others go on.
  sql.prepare('ATTACH ? AS replaced').run(replaced);
  // One that was only just made, by a server that started in an empty folder, has nothing to say about that.
  if (!sql.prepare(`SELECT 1 FROM replaced.nodes UNION ALL SELECT 1 FROM replaced.meta WHERE key IN ('password', 'client_key') LIMIT 1`).get()) return;
  for (const table of ACCESS.tables) sql.exec(`DELETE FROM main.${table}; INSERT INTO main.${table} SELECT * FROM replaced.${table}`);
  const keys = `key IN ('${ACCESS.keys.join("', '")}')`;
  sql.exec(`DELETE FROM main.meta WHERE ${keys}; INSERT INTO main.meta SELECT * FROM replaced.meta WHERE ${keys}`);
}

const PAGE = 2000;
/** Typing goes on in the same version until there was a pause this long, or until much of it is taken out. */
const PAUSE = 10 * 60_000;
/** Edits this close together are one, such as those to the text and the note when a version is put back. */
const AT_ONCE = 100;
const VERSIONS = 100;

export class Database implements Store {
  readonly dir: string;
  readonly sql: DatabaseSync;
  private seq: number;
  lastAhead = 0;
  private start: string | null = null;
  private statements = new Map<string, StatementSync>();
  private waiters = new Set<() => void>();

  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
    this.sql = new DatabaseSync(join(dir, 'swanflowy.db'));
    // FULL: once a device is told its edit is saved, a power cut must not undo that.
    this.sql.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
    makeTables(this.sql);
    if (!this.meta('epoch')) this.setMeta('epoch', randomUUID());
    this.seq = Number(this.query('SELECT COALESCE(MAX(seq), 0) AS n FROM nodes').get()!.n);
  }

  query(text: string): StatementSync {
    let s = this.statements.get(text);
    if (!s) this.statements.set(text, (s = this.sql.prepare(text)));
    return s;
  }

  /** All of it or nothing. One inside of another is a part of that. */
  transaction<T>(fn: () => T): T {
    if (this.sql.isTransaction) return fn();
    this.sql.exec('BEGIN IMMEDIATE');
    const seq = this.seq;
    try {
      const result = fn();
      this.sql.exec('COMMIT');
      return result;
    } catch (error) {
      this.seq = seq;
      // With a full disk, SQLite has done that already, and an error of this would hide why.
      if (this.sql.isTransaction) this.sql.exec('ROLLBACK');
      throw error;
    }
  }

  meta(key: Key): string | undefined {
    return this.query('SELECT value FROM meta WHERE key = ?').get(key)?.value as string | undefined;
  }

  setMeta(key: Key, value: string | null): void {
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
    if (row.purged) this.query('DELETE FROM versions WHERE node = ?').run(row.id);
  }

  /** With `isWhole` it is not what somebody typed, but a state that a device had, and nothing goes on in that. */
  private keepVersion(before: Node, after: Node, ts: number, isWhole: boolean): void {
    const { id } = after;
    if (after.text === before.text && after.note === before.note) return;
    const add = (v: Node) => this.query('INSERT INTO versions (node, at, text, note) VALUES (?, ?, ?, ?)').run(id, v.updated, v.text, v.note);
    const last = this.query('SELECT n, at, text, note FROM versions WHERE node = ? ORDER BY n DESC LIMIT 1').get(id);
    const isKnown = last?.text === before.text && last.note === before.note;
    const since = after.updated - (isKnown ? Number(last.at) : before.created);
    const isAtOnce = isKnown && Math.abs(ts - Number(last.at)) < AT_ONCE;
    const goesOn = !isWhole && (isAtOnce || (since < PAUSE && !isMuchGone(before.text, after.text) && !isMuchGone(before.note, after.note)));
    if (!isKnown && !goesOn && (before.text || before.note)) add(before);
    if (isKnown && goesOn) {
      this.query('UPDATE versions SET at = ?, text = ?, note = ? WHERE n = ?').run(after.updated, after.text, after.note, last.n!);
    } else add(after);
    this.query('DELETE FROM versions WHERE node = ?1 AND n <= (SELECT n FROM versions WHERE node = ?1 ORDER BY n DESC LIMIT 1 OFFSET ?2)').run(id, VERSIONS);
  }

  versions(id: string): Version[] {
    const all = this.query('SELECT at, text, note FROM versions WHERE node = ? ORDER BY n DESC').all(id) as unknown as Version[];
    // One that was put back a moment after it was replaced is there twice in a row.
    return all.filter(({ text, note }, i) => text !== all[i + 1]?.text || note !== all[i + 1]?.note);
  }

  hasLiveChildren(id: string): boolean {
    return this.query('SELECT 1 FROM nodes WHERE parent = ? AND purged = 0 LIMIT 1').get(id) !== undefined;
  }

  restoredBy(op: string, row: Node): boolean {
    // Acknowledging a restore does not prove it inserted this revision. Its receipt expires
    // along with the operation. Undo must also leave a list with a new child visible.
    if (!this.query('SELECT 1 FROM applied_ops WHERE op = ?').get(`restore:${op}:${row.seq}`)) return false;
    return row.deleted !== null || !this.query(
      "SELECT 1 FROM nodes WHERE parent = ? AND purged = 0 AND json_extract(data, '$.deleted') IS NULL LIMIT 1",
    ).get(row.id);
  }

  mirrorsOf(id: string): Node[] {
    return this.query(`SELECT data, seq FROM nodes WHERE json_extract(data, '$.mirrorOf') = ? AND purged = 0`).all(id).map(readRow);
  }

  /** How far it has come. */
  get latest(): number {
    return this.seq;
  }

  /** The open ideas that are nothing but a link, among what changed after that. */
  linksAfter(seq: number): Node[] {
    return this.query(`SELECT data, seq FROM nodes WHERE seq > ? AND purged = 0 AND json_extract(data, '$.kind') = 'idea' ORDER BY seq`).all(seq)
      .map(readRow).filter((n) => n.done === null && addressOf(n.text));
  }

  get wentBack(): boolean {
    return this.meta('went_back') === '1';
  }

  get lost(): string | null {
    return this.meta('lost') ?? null;
  }
  set lost(epoch: string | null) {
    this.setMeta('lost', epoch);
  }

  before(id: string): Content | undefined {
    const was = this.query('SELECT at, text FROM versions WHERE node = ?').get(`~${id}`);
    return was && { ...(JSON.parse(was.text as string) as Content), updated: Number(was.at) };
  }

  setBefore(id: string, was: Content | null): void {
    this.query('DELETE FROM versions WHERE node = ?').run(`~${id}`);
    if (!was) return;
    const { text, note, files } = was;
    this.query(`INSERT INTO versions (node, at, text, note) VALUES (?, ?, ?, '')`).run(`~${id}`, was.updated, JSON.stringify({ text, note, files }));
  }

  hasSaid(id: string, text: string, note: string): boolean {
    return this.query('SELECT 1 FROM versions WHERE node = ? AND text = ? AND note = ? LIMIT 1').get(id, text, note) !== undefined;
  }

  /** Whether everything a device has seen is still here, by the epoch and cursor it got from an earlier answer. */
  private remembers(theirs: string, cursor: number, ops: Op[]): boolean {
    const [epoch, start] = theirs.split('.') as [string, string?];
    if (epoch !== this.meta('epoch')) {
      this.transaction(() => goBack(this, epoch, this.lost === null ? this.query('SELECT id FROM nodes').all().map((row) => row.id as string) : [], ops));
      return false;
    }
    if ((start === undefined || start === this.start) && cursor <= this.seq) return true;
    // It ended where the next one began. If the device has seen more than that, this is an earlier copy.
    const next = this.query('SELECT seq FROM starts WHERE n > (SELECT n FROM starts WHERE id = ?) ORDER BY n LIMIT 1').get(start ?? '');
    if (next && cursor <= Number(next.seq)) return true;
    // One that is not known here was after the copy was made. That was put back before the server started this time.
    const end = Number((next ?? this.query('SELECT seq FROM starts WHERE id = ?').get(this.start)!).seq);
    this.transaction(() => {
      // This is not the backup that the owner went back to, but a new loss: the newest state has to win again.
      this.setMeta('went_back', null);
      goBack(this, `${epoch}.${end}`, this.query('SELECT id FROM nodes WHERE seq > ?').all(end).map((row) => row.id as string), ops);
    });
    return false;
  }

  sync(request: Omit<SyncRequest, 'ops'>, ops: Op[], refused: string[]): SyncResponse {
    if (!this.start) {
      const start = randomUUID();
      this.query('INSERT INTO starts (id, seq) VALUES (?, ?)').run(start, this.seq);
      this.start = start;
    }
    const epoch = `${this.meta('epoch')}.${this.start}`;
    if (request.epoch !== null && !this.remembers(request.epoch, request.cursor, ops)) {
      return { epoch, cursor: 0, rows: [], acked: [], refused: [], more: false, reset: true };
    }
    const before = this.seq;
    if (ops.length) {
      this.transaction(() => {
        const now = Date.now();
        for (const op of withoutUnseen(this, ops, request.cursor)) {
          if (this.query('SELECT 1 FROM applied_ops WHERE op = ?').get(op.op)) continue;
          const isWhole = op.t === 'create' && op.again === true;
          const before = (op.t === 'text' || isWhole) && this.get(op.id);
          const previous = this.seq;
          receiveOp(this, op, now);
          if (op.t === 'restore' && !op.fill && this.seq !== previous) {
            this.query('INSERT INTO applied_ops VALUES (?, ?)').run(`restore:${op.op}:${this.seq}`, now);
          }
          if (before) this.keepVersion(before, this.get(op.id)!, op.ts, isWhole);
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

  /** Waits for something newer than `cursor`, but no longer than `later`, and then until nobody has written anything for `quiet`. */
  async settled(cursor: number, later: number, quiet: number, signal: AbortSignal): Promise<void> {
    await this.waitForChange(cursor, later, signal);
    while (!signal.aborted && await this.waitForChange(this.seq, quiet, signal));
  }

  /** Has everybody who waits look again. */
  wake(): void {
    for (const fn of [...this.waiters]) fn();
  }

  /** Times are wall-clock; the device knows its own time zone. */
  reminders(): Reminder[] {
    return remindersAround(this.query(`SELECT data, seq FROM nodes WHERE purged = 0 AND data LIKE '%@20%:%'`).all()
      .map(readRow)
      .filter((n) => n.done === null && !isInTrash(this, n.id))
      .flatMap(remindersIn));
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

  /** No device sends an edit again after a year, and nobody misses what a bullet said before that. */
  clearOld(): void {
    const lastYear = Date.now() - 365 * DAY;
    this.query('DELETE FROM applied_ops WHERE at < ?').run(lastYear);
    this.query(`DELETE FROM versions WHERE at < ? AND node NOT LIKE '~%'`).run(lastYear);
  }

  close(): void {
    this.wake();
    this.sql.close();
  }
}

/** Whether more than a few words of a text were taken out, or most of a short one. */
function isMuchGone(old: string, now: string): boolean {
  let start = 0;
  while (start < old.length && old[start] === now[start]) start++;
  let end = 0;
  while (end < Math.min(old.length, now.length) - start && old.at(-1 - end) === now.at(-1 - end)) end++;
  const gone = old.length - start - end;
  return gone > 20 || (gone > 5 && gone >= old.length / 2);
}

export const FULL = 'The disk of your server is full';
/** Whether there was no room left on the disk, for the database or for another file. */
export const isFull = (error: unknown): boolean => {
  const { code, errcode } = (error ?? {}) as { code?: unknown; errcode?: unknown };
  return errcode === 13 || code === 'ENOSPC' || code === 'EDQUOT';
};

const readRow = (row: Record<string, unknown>): Node => ({ ...(JSON.parse(row.data as string) as Node), seq: Number(row.seq) });
