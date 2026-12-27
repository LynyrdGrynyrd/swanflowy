import { goBack, receiveOp, UNKNOWN, waitsFor, withoutUnseen, type Content, type Store } from '../src/apply.ts';
import { newId } from '../src/id.ts';
import type { Outline } from '../src/outline.ts';
import type { Node, Op, SyncRequest, SyncResponse } from '../src/types.ts';

/** Syncs until neither side has anything left. */
export function settle(o: Outline, server: MemoryServer): void {
  for (let i = 0; i < 100; i++) {
    const request = o.nextRequest();
    const response = server.sync(structuredClone(request));
    o.receive(request, response);
    if (!response.more && !response.reset && !o.pendingCount) return;
  }
  throw new Error('It never finishes syncing');
}

/** The server's sync rules without a database or network. Used by the tests. */
export class MemoryServer implements Store {
  epoch = newId();
  seq = 0;
  wentBack = false;
  lost: string | null = null;
  /** Set by tests to play a server that does not know some kind of edit. */
  accepts: (op: Op) => boolean = () => true;
  rows = new Map<string, Node>();
  lastAhead = 0;
  private applied = new Set<string>();
  private befores = new Map<string, Content>();
  private said = new Set<string>();
  private now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  get(id: string) {
    return this.rows.get(id);
  }
  put(row: Node) {
    this.rows.set(row.id, { ...row, seq: ++this.seq });
    this.said.add(JSON.stringify([row.id, row.text, row.note]));
  }
  before(id: string) {
    return this.befores.get(id);
  }
  setBefore(id: string, was: Content | null) {
    if (was) this.befores.set(id, was);
    else this.befores.delete(id);
  }
  hasSaid(...what: [id: string, text: string, note: string]) {
    return this.said.has(JSON.stringify(what));
  }
  hasLiveChildren(id: string) {
    return [...this.rows.values()].some((r) => r.parent === id && !r.purged);
  }
  restoredBy(op: string, row: Node) {
    return this.applied.has(`restore:${op}:${row.seq}`) &&
      (row.deleted !== null || ![...this.rows.values()].some((r) => r.parent === row.id && !r.purged && r.deleted === null));
  }
  mirrorsOf(id: string) {
    return [...this.rows.values()].filter((r) => r.mirrorOf === id && !r.purged);
  }

  /** Making a backup, unlike putting it back, does not change the server's name. */
  backup(): MemoryServer {
    const { rows, seq, applied, said, befores, epoch, lost, wentBack } = this;
    return Object.assign(new MemoryServer(this.now), structuredClone({ rows, seq, applied, said, befores, epoch, lost, wentBack }));
  }

  /** What there is after a backup of now is put back. */
  copy(wentBack = false): MemoryServer {
    const next = this.backup();
    next.epoch = newId();
    next.lost = this.epoch;
    next.wentBack = wentBack;
    for (const [id, was] of next.befores) {
      if (next.rows.has(id) && !next.rows.get(id)!.purged) next.befores.set(id, { ...was, updated: UNKNOWN.updated });
      else next.befores.delete(id);
    }
    return next;
  }

  sync(request: SyncRequest, pageSize = 7): SyncResponse {
    const base = { epoch: this.epoch, rows: [], acked: [], more: false };
    if (request.epoch !== null && (request.epoch !== this.epoch || request.cursor > this.seq)) {
      goBack(this, request.epoch, [...this.rows.keys()], request.ops);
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
      const previous = this.seq;
      receiveOp(this, op, this.now());
      if (op.t === 'restore' && !op.fill && this.seq !== previous) this.applied.add(`restore:${op.op}:${this.seq}`);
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
