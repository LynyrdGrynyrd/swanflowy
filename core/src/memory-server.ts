import { applyOp, type Store } from './apply.ts';
import { newId } from './id.ts';
import type { Node, SyncRequest, SyncResponse } from './types.ts';

/** The server's sync rules without a database or network. Used by the tests. */
export class MemoryServer implements Store {
  epoch = newId();
  seq = 0;
  rows = new Map<string, Node>();
  private applied = new Set<string>();

  get(id: string) {
    return this.rows.get(id);
  }
  put(row: Node) {
    this.rows.set(row.id, { ...row, seq: ++this.seq });
  }
  hasLiveChildren(id: string) {
    return [...this.rows.values()].some((r) => r.parent === id && !r.purged);
  }

  sync(request: SyncRequest, pageSize = 7): SyncResponse {
    const base = { epoch: this.epoch, rows: [], acked: [], more: false };
    if (request.epoch !== null && (request.epoch !== this.epoch || request.cursor > this.seq)) {
      return { ...base, cursor: 0, reset: true };
    }
    for (const op of request.ops) {
      if (this.applied.has(op.op)) continue;
      applyOp(this, op);
      this.applied.add(op.op);
    }
    const newer = [...this.rows.values()].filter((r) => r.seq > request.cursor).sort((a, b) => a.seq - b.seq);
    const rows = newer.slice(0, pageSize);
    const more = newer.length > rows.length;
    return structuredClone({
      ...base, rows, more, acked: request.ops.map((o) => o.op), cursor: more ? rows.at(-1)!.seq : this.seq,
    });
  }
}
