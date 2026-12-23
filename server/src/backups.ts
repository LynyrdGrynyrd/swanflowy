import { constants, type Dirent } from 'node:fs';
import { access, copyFile, mkdir, readdir, rename, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { staleBackups, type Database } from './db.ts';

export interface BackupStatus {
  /** When the last one was made on the server itself. */
  made: number | null;
  /** The second place, and when it last had everything. */
  second: { copied: number | null } | null;
  /** What the owner has to look at; null when all is well. */
  problem: string | null;
}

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
      this.db.upkeep();
      this.made = Date.now();
    } catch (error) {
      console.error('The nightly backup failed:', error);
      this.failed.made = reason(error);
    }
    if (this.second) {
      try {
        await this.copyTo(this.second);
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
   * Copies what is missing there. Old backups go after the same time as here, but attachments are never removed:
   * when this disk loses its files, the copy must not follow.
   */
  private async copyTo(to: string): Promise<void> {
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
    for (const sub of await readdir(join(this.db.dir, 'files'), { withFileTypes: true })) {
      if (sub.isDirectory()) await copyMissing(join('files', sub.name), () => true);
    }
    await copyMissing('backups', (name) => /^swanflowy-.*\.(db|opml)$/.test(name));
    const there = await readdir(join(to, 'backups'));
    for (const name of staleBackups(there)) await unlink(join(to, 'backups', name));
  }
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));
