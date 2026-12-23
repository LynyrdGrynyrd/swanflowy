import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb';
import type { Change, Node, Pending, Snapshot } from '@swanflowy/core';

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

/** Everything the app keeps on this device, in IndexedDB. */
export class Disk {
  private db: IDBPDatabase<Schema>;
  private last: Promise<unknown> = Promise.resolve();
  onError: (error: unknown) => void = console.error;

  private constructor(db: IDBPDatabase<Schema>) {
    this.db = db;
  }

  static async open(): Promise<Disk> {
    const db = await openDB<Schema>('swanflowy', 1, {
      upgrade(db) {
        db.createObjectStore('nodes', { keyPath: 'id' });
        db.createObjectStore('ops', { keyPath: 'key' });
        db.createObjectStore('meta');
        db.createObjectStore('blobs', { keyPath: 'hash' }).createIndex('upload', 'upload');
      },
      blocking: () => db.close(),
    });
    return new Disk(db);
  }

  async load(): Promise<Snapshot> {
    const tx = this.db.transaction(['nodes', 'ops', 'meta']);
    const [rows, ops, cursor, epoch] = await Promise.all([
      tx.objectStore('nodes').getAll(), tx.objectStore('ops').getAll(),
      tx.objectStore('meta').get('cursor'), tx.objectStore('meta').get('epoch'),
    ]);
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
    const tx = this.db.transaction(['nodes', 'ops', 'meta'], 'readwrite', { durability: 'relaxed' });
    const [nodes, ops] = [tx.objectStore('nodes'), tx.objectStore('ops')];
    const writes: Promise<unknown>[] = [];
    if (change.clearRows) writes.push(nodes.clear());
    for (const id of change.delOps) writes.push(ops.delete(id));
    for (const p of change.putOps) writes.push(ops.put({ ...p, key: p.op.op }));
    if (change.synced) writes.push(this.saveRows(tx, change, change.synced));
    else tx.commit();
    this.last = Promise.all([...writes, tx.done]).catch((error: unknown) => this.onError(error));
  }

  private async saveRows(tx: IDBPTransaction<Schema, ('nodes' | 'ops' | 'meta')[], 'readwrite'>, change: Change, synced: NonNullable<Change['synced']>) {
    const [nodes, meta] = [tx.objectStore('nodes'), tx.objectStore('meta')];
    const { from, cursor, epoch } = synced;
    const [stored = 0, storedEpoch] = await Promise.all([meta.get('cursor') as Promise<number | undefined>, meta.get('epoch')]);
    // Another tab may have stored newer rows in the meantime; do not put older ones over them.
    const check = !change.clearRows && storedEpoch === epoch && stored > from;
    await Promise.all([
      ...change.putRows.map(async (row) => {
        if (!check || ((await nodes.get(row.id))?.seq ?? 0) <= row.seq) await nodes.put(row);
      }),
      meta.put(check ? Math.max(stored, cursor) : cursor, 'cursor'),
      meta.put(epoch, 'epoch'),
    ]);
  }

  /** Resolves once everything handed to `save` so far is written. */
  flushed(): Promise<unknown> {
    return this.last;
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    return (await this.db.get('meta', key)) as T | undefined;
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await this.db.put('meta', value, key);
  }

  async wipe(): Promise<void> {
    await this.last;
    const tx = this.db.transaction(['nodes', 'ops', 'meta', 'blobs'], 'readwrite');
    await Promise.all([...(['nodes', 'ops', 'meta', 'blobs'] as const).map((s) => tx.objectStore(s).clear()), tx.done]);
  }

  // ---- attachments ----------------------------------------------------------

  async getBlob(hash: string): Promise<Blob | undefined> {
    const hit = await this.db.get('blobs', hash);
    if (hit && Date.now() - hit.used > 86_400_000) void this.db.put('blobs', { ...hit, used: Date.now() });
    return hit?.blob;
  }

  async putBlob(hash: string, blob: Blob, upload: boolean): Promise<void> {
    const old = await this.db.get('blobs', hash);
    await this.db.put('blobs', { hash, blob, upload: upload || old?.upload ? 1 : 0, used: Date.now() });
  }

  async waitingUploads(): Promise<StoredBlob[]> {
    return this.db.getAllFromIndex('blobs', 'upload', 1);
  }

  async markUploaded(hash: string): Promise<void> {
    const hit = await this.db.get('blobs', hash);
    if (hit) await this.db.put('blobs', { ...hit, upload: 0 });
  }

  async reuploadAll(): Promise<void> {
    const tx = this.db.transaction('blobs', 'readwrite');
    for await (const cursor of tx.store) void cursor.update({ ...cursor.value, upload: 1 });
    await tx.done;
  }

  /** Drops the longest unused downloads. Files that only exist here are never dropped. */
  async trimBlobs(limit = 500 * 1024 * 1024): Promise<void> {
    const found: { hash: string; size: number; used: number }[] = [];
    let total = 0;
    for await (const { value: v } of this.db.transaction('blobs').store) {
      total += v.blob.size;
      if (!v.upload) found.push({ hash: v.hash, size: v.blob.size, used: v.used });
    }
    for (const b of found.sort((x, y) => x.used - y.used)) {
      if (total <= limit) return;
      await this.db.delete('blobs', b.hash);
      total -= b.size;
    }
  }
}
