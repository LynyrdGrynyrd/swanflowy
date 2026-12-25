import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb';
import { DAY, type Change, type Node, type Pending, type Snapshot } from '@swanflowy/core';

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

/** Everything the app keeps on this device, in IndexedDB. */
export class Disk {
  /** Null while there is no connection: browsers drop it when the owner clears the site's data, and now and then just so. */
  private db: IDBPDatabase<Schema> | null = null;
  private connecting: Promise<IDBPDatabase<Schema>> | null = null;
  private last: Promise<unknown> = Promise.resolve();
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
    return disk;
  }

  private connect(): Promise<IDBPDatabase<Schema>> {
    if (this.db) return Promise.resolve(this.db);
    return (this.connecting ??= this.openDatabase().finally(() => (this.connecting = null)));
  }

  private async openDatabase(): Promise<IDBPDatabase<Schema>> {
    const lost = () => {
      if (this.db === db) this.db = null;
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

  /**
   * IndexedDB runs overlapping transactions in the order in which they were opened, so a later state is never overtaken
   * by an earlier one. An edit is handed over completely right away: it is kept even if the page closes the next moment.
   */
  save(change: Change): void {
    if (this.stopped) return;
    if (change.clearRows) this.reupload = true;
    this.write(change);
    if (change.clearRows) void this.reuploadAll();
  }

  private write(change: Change): void {
    if (this.behind || !this.db) return this.catchUp();
    try {
      const tx = this.db.transaction(['nodes', 'ops', 'meta'], 'readwrite', { durability: 'relaxed' });
      heard(tx);
      const [nodes, ops] = [tx.objectStore('nodes'), tx.objectStore('ops')];
      const writes: Promise<unknown>[] = [];
      if (change.clearRows) writes.push(nodes.clear(), tx.objectStore('meta').put(true, 'reupload'));
      for (const id of change.delOps) writes.push(ops.delete(id));
      for (const p of change.putOps) writes.push(ops.put({ ...p, key: p.op.op }));
      if (change.synced) writes.push(this.saveRows(tx, change, change.synced));
      else tx.commit();
      this.last = Promise.all([...writes, tx.done]).catch((error: unknown) => this.failed(error));
    } catch (error) {
      this.failed(error);
    }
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
        const tx = db.transaction(['nodes', 'ops', 'meta'], 'readwrite');
        heard(tx);
        const [nodes, ops, meta] = [tx.objectStore('nodes'), tx.objectStore('ops'), tx.objectStore('meta')];
        const [stored = 0, storedEpoch = null, count] = await Promise.all([
          meta.get('cursor') as Promise<number | undefined>, meta.get('epoch') as Promise<string | undefined>, nodes.count(),
        ]);
        const writes: Promise<unknown>[] = pending.map((p) => ops.put({ ...p, key: p.op.op }));
        if (this.reupload) writes.push(meta.put(true, 'reupload'));
        // Rows are always written together with the cursor, so when that is right they are too.
        if (storedEpoch !== epoch || stored < cursor || count < rows.length) {
          writes.push(nodes.clear(), meta.put(cursor, 'cursor'));
          for (const row of rows) writes.push(nodes.put(row));
          writes.push(epoch === null ? meta.delete('epoch') : meta.put(epoch, 'epoch'));
        }
        await Promise.all([...writes, tx.done]);
      }
      this.behind = false;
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

  private async saveRows(tx: IDBPTransaction<Schema, ('nodes' | 'ops' | 'meta')[], 'readwrite'>, change: Change, synced: NonNullable<Change['synced']>) {
    const [nodes, meta] = [tx.objectStore('nodes'), tx.objectStore('meta')];
    const { from, cursor, epoch } = synced;
    const [stored = 0, storedEpoch] = await Promise.all([meta.get('cursor') as Promise<number | undefined>, meta.get('epoch')]);
    // Another tab may have stored newer rows in the meantime; do not put older ones over them.
    const check = !change.clearRows && storedEpoch === epoch && stored > from;
    // Rows in between never got here. With the cursor where it was they are fetched again next time.
    const gap = !change.clearRows && stored < from;
    if (gap) this.catchUp();
    await Promise.all([
      ...change.putRows.map(async (row) => {
        if (!check || ((await nodes.get(row.id))?.seq ?? 0) <= row.seq) await nodes.put(row);
      }),
      meta.put(gap ? stored : check ? Math.max(stored, cursor) : cursor, 'cursor'),
      meta.put(epoch, 'epoch'),
    ]);
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    return (await (await this.connect()).get('meta', key)) as T | undefined;
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await (await this.connect()).put('meta', value, key);
  }

  /** After signing out: whatever this page still shows must not be written to the device again. */
  stop(): void {
    this.stopped = true;
  }

  async wipe(): Promise<void> {
    await this.last;
    const tx = (await this.connect()).transaction(['nodes', 'ops', 'meta', 'blobs'], 'readwrite');
    await Promise.all([...(['nodes', 'ops', 'meta', 'blobs'] as const).map((s) => tx.objectStore(s).clear()), tx.done]);
  }

  // ---- attachments ----------------------------------------------------------

  async getBlob(hash: string): Promise<Blob | undefined> {
    const hit = await (await this.connect()).get('blobs', hash);
    if (hit && Date.now() - hit.used > DAY) void (await this.connect()).put('blobs', { ...hit, used: Date.now() });
    return hit?.blob;
  }

  async storedBlobs(): Promise<Set<string>> {
    return new Set(await (await this.connect()).getAllKeys('blobs'));
  }

  async putBlob(hash: string, blob: Blob, upload: boolean): Promise<void> {
    const old = await (await this.connect()).get('blobs', hash);
    await (await this.connect()).put('blobs', { hash, blob, upload: upload || old?.upload ? 1 : 0, used: Date.now() });
  }

  async waitingUploads(): Promise<StoredBlob[]> {
    return (await this.connect()).getAllFromIndex('blobs', 'upload', 1);
  }

  async markUploaded(hash: string): Promise<void> {
    const hit = await (await this.connect()).get('blobs', hash);
    if (hit) await (await this.connect()).put('blobs', { ...hit, upload: 0 });
  }

  /** Not together with the rows: this can take long, and edits would have to wait for it. */
  private async reuploadAll(): Promise<void> {
    const tx = (await this.connect()).transaction('blobs', 'readwrite');
    for await (const cursor of tx.store) void cursor.update({ ...cursor.value, upload: 1 });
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
      await (await this.connect()).delete('blobs', b.hash);
      total -= b.size;
    }
  }
}
