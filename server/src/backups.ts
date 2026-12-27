import { createHash, randomUUID } from 'node:crypto';
import {
  chownSync, constants, copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, rmSync, statfsSync, statSync, writeFileSync, type BigIntStats, type Dirent,
} from 'node:fs';
import { access, mkdir, readdir, rename, rm, stat, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { DAY, formatDate, isId, readFileRef, type BackupStatus } from '@swanflowy/core';
import { Agents } from './agents.ts';
import { Auth } from './auth.ts';
import { goOnFrom, isFull, makeTables, type Database } from './db.ts';
import { Desk } from './desk.ts';
import { Files, flush, putInPlace } from './files.ts';

const HOUR = 3_600_000;
/** With less room than this, it is time to say so: for many nights and photos it is still enough. */
const LITTLE = 1e9;

class DamagedCopy extends Error {}

/** Makes the nightly backup and, when there is a second folder, keeps a copy of everything there. */
export class Backups {
  private db: Database;
  private second: string | null;
  private made: number | null = null;
  private copied: number | null = null;
  private failed: { made?: string; second?: string } = {};
  private copying = false;
  private verified = new Map<string, { stamp: string; at: number }>();
  // A failed repair can report an unrelated disk error. Remember bad copies until the right bytes are in place.
  private damaged = new Set<string>();
  private readonly started = Date.now();
  private timer: NodeJS.Timeout | undefined;

  constructor(db: Database, second: string | null) {
    this.db = db;
    this.second = second;
  }

  /** Now, and then every hour; most of the time there is little to do. */
  start(): void {
    void this.run();
    this.timer = setInterval(() => void this.run(), HOUR);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  async run(): Promise<void> {
    this.failed.made = undefined;
    try {
      if (makeBackup(this.db)) cleanUp(this.db);
      this.made = Date.now();
    } catch (error) {
      console.error('The nightly backup failed:', error);
      this.failed.made = reason(error);
    }
    // A disk that does not answer any more only holds up what goes there.
    if (!this.second || this.copying) return;
    this.copying = true;
    try {
      await this.copy();
      this.copied = Date.now();
      this.failed.second = undefined;
    } catch (error) {
      console.error(`Copying the backups to ${this.second} failed:`, error);
      // A known bad copy needs attention even if the last run succeeded an hour ago.
      if (error instanceof DamagedCopy) this.copied = null;
      this.failed.second = reason(error);
    }
    this.copying = false;
  }

  /** Attachments have an expected hash. For snapshots compare both files and keep both on any disagreement. */
  private async verifiedCopy(file: string, name: string, original?: string): Promise<boolean> {
    const copy = await stat(file, { bigint: true });
    let stamp = stampOf(copy);
    if (original) {
      const source = await stat(original, { bigint: true });
      if (sameFile(source, copy)) throw new DamagedCopy(`Both paths lead to the same file, ${name}. Check both disks.`);
      if (source.size !== copy.size) throw new DamagedCopy(`The two copies of ${name} differ in size. Check both disks.`);
      stamp += '/' + stampOf(source);
    }
    // Recheck the bytes once a week even if neither file's dates have changed.
    const last = this.verified.get(name);
    const at = Date.now();
    if (last?.stamp === stamp && at >= last.at && at - last.at < 7 * DAY) return true;
    this.verified.delete(name);
    if (await hashOf(file) !== (original ? await hashOf(original) : name)) {
      if (original) throw new DamagedCopy(`The two copies of ${name} differ. Check both disks.`);
      this.damaged.add(name);
      return false;
    }
    this.damaged.delete(name);
    this.verified.set(name, { stamp, at });
    return true;
  }

  status(): BackupStatus {
    const isMissing = (at: number | null, why?: string) => (at === null && why !== undefined) || Date.now() - (at ?? this.started) > 26 * HOUR;
    const room = roomAt(this.db.dir);
    const hash = this.damaged.values().next().value;
    const copied = hash ? null : this.copied;
    const damage = hash && `Attachment ${hash} is damaged.`;
    const failure = damage && !this.failed.second?.startsWith(damage)
      ? `${damage} ${this.failed.second ?? 'Repair pending.'}` : this.failed.second;
    const problem = isMissing(this.made, this.failed.made) ? `The server cannot make backups: ${this.failed.made ?? 'the last one is more than a day old'}`
      : this.second && isMissing(copied, failure) ? `The copy of your backups in the second folder fails: ${failure ?? 'it was not finished for more than a day. Does that disk still answer?'}`
      : room < LITTLE ? `The disk of your server is almost full: ${Math.floor(room / 1e6)} MB left. Once it is full, nothing can be saved or backed up there.`
      : null;
    return { made: this.made, second: this.second ? { copied } : null, problem };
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
    // One file that can't be read must not keep the others here. That happens just when this disk begins to fail.
    let failed: unknown;
    const names = (entries: Dirent[]) => entries.filter((e) => e.isFile() && !e.name.endsWith('.partial')).map((e) => e.name);
    const copyMissing = async (folder: string, attachments: boolean) => {
      const [source, target] = [join(this.db.dir, folder), join(to, folder)];
      await mkdir(target, { recursive: true });
      // Check the actual folders on every run. A link or a mount can change after a good copy.
      if (sameFile(await stat(source, { bigint: true }), await stat(target, { bigint: true }))) {
        throw new DamagedCopy('Both paths lead to the same folder. Set BACKUP_FOLDER to a folder on another disk.');
      }
      const there = new Set(names(await readdir(target, { withFileTypes: true })));
      for (const name of names(await readdir(source, { withFileTypes: true }))) {
        const [file, copy] = [join(source, name), join(target, name)];
        if (attachments ? !/^[0-9a-f]{64}$/.test(name) : !nameOf(name)) continue;
        // A manual backup and the hourly one can run together.
        const partial = `${copy}.${randomUUID()}.partial`;
        try {
          if (there.has(name) && await this.verifiedCopy(copy, name, attachments ? undefined : file)) continue;
          // Nothing here waits for that disk: when it hangs, the server would stand still. Without a flush of the folder a power cut may
          // take the new name away again. Then it is missing, and copied the next time.
          await pipeline(createReadStream(file), createWriteStream(partial, { flush: true }));
          if (!(await isAsLarge(partial, file))) throw new DamagedCopy(`${name} was not copied completely`);
          // Check what actually made it to disk before replacing anything, even when the sizes match.
          if (await hashOf(partial) !== (attachments ? name : await hashOf(file))) {
            throw new DamagedCopy(attachments ? `Attachment ${name} is damaged. Check both disks.` : `${name} was not copied correctly. Check both disks.`);
          }
          await rename(partial, copy);
          if (attachments) this.damaged.delete(name);
        } catch (error) {
          await rm(partial, { force: true }).catch(() => {});
          if (isFull(error)) throw error;
          if (!failed || error instanceof DamagedCopy) failed = error;
        }
      }
    };
    try {
      // The words come first.
      await copyMissing('backups', false);
      for (const folder of new Files(this.db.dir).folders()) {
        await copyMissing(join('files', folder), true);
      }
    } catch (error) {
      // An inaccessible folder or a full disk must not hide known damage until tomorrow.
      throw failed instanceof DamagedCopy ? failed : error;
    }
    // Never discard a possible recovery copy during a failed run.
    if (failed) throw failed;
    const there = await readdir(join(to, 'backups'));
    for (const name of staleBackups(there)) {
      await unlink(join(to, 'backups', name));
      this.verified.delete(name);
    }
  }
}

const sameFile = (a: BigIntStats, b: BigIntStats) => a.dev === b.dev && a.ino === b.ino;
const stampOf = ({ dev, ino, size, mtimeNs, ctimeNs }: BigIntStats) => `${dev}:${ino}:${size}:${mtimeNs}:${ctimeNs}`;
const isAsLarge = async (one: string, other: string) => (await stat(one)).size === (await stat(other)).size;
async function hashOf(file: string): Promise<string> {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file)) digest.update(chunk as Buffer);
  return digest.digest('hex');
}

const reason = (error: unknown) => (isFull(error) ? 'its disk is full' : error instanceof Error ? error.message : String(error));

/** How many bytes there is room for. Where that can't be told, nobody has to be warned. */
function roomAt(dir: string): number {
  try {
    const { blocks, bavail, bsize } = statfsSync(dir);
    return blocks ? bavail * bsize : Infinity;
  } catch {
    return Infinity;
  }
}

/** "2026-12-25" for "swanflowy-2026-12-25.db", and nothing for other files. One made by hand has a longer name. */
const nameOf = (file: string) => file.match(/^swanflowy-(.*)\.(?:db|opml)$/)?.[1];
/** The same, but only for one that was made by itself. */
const dayOf = (file: string) => nameOf(file)?.match(/^\d{4}-\d{2}-\d{2}$/)?.[0];
const folderOf = (dir: string) => {
  const folder = join(dir, 'backups');
  mkdirSync(folder, { recursive: true });
  return folder;
};

/** What SQLite puts next to a database. Left there, it would be taken for a part of the next one with that name. */
const NEXT_TO_IT = ['-journal', '-wal', '-shm'];
const discard = (file: string) => { for (const end of ['', ...NEXT_TO_IT]) rmSync(file + end, { force: true }); };

/** Writes today's backup unless it exists. Returns its path, or null when there was nothing to do. */
export function makeBackup(db: Database, name = formatDate(new Date())): string | null {
  const file = join(folderOf(db.dir), `swanflowy-${name}.db`);
  if (existsSync(file)) return null;
  // Write under another name first, so a half-written file is never mistaken for a backup.
  const partial = `${file}.partial`;
  discard(partial);
  try {
    const before = extentOf(db.sql);
    db.sql.prepare('VACUUM INTO ?').run(partial);
    checkBackup(partial, before);
    putInPlace(partial, file);
  } catch (error) {
    discard(partial);
    throw error;
  }
  // Only to read without Swanflowy. If this one fails, the backup is there.
  const readable = file.replace(/\.db$/, '.opml');
  try {
    writeFileSync(readable, db.toOpml());
  } catch (error) {
    rmSync(readable, { force: true });
    console.error(`${file} is made, but not the .opml that goes with it:`, reason(error));
  }
  return file;
}

/** How many bullets there are, and the number of the last edit. Neither ever gets smaller, also when a server goes on meanwhile. */
const extentOf = (sql: DatabaseSync) => sql.prepare('SELECT COUNT(*) AS bullets, COALESCE(MAX(seq), 0) AS edits FROM nodes').get() as { bullets: number; edits: number };

/** Opens a backup: it has to be whole, and to have everything that was there before it was written. */
function checkBackup(file: string, before?: ReturnType<typeof extentOf>): void {
  const sql = new DatabaseSync(file, { readOnly: true });
  try {
    checkDatabase(sql, before);
  } finally {
    sql.close();
  }
}

function checkDatabase(sql: DatabaseSync, before = { bullets: 0, edits: 0 }): void {
  // Reads all of it, in half the time that writing it took. `integrity_check` takes four times as long, only to compare
  // the indexes with the tables that they were made from a moment ago.
  const { quick_check: found } = sql.prepare('PRAGMA quick_check(1)').get()!;
  if (found !== 'ok') throw new Error('the new one is damaged', { cause: found });
  const { bullets, edits } = extentOf(sql);
  if (bullets < before.bullets || edits < before.edits) throw new Error(`the new one is not complete (${bullets} of ${before.bullets} bullets)`);
}

/** A standalone backup has its own files folder on the same disk. Never use the running server's copy to fill a gap. */
export async function checkSnapshot(file: string): Promise<number> {
  if (basename(dirname(file)) !== 'backups' || !file.endsWith('.db')) throw new Error('Choose a .db file in the backups folder.');
  const files = join(dirname(dirname(file)), 'files');
  const attachments = new Map<string, { size: number; bullets: Set<string> }>();
  try {
    // An immutable snapshot can be opened even on a read-only disk, without SQLite making any files beside it.
    if (NEXT_TO_IT.some((end) => existsSync(file + end))) throw new Error('This database is in use.');
    const sql = new DatabaseSync(pathToFileURL(file).href + '?immutable=1', { readOnly: true });
    try {
      checkDatabase(sql);
      if (!sql.prepare("SELECT 1 FROM meta WHERE key = 'epoch'").get()) throw new Error('Missing server identity');
      for (const row of sql.prepare('SELECT id, data FROM nodes WHERE purged = 0').iterate()) {
        // Include the trash. A restored bullet needs its files too.
        const refs = JSON.parse(String(row.data)).files;
        if (!isId(row.id) || !Array.isArray(refs)) throw new Error('Bad bullet or attachment list');
        for (const ref of refs) {
          const f = readFileRef(ref);
          if (!f) throw new Error('Bad attachment reference');
          const found = attachments.get(f.hash);
          if (found && found.size !== f.size) throw new Error('Conflicting attachment sizes');
          if (found) found.bullets.add(row.id);
          else attachments.set(f.hash, { size: f.size, bullets: new Set([row.id]) });
        }
      }
    } finally {
      sql.close();
    }
  } catch (error) {
    throw new Error(`${file} is damaged, unreadable or not a standalone Swanflowy backup.`, { cause: error });
  }
  const problems: string[] = [];
  for (const [hash, { size, bullets }] of attachments) {
    const path = join(files, hash.slice(0, 2), hash);
    try {
      if ((await stat(path)).size === size && await hashOf(path) === hash) continue;
      problems.push(`Damaged attachment: ${path}`);
    } catch (error) {
      problems.push(`Cannot read attachment ${path}: ${reason(error)}`);
    }
    problems.push(`  Bullet IDs: ${[...bullets].join(', ')}`);
  }
  if (problems.length) throw new Error(problems.join('\n'));
  return attachments.size;
}

/** Once a day, after the backup: everything that keeps something for a time clears out what is older. */
function cleanUp(db: Database): void {
  // By a clock that is years ahead, everything is old. So after a gap this waits for two weeks of backups: until then
  // somebody sees it.
  const today = formatDate(new Date());
  const days = backupDays(readdirSync(folderOf(db.dir))).filter((day) => day < today).slice(-14);
  if ([...days, today].some((day, i, all) => Date.parse(day) - Date.parse(all[i - 1] ?? day) > 60 * DAY)) return;
  pruneBackups(db.dir);
  new Files(db.dir).prune(db.filesInUse());
  for (const part of [db, new Auth(db), new Agents(db), new Desk(db)]) part.clearOld();
}

/** Keeps the last 14 daily backups, and the first one of each of the last 12 months. */
export function pruneBackups(dir: string): void {
  const folder = folderOf(dir);
  for (const name of staleBackups(readdirSync(folder))) rmSync(join(folder, name), { force: true });
}

/** The days of which there are backups. */
const backupDays = (files: string[]) => [...new Set(files.flatMap((f) => dayOf(f) ?? []))].sort();

/** Which files in a folder of backups have had their time. */
function staleBackups(files: string[]): string[] {
  const days = backupDays(files);
  const firsts = new Map<string, string>();
  for (const day of days) if (!firsts.has(day.slice(0, 7))) firsts.set(day.slice(0, 7), day);
  const keep = new Set([...days.slice(-14), ...[...firsts.values()].slice(-12)]);
  return files.filter((f) => dayOf(f) && !keep.has(dayOf(f)!));
}

/** The last few of all that there are, the newest first, for somebody who has to choose one. */
export function newestBackups(dir: string): string[] {
  const folder = folderOf(dir);
  return readdirSync(folder).filter((f) => f.endsWith('.db')).map((f) => join(folder, f))
    .map((file) => ({ file, at: statSync(file).mtimeMs })).sort((a, b) => b.at - a.at).slice(0, 5).map(({ file }) => file);
}

/**
 * Puts a backup in place of the database. The server must not be running.
 * With `keepNewer` the devices bring everything up to date again, as is right
 * after a broken disk. Otherwise the outline stays as it was in the backup.
 * Returns where the database is kept that was there before, and whether it was too damaged to say who may get in.
 */
export function restoreBackup(dir: string, backup: string, keepNewer = false): { aside: string | null; wasDamaged: boolean } {
  try {
    checkBackup(backup);
  } catch (error) {
    throw new Error(`${backup} is damaged, or not a backup. Take another one. Nothing was changed.`, { cause: error });
  }
  const live = join(dir, 'swanflowy.db');
  const existed = existsSync(live);
  const aside = join(folderOf(dir), `before-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  // Both are made under another name. When this is cut short, everything is as before: in a database that is half done, devices
  // that were signed out could get in again, and the old password would count.
  const partials = [join(folderOf(dir), 'before-restore.db.partial'), `${live}.new`] as const;
  const [asidePartial, fresh] = partials;
  partials.forEach(discard);
  let isReadable = false;
  try {
    isReadable = existed && copyAside(live, asidePartial);
    if (existed) putInPlace(asidePartial, aside);
    copyWhole(backup, fresh);
    if (process.getuid?.() === 0) {
      // The server may run as somebody else, who has to be able to write to it. Some network folders have one owner for all, and allow no other.
      const [{ uid, gid }, is] = [statSync(existed ? live : dir), statSync(fresh)];
      if (uid !== is.uid || gid !== is.gid) chownSync(fresh, uid, gid);
    }
    const db = new DatabaseSync(fresh);
    try {
      // Nothing of it may be in a second file, which would stay behind.
      db.exec('PRAGMA journal_mode = DELETE');
      goOnFrom(db, keepNewer, isReadable ? aside : null);
    } finally {
      db.close();
    }
    for (const end of NEXT_TO_IT) rmSync(live + end, { force: true });
    flush(dir);
    putInPlace(fresh, live);
  } catch (error) {
    [...partials, aside].forEach(discard);
    if (isFull(error)) throw new Error('There is not enough room on the disk. Nothing was changed.', { cause: error });
    throw error;
  }
  return { aside: existed ? aside : null, wasDamaged: existed && !isReadable };
}

/** Not only the file: when somebody takes the database out of a copy of the folder, its newest words may be in the -wal next to it. */
function copyWhole(backup: string, to: string): void {
  const sql = new DatabaseSync(backup, { readOnly: true });
  try {
    sql.prepare('VACUUM INTO ?').run(to);
  } finally {
    sql.close();
  }
}

/** Copies the database as it is before it is replaced. Returns whether it could be read. */
function copyAside(live: string, to: string): boolean {
  const old = new DatabaseSync(live);
  try {
    // This only works when nobody else has it open. A running server would go on writing to what is replaced.
    old.exec('PRAGMA journal_mode = DELETE');
  } catch (error) {
    if (error instanceof Error && /locked|busy/i.test(error.message)) {
      old.close();
      throw new Error('The server is still running. Stop it first, with "docker compose stop". Nothing was changed.');
    }
  }
  let isReadable = true;
  try {
    makeTables(old);
    old.prepare('VACUUM INTO ?').run(to);
  } catch (error) {
    if (isFull(error)) throw error;
    // It is damaged, which may be why somebody restores. Keep it as it is, and go on without it.
    isReadable = false;
  } finally {
    old.close();
  }
  if (!isReadable) copyFileSync(live, to);
  return isReadable;
}
