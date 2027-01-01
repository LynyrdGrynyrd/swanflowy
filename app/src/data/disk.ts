import { openDB, unwrap, wrap, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb';
import { DAY, forRecovery, newId, writes, type Change, type Node, type Pending, type Snapshot } from '@swanflowy/core';
import { forget, forgetAll, leave, left } from './left.ts';

export interface StoredBlob {
  hash: string;
  blob: Blob;
  /** Still has to be sent to the server. */
  upload: 0 | 1;
  used: number;
}

interface Schema extends DBSchema {
  nodes: { key: string; value: Node };
  ops: { key: string; value: Pending & { key: string } };
  meta: { key: string; value: unknown };
  blobs: { key: string; value: StoredBlob; indexes: { upload: number } };
}

/** When the browser aborts a transaction, a request in it fails first. After that nobody would wait for the end of it. */
const heard = (tx: { done: Promise<void> }) => tx.done.catch(() => {});

type Write = IDBPTransaction<Schema, ('nodes' | 'ops' | 'meta')[], 'readwrite'>;

/** A thrown put must not let the rest of a batch commit, especially the cursor for rows we did not save.
 * Use one transaction promise even for thousands of edits. Keep the original error if a request fails later. */
async function writeBatch(db: IDBPDatabase<Schema>, write: (tx: Write) => void | Promise<void>, options?: IDBTransactionOptions) {
  const tx = db.transaction(['nodes', 'ops', 'meta'], 'readwrite', options);
  heard(tx);
  let cause: DOMException | null = null;
  unwrap(tx).addEventListener('error', ({ target }) => {
    if (target instanceof IDBRequest) cause ??= target.error;
  }, { capture: true });
  try {
    await write(tx);
    await tx.done;
  } catch (error) {
    try { tx.abort(); } catch { /* already finished */ }
    throw cause ?? error;
  }
}

/** Another tab can finish a pull before the writer finishes its own. The journal
 * sees even edits whose tab message has not arrived. Keep the originals it needs. */
async function originals(tx: Write, rows: Node[], saved: number) {
  const candidates = rows.filter((row) => row.purged || row.st.deleted);
  if (!candidates.length || await tx.objectStore('ops').count() <= saved) return;
  const kept = new Map<string, Node>();
  const revived: string[] = [];
  const nodes = tx.objectStore('nodes');
  await Promise.all(candidates.map(async (row) => {
    const before = forRecovery(await nodes.get(row.id), row);
    if (!before) return;
    kept.set(row.id, before);
    if (!row.purged) revived.push(row.id);
  }));
  // A restored row with no local edits is already complete. Do not put it back in Trash on restart.
  if (revived.length) {
    const edited = new Set((await tx.objectStore('ops').getAll()).filter(({ op }) => writes(op)).map(({ op }) => op.id));
    for (const id of revived) if (!edited.has(id)) kept.delete(id);
  }
  return kept.size ? kept : undefined;
}

/** Everything the app keeps on this device, in IndexedDB. */
export class Disk {
  /** Null while there is no connection: browsers drop it when the owner clears the site's data, and now and then just so. */
  private db: IDBPDatabase<Schema> | null = null;
  private connecting: Promise<IDBPDatabase<Schema>> | null = null;
  private last: Promise<unknown> = Promise.resolve();
  /** Edits on their way to the database. */
  private unsaved = new Map<string, Pending>();
  private readonly page = newId();
  /** Those among them that this page left behind the last time, as they were. */
  private kept = new Map<string, Pending>();
  /** Something was not written. After that single changes are no use any more, only everything. */
  private behind = false;
  private again = false;
  private catching = false;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private failures = 0;
  /** The device starts over with a server that may lack the attachments as well. Also stored, in case the app is closed now. */
  private reupload = false;
  private stopped = false;
  onError: (error: unknown) => void = console.error;
  /** Everything is written again after an error. */
  onRecovered: () => void = () => {};
  /** All that this tab knows, for when writing changes one by one did not work. */
  whole: (() => Snapshot) | null = null;

  static async open(): Promise<Disk> {
    const disk = new Disk();
    await disk.connect();
    addEventListener('pagehide', () => disk.leave());
    // A phone can end an app or a tab that is out of sight without another word.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') disk.leave(); });
    return disk;
  }

  private leave(): void {
    if (this.stopped) return;
    // What is gone from there since then, another page has stored or sent. Behind the Back button this one does not hear of it.
    const still = new Set(left().map((p) => p.op.op));
    for (const [id, p] of this.kept) if (this.unsaved.get(id) === p && !still.has(id)) this.unsaved.delete(id);
    if (this.unsaved.size && leave(this.page, [...this.unsaved.values()])) this.kept = new Map(this.unsaved);
  }

  /** The database or the server has these: when this page goes, it need not leave them behind. */
  forget(ids: string[]): void {
    for (const id of ids) this.unsaved.delete(id);
    if (ids.length) forget(ids);
  }

  private connect(): Promise<IDBPDatabase<Schema>> {
    if (this.db) return Promise.resolve(this.db);
    return (this.connecting ??= this.openDatabase().finally(() => (this.connecting = null)));
  }

  private async openDatabase(): Promise<IDBPDatabase<Schema>> {
    const lost = () => {
      if (this.db === db) {
        this.db = null;
        // A read can reconnect before the next edit. The new database may be empty.
        this.behind = true;
      }
    };
    const db = await openDB<Schema>('swanflowy', 1, {
      upgrade(db) {
        db.createObjectStore('nodes', { keyPath: 'id' });
        db.createObjectStore('ops', { keyPath: 'key' });
        db.createObjectStore('meta');
        db.createObjectStore('blobs', { keyPath: 'hash' }).createIndex('upload', 'upload');
      },
      blocking: () => {
        db.close();
        lost();
      },
      terminated: lost,
    });
    return (this.db = db);
  }

  /** Edits another tab had time to save before closing. */
  async journal(): Promise<Pending[]> {
    return (await this.connect()).getAll('ops');
  }

  /** Also of those that a page left behind. */
  async journalKeys(): Promise<string[]> {
    return [...await (await this.connect()).getAllKeys('ops'), ...left().map((p) => p.op.op)];
  }

  /** Only a lagging cursor can have originals this tab has already passed. */
  async beforeHandover(cursor: number, epoch: string | null): Promise<Node[]> {
    const tx = (await this.connect()).transaction(['nodes', 'meta']);
    const meta = tx.objectStore('meta');
    if (await meta.get('epoch') !== epoch || Number(await meta.get('cursor')) >= cursor) return [];
    return tx.objectStore('nodes').getAll();
  }

  async load(): Promise<Snapshot> {
    const tx = (await this.connect()).transaction(['nodes', 'ops', 'meta']);
    const meta = tx.objectStore('meta');
    const [rows, ops, cursor, epoch, reupload] = await Promise.all([
      tx.objectStore('nodes').getAll(), tx.objectStore('ops').getAll(), meta.get('cursor'), meta.get('epoch'), meta.get('reupload'),
    ]);
    // It was closed before it got to that.
    if (reupload) void this.reuploadAll();
    return {
      rows, pending: ops.map(({ n, op, tab }) => ({ n, op, tab })),
      cursor: (cursor as number | undefined) ?? 0, epoch: (epoch as string | undefined) ?? null,
    };
  }

  private async readyForImport() {
    if (!this.db || this.behind) {
      this.catchUp();
      await this.last;
    }
    if (this.stopped) throw new Error('Signed out while importing.');
    if (!this.db || this.behind) throw new Error('Earlier edits are still waiting to be saved. Try importing again later.');
    return this.db;
  }

  /** The outline has not changed yet. An error or cancellation leaves the whole file out, with nothing to retry. */
  async saveImport(entries: Iterable<Pending>, signal: AbortSignal, progress: (queued: number) => void): Promise<void> {
    const db = await this.readyForImport();
    signal.throwIfAborted();
    await writeBatch(db, async (tx) => {
      const ops = unwrap(tx.objectStore('ops'));
      const stop = () => {
        try { tx.abort(); } catch { /* already aborted */ }
      };
      signal.addEventListener('abort', stop);
      window.addEventListener('pagehide', stop);
      try {
        let queued = 0;
        let first: IDBRequest<IDBValidKey> | undefined;
        for (const p of entries) {
          const request = ops.put({ ...p, key: p.op.op });
          first ??= request;
          // Start the next batch while this one is still being written. Yield only to a request in this
          // transaction. A timer would let the browser commit part of the file.
          if (++queued % 250 === 0) {
            await wrap(first);
            first = undefined;
            signal.throwIfAborted();
            if (this.stopped) throw new Error('Signed out while importing.');
            progress(queued);
          }
        }
        if (first) progress(queued);
      } finally {
        signal.removeEventListener('abort', stop);
        window.removeEventListener('pagehide', stop);
      }
    });
  }

  /** A reload can cancel a queued edit even after all its requests have been handed to IndexedDB. */
  get savingEdits(): boolean {
    return !this.stopped && (this.unsaved.size > 0 || this.behind);
  }

  /** Wait for the edits already handed to the disk. A failed batch is still waiting for a retry. */
  async editsSaved(): Promise<boolean> {
    await this.last;
    return !this.behind && !this.stopped;
  }

  /**
   * IndexedDB runs overlapping transactions in the order in which they were opened, so a later state is never overtaken
   * by an earlier one. Hand the edit over before returning, even if the page closes the next moment.
   */
  save(change: Change): void {
    if (this.stopped) return;
    if (change.clearRows) this.reupload = true;
    this.forget(change.delOps);
    // As they are now: more typing changes an edit that was not sent yet.
    const edits = change.putOps.map((p) => ({ ...p }));
    for (const p of edits) this.unsaved.set(p.op.op, p);
    if (this.behind || !this.db) this.catchUp();
    else this.last = writeBatch(this.db, (tx) => {
      const ops = unwrap(tx.objectStore('ops'));
      if (change.clearRows) {
        unwrap(tx.objectStore('nodes')).clear();
        unwrap(tx.objectStore('meta')).put(true, 'reupload');
      }
      for (const id of change.delOps) ops.delete(id);
      for (const p of change.putOps) ops.put({ ...p, key: p.op.op });
      if (change.synced) return this.saveRows(tx, change, change.synced);
      // Hand off a keystroke immediately. With an explicit commit Firefox can keep a
      // partial batch if a later request fails, so let the browser commit batches.
      if (change.putOps.length + change.delOps.length === 1) tx.commit?.();
    }, { durability: 'relaxed' }).then(() => {
      this.forget(edits.filter((p) => this.unsaved.get(p.op.op) === p).map((p) => p.op.op));
    }).catch((error: unknown) => this.failed(error));
    if (change.clearRows) void this.reuploadAll();
  }

  private failed(error: unknown) {
    // A connection that was just lost can be made again without bothering anybody.
    if (this.db) this.onError(error);
    this.catchUp();
  }

  /** Writes everything this tab knows, so that nothing is missing whatever went wrong before. */
  private catchUp(): void {
    this.behind = this.again = true;
    if (this.catching || this.retry || this.stopped) return;
    this.catching = true;
    this.last = (async () => {
      while (this.again) {
        this.again = false;
        const db = await this.connect();
        const { rows, pending, cursor, epoch } = this.whole!();
        await writeBatch(db, async (tx) => {
          const [nodes, ops, meta] = [tx.objectStore('nodes'), unwrap(tx.objectStore('ops')), tx.objectStore('meta')];
          const [stored = 0, storedEpoch = null, count] = await Promise.all([
            meta.get('cursor') as Promise<number | undefined>, meta.get('epoch') as Promise<string | undefined>, nodes.count(),
          ]);
          for (const p of pending) ops.put({ ...p, key: p.op.op });
          if (this.reupload) unwrap(meta).put(true, 'reupload');
          // The cursor may stay behind while another writer needs older copies.
          if (storedEpoch !== epoch || stored < cursor || count < rows.length) {
            const kept = storedEpoch === epoch ? await originals(tx, rows, pending.length) : undefined;
            const store = unwrap(nodes);
            store.clear();
            for (const row of rows) store.put(kept?.get(row.id) ?? row);
            unwrap(meta).put(kept ? stored : cursor, 'cursor');
            if (epoch === null) unwrap(meta).delete('epoch');
            else unwrap(meta).put(epoch, 'epoch');
          }
        });
      }
      this.behind = false;
      this.forget([...this.unsaved.keys()]);
      this.failures = 0;
      this.onRecovered();
    })().catch((error: unknown) => {
      // The browser can drop what is stored at any moment, also this one. The first time it is enough to try again.
      const isFirst = this.failures++ === 0;
      if (!isFirst) this.onError(error);
      this.retry = setTimeout(() => {
        this.retry = undefined;
        this.catchUp();
      }, isFirst ? 0 : 10_000);
    }).finally(() => (this.catching = false));
  }

  private async saveRows(tx: Write, change: Change, synced: NonNullable<Change['synced']>) {
    const [nodes, meta] = [tx.objectStore('nodes'), tx.objectStore('meta')];
    const { from, cursor, epoch } = synced;
    const [stored = 0, storedEpoch] = await Promise.all([meta.get('cursor') as Promise<number | undefined>, meta.get('epoch')]);
    // Another tab may have stored newer rows in the meantime; do not put older ones over them.
    const check = !change.clearRows && storedEpoch === epoch && stored > from;
    // Rows in between never got here. With the cursor where it was they are fetched again next time.
    const gap = !change.clearRows && stored < from;
    if (gap) this.catchUp();
    const kept = await originals(tx, change.putRows, change.putOps.length);
    const store = unwrap(nodes);
    if (check) {
      await Promise.all(change.putRows.map(async (row) => {
        if (((await nodes.get(row.id))?.seq ?? 0) <= row.seq) store.put(kept?.get(row.id) ?? row);
      }));
    } else for (const row of change.putRows) store.put(kept?.get(row.id) ?? row);
    unwrap(meta).put(gap || kept ? stored : check ? Math.max(stored, cursor) : cursor, 'cursor');
    unwrap(meta).put(epoch, 'epoch');
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    return (await (await this.connect()).get('meta', key)) as T | undefined;
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await (await this.connect()).put('meta', value, key);
  }

  /** Read and change a device preference in one transaction, even with several tabs writing. */
  async changeMeta<T>(key: string, change: (was: T | undefined) => T | undefined, afterEdit = false): Promise<void> {
    if (afterEdit) {
      await this.last;
      if (this.behind) throw new Error('The edit is still waiting to be saved.');
    }
    const db = this.db ?? await this.connect();
    if (this.stopped) return;
    const tx = db.transaction('meta', 'readwrite');
    heard(tx);
    const was = await tx.store.get(key) as T | undefined;
    const value = change(was);
    if (value !== was) {
      if (value === undefined) await tx.store.delete(key);
      else await tx.store.put(value, key);
    }
    await tx.done;
  }

  /** After signing out: whatever this page still shows must not be written to the device again. */
  stop(): void {
    this.stopped = true;
  }

  async wipe(): Promise<void> {
    await this.last;
    const tx = (await this.connect()).transaction(['nodes', 'ops', 'meta', 'blobs'], 'readwrite');
    await Promise.all([...(['nodes', 'ops', 'meta', 'blobs'] as const).map((s) => tx.objectStore(s).clear()), tx.done]);
    forgetAll();
  }

  // ---- attachments ----------------------------------------------------------

  async getBlob(hash: string): Promise<Blob | undefined> {
    const db = await this.connect();
    const hit = await db.get('blobs', hash);
    // Recording the last use is optional. Read the upload flag again under the write lock.
    if (hit && Date.now() - hit.used > DAY) {
      try {
        const tx = db.transaction('blobs', 'readwrite');
        heard(tx);
        const current = await tx.store.get(hash);
        if (current) await tx.store.put({ ...current, used: Date.now() });
        await tx.done;
      } catch { /* A full disk should not stop a download or a backup. */ }
    }
    return hit?.blob;
  }

  async storedBlobs(): Promise<Set<string>> {
    return new Set(await (await this.connect()).getAllKeys('blobs'));
  }

  async putBlob(hash: string, blob: Blob, upload: boolean): Promise<void> {
    const db = await this.connect();
    if (this.stopped) return;
    const tx = db.transaction('blobs', 'readwrite');
    heard(tx);
    if (upload || !(await tx.store.get(hash))?.upload) {
      await tx.store.put({ hash, blob, upload: upload ? 1 : 0, used: Date.now() });
    }
    await tx.done;
  }

  /** A restart must find either the whole capture or restore, including the upload queue, or none of it. */
  async saveWithFiles(entries: Iterable<Pending>, files: ReadonlyMap<string, Blob>, check: () => void,
    warning: (was?: Map<string, string>) => Map<string, string> | undefined = (was) => was) {
    const db = await this.readyForImport();
    check();
    const tx = db.transaction(['blobs', 'ops', 'meta'], 'readwrite');
    heard(tx);
    try {
      const blobs = tx.objectStore('blobs');
      for (const [hash, blob] of files) await blobs.put({ hash, blob, upload: 1, used: Date.now() });
      const ops = unwrap(tx.objectStore('ops'));
      for (const p of entries) ops.put({ ...p, key: p.op.op });
      const meta = tx.objectStore('meta');
      const key = 'missingAfterRestore';
      const was = await meta.get(key) as Map<string, string> | undefined;
      const next = warning(was);
      let saved = true;
      if (next !== was) try {
        if (next) await meta.put(next, key);
        else await meta.delete(key);
      } catch (error) {
        // A synchronous quota error can leave the warning in memory. A request failure aborts the whole transaction.
        if (!(error instanceof DOMException) || error.name !== 'QuotaExceededError') throw error;
        saved = false;
      }
      if (this.stopped) throw new Error('Signed out while importing.');
      check();
      await tx.done;
      return saved;
    } catch (error) {
      try { tx.abort(); } catch { /* already finished */ }
      throw error;
    }
  }

  // Closing a tab can abort these reads after any sync. idb's read shortcuts
  // observe only the request, leaving the transaction's rejection unhandled.
  async uploadCount(): Promise<number> {
    const tx = (await this.connect()).transaction('blobs');
    const [count] = await Promise.all([tx.store.index('upload').count(1), tx.done]);
    return count;
  }

  async waitingUploads(): Promise<string[]> {
    const tx = (await this.connect()).transaction('blobs');
    const [keys] = await Promise.all([tx.store.index('upload').getAllKeys(1), tx.done]);
    return keys;
  }

  async waitingFile(hash: string): Promise<Blob | undefined> {
    const tx = (await this.connect()).transaction('blobs');
    const [hit] = await Promise.all([tx.store.get(hash), tx.done]);
    return hit?.upload ? hit.blob : undefined;
  }

  async markUploaded(hash: string, epoch: string | null): Promise<void> {
    // A reply from before a restore says nothing about the files on the new server.
    const tx = (await this.connect()).transaction(['blobs', 'meta'], 'readwrite');
    heard(tx);
    const blobs = tx.objectStore('blobs');
    const [hit, server] = await Promise.all([blobs.get(hash), tx.objectStore('meta').get('epoch')]);
    if (hit?.upload && (server ?? null) === epoch) await blobs.put({ ...hit, upload: 0 });
    await tx.done;
  }

  /** Not together with the rows: this can take long, and edits would have to wait for it. */
  private async reuploadAll(): Promise<void> {
    const tx = (await this.connect()).transaction('blobs', 'readwrite');
    for await (const cursor of tx.store) {
      // A pending file may still be streaming to the old server. Leave its blob in place.
      if (!cursor.value.upload) void cursor.update({ ...cursor.value, upload: 1 });
    }
    await tx.done;
    await this.last;
    this.reupload = false;
    await this.setMeta('reupload', undefined);
  }

  /** Drops the longest unused downloads when they take up more than 500 MB. Files that only exist here are never dropped. */
  async trimBlobs(): Promise<void> {
    const found: { hash: string; size: number; used: number }[] = [];
    let total = 0;
    for await (const { value: v } of (await this.connect()).transaction('blobs').store) {
      total += v.blob.size;
      if (!v.upload) found.push({ hash: v.hash, size: v.blob.size, used: v.used });
    }
    for (const b of found.sort((x, y) => x.used - y.used)) {
      if (total <= 500 * 1024 * 1024) return;
      // Another tab may have put this file back in the upload queue since the scan.
      const tx = (await this.connect()).transaction('blobs', 'readwrite');
      heard(tx);
      const current = await tx.store.get(b.hash);
      if (current && !current.upload && current.used === b.used) {
        await tx.store.delete(b.hash);
        total -= b.size;
      }
      await tx.done;
    }
  }
}
