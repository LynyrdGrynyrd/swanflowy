import { receiveOp, waitsFor, withoutUnseen, type Store } from '../src/apply.ts';
import { newId } from '../src/id.ts';
import type { Node, Op, SyncRequest, SyncResponse } from '../src/types.ts';

/** The server's sync rules without a database or network. Used by the tests. */
export class MemoryServer implements Store {
  epoch = newId();
  seq = 0;
  wentBack = false;
  /** Set by tests to play a server that does not know some kind of edit. */
  accepts: (op: Op) => boolean = () => true;
  rows = new Map<string, Node>();
  lastAhead = 0;
  private applied = new Set<string>();
  private now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  get(id: string) {
    return this.rows.get(id);
  }
  put(row: Node) {
    this.rows.set(row.id, { ...row, seq: ++this.seq });
  }
  hasLiveChildren(id: string) {
    return [...this.rows.values()].some((r) => r.parent === id && !r.purged);
  }
  mirrorsOf(id: string) {
    return [...this.rows.values()].filter((r) => r.mirrorOf === id && !r.purged);
  }

  /** What there is after a backup of now is put back. */
  copy(wentBack = false): MemoryServer {
    return Object.assign(new MemoryServer(this.now), { rows: structuredClone(this.rows), seq: this.seq, applied: new Set(this.applied), wentBack });
  }

  sync(request: SyncRequest, pageSize = 7): SyncResponse {
    const base = { epoch: this.epoch, rows: [], acked: [], more: false };
    if (request.epoch !== null && (request.epoch !== this.epoch || request.cursor > this.seq)) {
      return { ...base, cursor: 0, reset: true };
    }
    const refused: string[] = [];
    const missing = new Set<string>();
    for (const op of withoutUnseen(this, request.ops, request.cursor)) {
      if (waitsFor(op, missing, !this.accepts(op))) {
        refused.push(op.op);
        continue;
      }
      if (this.applied.has(op.op)) continue;
      receiveOp(this, op, this.now());
      this.applied.add(op.op);
    }
    const newer = [...this.rows.values()].filter((r) => r.seq > request.cursor).sort((a, b) => a.seq - b.seq);
    const rows = newer.slice(0, pageSize);
    const more = newer.length > rows.length;
    return structuredClone({
      ...base, rows, more, refused, acked: request.ops.map((o) => o.op), cursor: more ? rows.at(-1)!.seq : this.seq,
    });
  }
}
