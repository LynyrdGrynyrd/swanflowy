import { randomUUID } from 'node:crypto';
import { constants, copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync, type Dirent } from 'node:fs';
import { access, copyFile, mkdir, readdir, rename, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DAY, formatDate, type BackupStatus } from '@swanflowy/core';
import { Agents } from './agents.ts';
import { Auth } from './auth.ts';
import { ACCESS, makeTables, type Database } from './db.ts';
import { Desk } from './desk.ts';
import { Files, flush } from './files.ts';

const HOUR = 3_600_000;

/** Makes the nightly backup and, when there is a second folder, keeps a copy of everything there. */
export class Backups {
  private db: Database;
  private second: string | null;
  private made: number | null = null;
  private copied: number | null = null;
  private failed: { made?: string; second?: string } = {};
  private running = false;
  private readonly started = Date.now();

  constructor(db: Database, second: string | null) {
    this.db = db;
    this.second = second;
  }

  /** Called every hour; most of the time there is little to do. */
  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.failed = {};
    try {
      if (makeBackup(this.db)) cleanUp(this.db);
      this.made = Date.now();
    } catch (error) {
      console.error('The nightly backup failed:', error);
      this.failed.made = reason(error);
    }
    if (this.second) {
      try {
        await this.copy();
        this.copied = Date.now();
      } catch (error) {
        console.error(`Copying the backups to ${this.second} failed:`, error);
        this.failed.second = reason(error);
      }
    }
    this.running = false;
  }

  status(): BackupStatus {
    const old = (at: number | null) => Date.now() - (at ?? this.started) > 26 * HOUR;
    const problem = this.failed.made && (this.made === null || old(this.made)) ? `The server cannot make backups: ${this.failed.made}`
      : this.failed.second && (this.copied === null || old(this.copied)) ? `The copy of your backups in the second folder fails: ${this.failed.second}`
      : null;
    return { made: this.made, second: this.second ? { copied: this.copied } : null, problem };
  }

  /**
   * Copies what is missing in the second folder, if there is one. Old backups go after the same time as here, but attachments are never removed:
   * when this disk loses its files, the copy must not follow.
   */
  async copy(): Promise<void> {
    const to = this.second;
    if (!to) return;
    // A disk that is not mounted must not look like an empty folder that can be filled.
    await access(to, constants.W_OK);
    const names = (entries: Dirent[]) => entries.filter((e) => e.isFile() && !e.name.endsWith('.partial')).map((e) => e.name);
    const copyMissing = async (folder: string, wanted: (name: string) => boolean) => {
      const [source, target] = [join(this.db.dir, folder), join(to, folder)];
      await mkdir(target, { recursive: true });
      const there = new Set(names(await readdir(target, { withFileTypes: true })));
      for (const name of names(await readdir(source, { withFileTypes: true }))) {
        if (there.has(name) || !wanted(name)) continue;
        const partial = join(target, `${name}.partial`);
        await copyFile(join(source, name), partial);
        if ((await stat(partial)).size !== (await stat(join(source, name))).size) throw new Error(`${name} was not copied completely`);
        await rename(partial, join(target, name));
      }
    };
    for (const folder of new Files(this.db.dir).folders()) await copyMissing(join('files', folder), () => true);
    await copyMissing('backups', (name) => nameOf(name) !== undefined);
    const there = await readdir(join(to, 'backups'));
    for (const name of staleBackups(there)) await unlink(join(to, 'backups', name));
  }
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** "2026-12-25" for "swanflowy-2026-12-25.db", and nothing for other files. One made by hand has a longer name. */
const nameOf = (file: string) => file.match(/^swanflowy-(.*)\.(?:db|opml)$/)?.[1];
/** The same, but only for one that was made by itself. */
const dayOf = (file: string) => nameOf(file)?.match(/^\d{4}-\d{2}-\d{2}$/)?.[0];
const folderOf = (dir: string) => {
  const folder = join(dir, 'backups');
  mkdirSync(folder, { recursive: true });
  return folder;
};

/** Writes today's backup unless it exists. Returns its path, or null when there was nothing to do. */
export function makeBackup(db: Database, name = formatDate(new Date())): string | null {
  const file = join(folderOf(db.dir), `swanflowy-${name}.db`);
  if (existsSync(file)) return null;
  // Write under another name first, so a half-written file is never mistaken for a backup.
  const partial = `${file}.partial`;
  rmSync(partial, { force: true });
  try {
    const before = extentOf(db.sql);
    db.sql.prepare('VACUUM INTO ?').run(partial);
    checkBackup(partial, before);
    flush(partial);
    renameSync(partial, file);
    flush(folderOf(db.dir));
    // Only to read without Swanflowy. If this one fails, the backup is there.
    writeFileSync(file.replace(/\.db$/, '.opml'), db.toOpml());
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
  return file;
}

/** How many bullets there are, and the number of the last edit. Neither ever gets smaller, also when a server goes on meanwhile. */
const extentOf = (sql: DatabaseSync) => sql.prepare('SELECT COUNT(*) AS bullets, COALESCE(MAX(seq), 0) AS edits FROM nodes').get() as { bullets: number; edits: number };

/** Opens a backup: it has to be whole, and to have everything that was there before it was written. */
function checkBackup(file: string, before = { bullets: 0, edits: 0 }): void {
  const sql = new DatabaseSync(file, { readOnly: true });
  try {
    // Reads all of it, in half the time that writing it took. `integrity_check` takes four times as long, only to compare
    // the indexes with the tables that they were made from a moment ago.
    const { quick_check: found } = sql.prepare('PRAGMA quick_check(1)').get()!;
    if (found !== 'ok') throw new Error('the new one is damaged', { cause: found });
    const { bullets, edits } = extentOf(sql);
    if (bullets < before.bullets || edits < before.edits) throw new Error(`the new one is not complete (${bullets} of ${before.bullets} bullets)`);
  } finally {
    sql.close();
  }
}

/** Once a day, after the backup: everything that keeps something for a time clears out what is older. */
function cleanUp(db: Database): void {
  // By a clock that is years ahead, everything is old. So when the last backup was long ago, this can wait for the next one.
  const last = readdirSync(folderOf(db.dir)).flatMap((f) => dayOf(f) ?? []).sort().findLast((day) => day < formatDate(new Date()));
  if (last && Date.now() - Date.parse(last) > 60 * DAY) return;
  pruneBackups(db.dir);
  new Files(db.dir).prune(db.filesInUse());
  for (const part of [db, new Auth(db), new Agents(db), new Desk(db)]) part.clearOld();
}

/** Keeps the last 14 daily backups, and the first one of each of the last 12 months. */
export function pruneBackups(dir: string): void {
  const folder = folderOf(dir);
  for (const name of staleBackups(readdirSync(folder))) rmSync(join(folder, name), { force: true });
}

/** Which files in a folder of backups have had their time. */
function staleBackups(files: string[]): string[] {
  const days = [...new Set(files.flatMap((f) => dayOf(f) ?? []))].sort();
  const firsts = new Map<string, string>();
  for (const day of days) if (!firsts.has(day.slice(0, 7))) firsts.set(day.slice(0, 7), day);
  const keep = new Set([...days.slice(-14), ...[...firsts.values()].slice(-12)]);
  return files.filter((f) => dayOf(f) && !keep.has(dayOf(f)!));
}

/**
 * Puts a backup in place of the database. The server must not be running.
 * With `keepNewer` the devices bring everything up to date again, as is right
 * after a broken disk. Otherwise the outline stays as it was in the backup.
 */
export function restoreBackup(dir: string, backup: string, keepNewer = false): string | null {
  try {
    checkBackup(backup);
  } catch (error) {
    throw new Error(`${backup} is damaged, or not a backup. Take another one. Nothing was changed.`, { cause: error });
  }
  const live = join(dir, 'swanflowy.db');
  const aside = join(folderOf(dir), `before-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  const existed = existsSync(live);
  let replaced = existed;
  if (existed) {
    const old = new DatabaseSync(live);
    try {
      // This only works when nobody else has it open. A running server would go on writing to what is replaced below.
      old.exec('PRAGMA journal_mode = DELETE');
    } catch (error) {
      if (error instanceof Error && /locked|busy/i.test(error.message)) {
        old.close();
        throw new Error('The server is still running. Stop it first, with "docker compose stop". Nothing was changed.');
      }
    }
    try {
      makeTables(old);
      old.prepare('VACUUM INTO ?').run(aside);
    } catch {
      // It is damaged, which may be why somebody restores. Keep it as it is, and go on without it.
      replaced = false;
    }
    old.close();
    if (!replaced) copyFileSync(live, aside);
  }
  flush(aside);
  flush(folderOf(dir));
  for (const suffix of ['-wal', '-shm']) rmSync(live + suffix, { force: true });
  copyFileSync(backup, live);
  const db = new DatabaseSync(live);
  makeTables(db);
  // A new identity tells every device to compare notes with the server from scratch. Those with the old one went on from here.
  db.exec(`
    DELETE FROM meta WHERE key IN ('went_back', 'lost');
    INSERT INTO meta SELECT 'lost', value FROM meta WHERE key = 'epoch';
    DELETE FROM versions WHERE node LIKE '~%';
  `);
  db.prepare(`UPDATE meta SET value = ? WHERE key = 'epoch'`).run(randomUUID());
  if (!keepNewer) db.prepare(`INSERT INTO meta VALUES ('went_back', '1')`).run();
  if (replaced) {
    // The outline goes back in time, but not who may get in: a device, passkey or agent that was removed since has to stay out,
    // and the others go on.
    db.prepare('ATTACH ? AS replaced').run(aside);
    for (const table of ACCESS.tables) db.exec(`DELETE FROM main.${table}; INSERT INTO main.${table} SELECT * FROM replaced.${table}`);
    const keys = `key IN ('${ACCESS.keys.join("', '")}')`;
    db.exec(`DELETE FROM main.meta WHERE ${keys}; INSERT INTO main.meta SELECT * FROM replaced.meta WHERE ${keys}`);
  }
  db.close();
  flush(live);
  flush(dir);
  return existed ? aside : null;
}
