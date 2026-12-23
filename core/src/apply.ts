import { merge3 } from './merge.ts';
import { IDEAS, INBOX, ROOT, type Node, type Op } from './types.ts';

/** These come back when something is put in them, even after they were deleted for good. */
const returns = (row: Node | undefined) => row?.purged === true && (row.id === INBOX || row.id === IDEAS);

/**
 * Effect of an op on the single row it targets. Pure, and shared by the server
 * (on the real rows) and the devices (to show edits before they are confirmed).
 * Returns the same object when nothing changes.
 */
export function applyToRow(row: Node | undefined, op: Op): Node | undefined {
  if (op.t === 'create') return (returns(row) ? undefined : row) ?? { ...op.node, id: op.id, seq: 0 };
  if (!row || row.purged) return row;
  switch (op.t) {
    case 'set': {
      if (op.ts < (row.st[op.f] ?? 0)) return row;
      const touches = op.f === 'collapsed' || op.f === 'starred' ? row.updated : Math.max(row.updated, op.ts);
      return { ...row, [op.f]: op.v, updated: touches, st: { ...row.st, [op.f]: op.ts } };
    }
    case 'text': {
      const merged = merge3(op.base, row[op.f], op.v);
      return merged === row[op.f] ? row : { ...row, [op.f]: merged, updated: Math.max(row.updated, op.ts) };
    }
    case 'move':
      if (op.ts < (row.st.move ?? 0)) return row;
      return { ...row, parent: op.parent, order: op.order, st: { ...row.st, move: op.ts } };
    case 'file+':
      if (row.files.some((f) => f.id === op.file.id)) return row;
      return { ...row, files: [...row.files, op.file], updated: Math.max(row.updated, op.ts) };
    case 'file-':
      if (!row.files.some((f) => f.id === op.file.id)) return row;
      return { ...row, files: row.files.filter((f) => f.id !== op.file.id), updated: Math.max(row.updated, op.ts) };
    case 'purge':
      return {
        ...row, text: '', note: '', files: [], mirrorOf: null, purged: true,
        deleted: row.deleted ?? op.ts, updated: Math.max(row.updated, op.ts),
      };
  }
}

export interface Store {
  get(id: string): Node | undefined;
  put(row: Node): void;
  /** Whether any row that is not purged has this parent. */
  hasLiveChildren(id: string): boolean;
}

/**
 * Apply an op to the authoritative store, keeping the tree valid:
 *  - every parent exists, and there are no loops;
 *  - an edit beats a deletion it did not know about: work done inside a list
 *    that another device deleted brings the list back instead of vanishing.
 */
export function applyOp(store: Store, op: Op): void {
  const row = store.get(op.id);

  if (op.t === 'create') {
    if ((row && !returns(row)) || op.id === ROOT) return;
    const parentOk = op.node.parent === ROOT || isLive(store.get(op.node.parent));
    store.put({ ...op.node, id: op.id, seq: 0, parent: parentOk ? op.node.parent : ROOT });
    if (op.node.deleted === null) revive(store, op.node.parent, op.ts);
    return;
  }
  if (!row || row.purged) return;

  if (op.t === 'move') {
    if (op.parent !== ROOT && !isLive(store.get(op.parent))) return;
    for (let p = op.parent; p !== ROOT; p = store.get(p)?.parent ?? ROOT) if (p === op.id) return;
  }
  if (op.t === 'purge' && (!isInTrash(store, op.id) || store.hasLiveChildren(op.id))) return;

  const next = applyToRow(row, op)!;
  if (next === row) return;
  store.put(next);
  if (op.t === 'text' || op.t === 'file+') revive(store, op.id, op.ts);
  else if (op.t === 'move' && next.deleted === null) revive(store, op.parent, op.ts);
}

const isLive = (row: Node | undefined): boolean => row !== undefined && !row.purged;

function isInTrash(store: Store, id: string): boolean {
  for (let p = id; p !== ROOT; ) {
    const row = store.get(p);
    if (!row) return false;
    if (row.deleted !== null) return true;
    p = row.parent;
  }
  return false;
}

function revive(store: Store, id: string, ts: number): void {
  for (let p = id; p !== ROOT; ) {
    const row = store.get(p);
    if (!row || row.purged) return;
    if (row.deleted !== null) {
      store.put({ ...row, deleted: null, st: { ...row.st, deleted: Math.max(row.st.deleted ?? 0, ts) } });
    }
    p = row.parent;
  }
}
