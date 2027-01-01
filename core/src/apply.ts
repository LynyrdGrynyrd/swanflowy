import { deadlineIn, keepDeadline, withDeadline } from './commands.ts';
import { blankNode, isBlank, isMadeAlike, isShared } from './id.ts';
import { compareTexts, merge3 } from './merge.ts';
import { NEWER, ROOT, type AddFileOp, type CreateOp, type FileRef, type Node, type Op, type RestoreOp, type ScalarField, type TextOp } from './types.ts';

/** These come back when something is put in them, even after they were deleted for good. */
const returns = (row: Node | undefined) => row?.purged === true && isMadeAlike(row.id);
/** And this one was made again by a device that knew that it was deleted for good, and was still working on it. */
const madeAgain = (row: Node, op: CreateOp) => op.again === true && row.purged === true && op.node.updated > row.updated;
/** One that a device offers because the server went back to an earlier state comes with the time when it was first made. */
export const isOffer = (op: Op) => op.t === 'create' && op.again === true && op.ts === op.node.created;

/** Whether an edit has something in it that has to stay, also when it arrives after the bullet was deleted for good. */
export const writes = (op: Op): op is TextOp | AddFileOp => op.t === 'file+' || (op.t === 'text' && op.v.trim() !== '' && op.v !== op.base);

// Whatever the clocks say, each state of a bullet has later stamps than the one before it. `newest` relies on that.
const contentChanged = (row: Node, ts: number) => Math.max(row.updated + 1, ts);
const stamped = (row: Node, field: ScalarField | 'move', ts: number) => ({ ...row.st, [field]: Math.max((row.st[field] ?? 0) + 1, ts) });

/** What a bullet said at some time. */
export type Content = Pick<Node, 'text' | 'note' | 'files' | 'updated'>;
export const sameContent = (a: Content, b: Content) => a.text === b.text && a.note === b.note && JSON.stringify(a.files) === JSON.stringify(b.files);

/** Of two states that one bullet has had, the newest of each part. */
export function newest(a: Node, b: Node): Node {
  const parts: Partial<Node> = {};
  const st = { ...a.st };
  // Each edit of the content makes `updated` larger, so the larger one has seen all that the other has.
  if (b.updated > a.updated) {
    if (!sameContent(a, b)) Object.assign(parts, { text: b.text, note: b.note, files: b.files });
    parts.updated = b.updated;
  }
  for (const f of Object.keys(b.st) as (ScalarField | 'move')[]) {
    if (b.st[f]! <= (a.st[f] ?? 0)) continue;
    if (f === 'move') Object.assign(parts, { parent: b.parent, order: b.order });
    else Object.assign(parts, { [f]: b[f] });
    st[f] = b.st[f];
    parts.st = st;
  }
  return Object.keys(parts).length ? { ...a, ...parts } : a;
}

function restored(row: Node | undefined, op: RestoreOp): Node | undefined {
  if (op.id === ROOT) return row;
  if (op.fill) {
    if (!isLive(row) || row.deleted !== null || !isShared(row.id)) return row;
    const note = row.note || op.node.note;
    const ids = new Set(row.files.map((f) => f.id));
    const added = op.node.files.filter((f) => !ids.has(f.id) && ids.add(f.id));
    if (!added.length && note === row.note) return row;
    return { ...row, note, files: [...row.files, ...added], updated: contentChanged(row, op.ts) };
  }
  if (op.reverse) {
    const deleted = op.node.deleted;
    if (!isLive(row) || isShared(row.id) || (row.deleted === null) === (deleted === null)) return row;
    return { ...row, deleted, updated: Math.max(row.updated, op.ts), st: stamped(row, 'deleted', op.ts) };
  }
  if (op.purgedAt !== undefined) {
    if (!row?.purged || row.updated !== op.purgedAt || !isMadeAlike(row.id) || isShared(row.id)) return row;
  } else if (row) return row;
  return { ...op.node, id: op.id, seq: 0 };
}

/**
 * Effect of an op on the single row it targets. Pure, and shared by the server
 * (on the real rows) and the devices (to show edits before they are confirmed).
 * Returns the same object when nothing changes.
 */
export function applyToRow(row: Node | undefined, op: Op): Node | undefined {
  if (op.t === 'restore') return restored(row, op);
  if (op.t === 'create') {
    if (!row || returns(row) || madeAgain(row, op)) return { ...op.node, id: op.id, seq: 0 };
    return op.again && !row.purged ? newest(row, op.node) : row;
  }
  if (!row) return row;
  if (row.purged) {
    // It was deleted for good before this edit arrived. Something was still being written here, so it comes back with that.
    if (writes(op)) {
      const kept = op.t === 'file+' ? { files: [op.file] } : { [op.f]: op.v };
      const { purged: _, ...stub } = row;
      return { ...stub, ...kept, deleted: null, updated: contentChanged(row, op.ts), st: stamped(row, 'deleted', op.ts) };
    }
    // Then that is where it was put last.
    if (op.t !== 'move') return row;
  }
  switch (op.t) {
    case 'set': {
      if (op.ts < (row.st[op.f] ?? 0)) return row;
      const touches = op.f === 'collapsed' || op.f === 'starred' ? row.updated : Math.max(row.updated, op.ts);
      return { ...row, [op.f]: op.v, updated: touches, st: stamped(row, op.f, op.ts) };
    }
    case 'text': {
      const merged = (op.f === 'note' ? mergeNotes : merge3)(op.base, row[op.f], op.v);
      return merged === row[op.f] ? row : { ...row, [op.f]: merged, updated: contentChanged(row, op.ts) };
    }
    case 'move':
      if (op.ts < (row.st.move ?? 0)) return row;
      return { ...row, parent: op.parent, order: op.order, st: stamped(row, 'move', op.ts) };
    case 'file+':
      if (row.files.some((f) => f.id === op.file.id)) return row;
      return { ...row, files: [...row.files, op.file], updated: contentChanged(row, op.ts) };
    case 'file-':
      if (!row.files.some((f) => f.id === op.file.id)) return row;
      return { ...row, files: row.files.filter((f) => f.id !== op.file.id), updated: contentChanged(row, op.ts) };
    case 'purge':
      return {
        ...row, text: '', note: '', files: [], mirrorOf: null, purged: true,
        deleted: row.deleted ?? op.ts, updated: Math.max(row.updated, op.ts),
      };
  }
}

/** For a bullet of which nobody can tell what it said. */
export const UNKNOWN: Content = { text: '', note: '', files: [], updated: -1 };
/** For `lost`, when they went on from more than one. */
const SEVERAL = '?';

export interface Store {
  get(id: string): Node | undefined;
  put(row: Node): void;
  /** Whether this version of the row came from that restore and can be undone. */
  restoredBy?(op: string, row: Node): boolean;
  /** Whether any row that is not purged has this parent. */
  hasLiveChildren(id: string): boolean;
  /** Mirrors of this row that are not purged. */
  mirrorsOf(id: string): Node[];
  /** The last time that was given to an edit of a device whose clock runs ahead. */
  lastAhead?: number;
  /** The owner put an old backup back: what devices have that is newer must not replace it, but is kept in a list. */
  wentBack?: boolean;
  /**
   * Set when the server is at an earlier state than it was, whatever the reason: a name for that state, from which the devices
   * went on. With a dot in it when nobody told the server, and it is not sure since when.
   */
  lost: string | null;
  /** What a bullet said when they and the server last had the same, if it was edited here since. */
  before(id: string): Content | undefined;
  setBefore(id: string, was: Content | null): void;
  /** Whether a bullet has ever said this here. */
  hasSaid(id: string, text: string, note: string): boolean;
}

/**
 * What of these edits may be done, to be asked before the first one is. A device may not delete for good what changed after
 * it last looked: somebody wrote something there that it has not seen. That waits in the trash, with the list it is in.
 */
export function withoutUnseen(store: Store, ops: Op[], cursor: number): Op[] {
  return ops.filter((op) => op.t !== 'purge' || (store.get(op.id)?.seq ?? 0) <= cursor);
}

/** How far the clock of a device may be ahead of the server's. */
const AHEAD = 60_000;

/** Check the current tree, even when the restoring device last saw a different one. */
function restoreRow(store: Store, row: Node | undefined, op: RestoreOp): Node | undefined {
  if (op.reverse && (!row || !store.restoredBy?.(op.reverse, row))) return;
  const next = restored(row, op);
  if (!next || next === row || (op.fill && isInTrash(store, op.id))) return;
  if (next.parent !== ROOT && !isLive(store.get(next.parent))) return;
  if (next.mirrorOf) {
    if (!isLive(store.get(next.mirrorOf))) return;
    // A mirror in the same deleted list can still work when the list is restored by hand.
    if (next.deleted === null && isInTrash(store, next.mirrorOf) && !isInTrash(store, next.parent)) {
      if (op.reverse || op.fill) return;
      return { ...next, deleted: op.ts, st: stamped(next, 'deleted', op.ts) };
    }
  }
  return next;
}

/**
 * Applies an edit that a device sent. One whose clock runs ahead would win from all others until that time has come,
 * so it gets the latest time that is allowed instead: each edit a little later than the one before, which keeps them in
 * order.
 */
export function receiveOp(store: Store, op: Op, now = Date.now()): void {
  const limit = now + AHEAD;
  const at = op.ts > limit ? Math.max(limit, (store.lastAhead ?? 0) + 1) : limit;
  const cap = <T>(v: T) => (typeof v === 'number' && v > at ? at : v) as T;
  const capAll = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, cap(v)])) as T;
  const capNode = (node: Node) => ({ ...capAll(node), st: capAll(node.st) });
  const row = store.get(op.id);
  // A restore that finds a collision must not even change the existing row's timestamps.
  if (op.t === 'restore') {
    const next = restoreRow(store, row, { ...op, ts: cap(op.ts), node: capNode(op.node) });
    if (!next) return;
    if (op.ts > limit) store.lastAhead = at;
    if (isLive(row)) change(store, row, next);
    else {
      remember(store, op.id, row ?? UNKNOWN);
      store.put(next);
    }
    return;
  }
  if (op.ts > limit) store.lastAhead = at;
  // Such an edit may be from before the server looked at this. It is no reason to refuse new ones.
  if (row && Object.values(row.st).some((t) => t > at)) {
    store.put({ ...capAll(row), st: Object.fromEntries(Object.entries(row.st).filter(([, t]) => t <= at)) });
  }
  applyOp(store, op.t === 'create' ? { ...op, ts: cap(op.ts), node: capNode(op.node) } : capAll(op));
}

/**
 * Apply an op to the authoritative store, keeping the tree valid:
 *  - every parent exists, and there are no loops;
 *  - an edit beats a deletion it did not know about: work done inside a list
 *    that another device deleted brings the list back instead of vanishing.
 */
function applyOp(store: Store, op: Exclude<Op, RestoreOp>): void {
  const row = store.get(op.id);

  if (op.t === 'create') {
    if (op.id === ROOT) return;
    if (row && !returns(row) && !madeAgain(row, op)) {
      if (isOffer(op)) compare(store, row, { ...op.node, id: op.id });
      else if (op.again && !row.purged) change(store, row, placed(store, row, newest(row, op.node)));
      return;
    }
    // A missing bullet brought back by one device is not part of the backup.
    // Another device may still offer a different copy of it.
    if (isOffer(op)) store.setBefore(op.id, op.node);
    else if (row || isMadeAlike(op.id)) remember(store, op.id, row ?? UNKNOWN);
    const parent = standing(store, op.node.parent);
    store.put({ ...op.node, id: op.id, seq: 0, parent });
    // What a device offers again was already in the trash with the list around it.
    if (op.node.deleted === null && !op.again) revive(store, parent, op.ts);
    return;
  }
  if (!row) return;
  if (op.t === 'move' && !fits(store, op.id, op.parent)) return;
  if (op.t === 'purge' && !row.purged) {
    if (!isInTrash(store, op.id) || store.hasLiveChildren(op.id)) return;
    // It still shows somewhere else.
    if (store.mirrorsOf(op.id).some((m) => !isInTrash(store, m.id))) return;
  }

  const next = applyToRow(row, op)!;
  if (next === row) return;
  change(store, row, row.purged && !next.purged ? { ...next, parent: standing(store, next.parent) } : next);
  if (op.t === 'text' || op.t === 'file+') revive(store, op.id, op.ts);
  else if (op.t === 'move' && next.deleted === null) revive(store, op.parent, op.ts);
}

function change(store: Store, row: Node, next: Node): void {
  if (next === row) return;
  if (next.updated !== row.updated) remember(store, row.id, row, next);
  store.put(next);
  const was = next.purged && store.before(row.id);
  // When it was last known stays, and nothing of what it said.
  if (was) store.setBefore(row.id, { ...UNKNOWN, updated: was.updated < 0 ? row.updated : was.updated });
}

function remember(store: Store, id: string, was: Content, next?: Content): void {
  const lost = store.lost;
  if (lost === null) return;
  const before = store.before(id);
  // File removals leave no other history. Keep a copy that includes the attachment
  // when there is no longer a common starting point for a merge.
  if (!before) store.setBefore(id, lost === SEVERAL ? { ...was, updated: UNKNOWN.updated } : was);
  else if (before.updated < 0 && next && hasMoreFiles(was, next) && hasMoreFiles(was, before)) {
    store.setBefore(id, { ...was, updated: UNKNOWN.updated });
  }
}

/**
 * A device comes that has seen more than the server, which is at an earlier state now: `lost`. `changed` are the bullets that
 * may have been made or edited here since then.
 */
export function goBack(store: Store, lost: string, changed: string[], pending: Op[] = []): void {
  if (store.lost === null) for (const id of changed) store.setBefore(id, UNKNOWN);
  // An offer in this request was already waiting after an earlier restore. Its copy
  // can predate the server named on the request, as can others in the same queue.
  const interrupted = pending.some(isOffer);
  store.lost = interrupted || (store.lost !== null && store.lost !== lost) ? SEVERAL : lost;
}

/**
 * After the server went back to an earlier state, a device offers a bullet as it had it. Both sides may have changed it since,
 * so the later one need not have what the other says. While it is known what it said before that, they are merged, like the
 * edits of two devices. If not, or if the owner went back on purpose, the one that loses goes to a list.
 */
function compare(store: Store, row: Node, theirs: Node): void {
  const before = store.before(row.id);
  // Even after several restores an untouched bullet still has its original stamp.
  // Keep the last known stamp of a purged one too, so a stale copy stays gone.
  const changedAgain = before !== undefined && (store.lost === SEVERAL || before.updated === UNKNOWN.updated);
  let base = changedAgain && !row.purged ? UNKNOWN : before ?? row;
  if (store.lost?.includes('.')) {
    // Only devices come that have seen more than the server had then. So what it never had is new, however old it is. And words
    // that are replaced stay in the history, but attachments do not.
    const isOlder = theirs.updated <= base.updated;
    if (isOlder ? hasMoreFiles(theirs, base) || !store.hasSaid(row.id, theirs.text, theirs.note) : hasMoreFiles(base, theirs)) base = UNKNOWN;
  }
  const isKnown = base.updated >= 0;
  const updated = Math.max(row.updated + 1, theirs.updated);

  if (row.purged) {
    // Who deleted it for good had not seen this. If nobody can tell, it goes back into the trash.
    if (isBlank(theirs) || (isKnown && theirs.updated <= base.updated)) return;
    if (isKnown && store.wentBack) setAside(store, theirs);
    else {
      const deleted = isKnown ? theirs.deleted : row.deleted;
      store.put({ ...theirs, parent: standing(store, theirs.parent), deleted, updated, st: stamped(theirs, 'deleted', updated) });
    }
    store.setBefore(row.id, store.wentBack ? { ...UNKNOWN, updated: theirs.updated } : theirs);
    return;
  }

  // A device may still be offering its copy from before the previous restore. Its clock can be behind
  // the restored copy even though the two never saw each other. Keep the original in place.
  const uncertain = changedAgain && !isMadeAlike(row.id);
  const older = uncertain && theirs.updated <= row.updated;
  const different = theirs.text !== row.text || theirs.note !== row.note;
  let isNew: boolean;
  if (isKnown) isNew = theirs.updated > base.updated && !sameContent(theirs, base);
  // A more recent edit can be a removal, a return to an earlier version, or just a change of order.
  else if (uncertain && !older) isNew = !sameContent(theirs, row);
  else if (older && sameContent(theirs, before)) isNew = false;
  else {
    const words = older ? different && !isBlank(theirs) : hasMoreWords(theirs, row);
    isNew = hasMoreFiles(theirs, row) || (words && !store.hasSaid(row.id, theirs.text, theirs.note));
  }
  if (store.wentBack) {
    if (!isNew || (!different && !hasMoreFiles(theirs, row))) return;
    setAside(store, theirs);
    if (isKnown) store.setBefore(row.id, theirs);
    return;
  }

  let next = newest(row, { ...theirs, updated: 0 });
  if (isNew && older) setAside(store, theirs);
  else if (isNew) {
    const { text, note, files } = theirs;
    if (isKnown ? sameContent(row, base) : !hasMoreWords(row, theirs) && !hasMoreFiles(row, theirs)) next = { ...next, text, note, files, updated };
    else if (isKnown || isMadeAlike(row.id)) next = { ...next, ...merged(base, row, theirs), updated: updated + 1 };
    else if (theirs.updated > row.updated) {
      setAside(store, row);
      next = { ...next, text, note, files, updated };
    } else setAside(store, theirs);
  } else if (isKnown && theirs.updated > row.updated) next = { ...next, updated };
  // Remember even the first offer to advance the stamp. Another device may still
  // be bringing back a different copy from before a previous restore.
  if (isKnown && (isNew || (!before && theirs.updated > row.updated))) store.setBefore(row.id, theirs);
  if (next !== row) store.put(placed(store, row, next));
}

/** A state of a bullet, where the bullet is, unless it can't be there. */
function placed(store: Store, row: Node, next: Node): Node {
  return next.parent !== row.parent && !fits(store, row.id, next.parent) ? { ...next, parent: row.parent, order: row.order } : next;
}

/** A deadline is only one on a line of its own. Like any date, the later one stays, and the words around it are merged apart from that. */
function mergeNotes(base: string, current: string, incoming: string): string {
  const [was, ours, theirs] = [base, current, incoming].map((note) => deadlineIn({ note })?.date ?? '') as [string, string, string];
  if (current === base || incoming === base || current === incoming || !(was || ours || theirs)) return merge3(base, current, incoming);
  const day = ours === was ? theirs : theirs === was || ours > theirs ? ours : theirs;
  // It stays in its place, or a date below it could become the day to work on it.
  const all = was && ours && theirs ? day : null;
  const words = merge3(withDeadline(base, all), withDeadline(current, all), withDeadline(incoming, all));
  return all || !day ? words : keepDeadline(words, ours === day ? current : incoming);
}

/** What both sides made of it. Where there was nothing before, they may both have written the same. */
function merged(base: Content, ours: Content, theirs: Content): Pick<Node, 'text' | 'note' | 'files'> {
  const text = (f: 'text' | 'note') => {
    const common = compareTexts(ours[f], theirs[f]).map((part) => (part.gone ? '' : part.text)).join('');
    return (f === 'note' ? mergeNotes : merge3)(base[f] || common, ours[f], theirs[f]);
  };
  const has = (files: FileRef[], { id }: FileRef) => files.some((f) => f.id === id);
  const files = [
    ...ours.files.filter((f) => has(theirs.files, f) || !has(base.files, f)),
    ...theirs.files.filter((f) => !has(ours.files, f) && !has(base.files, f)),
  ];
  return { text: text('text'), note: text('note'), files };
}

const wordsIn = (c: Content) => `${c.text} ${c.note}`.match(/\S+/g) ?? [];
function hasMoreWords(a: Content, b: Content): boolean {
  const known = new Set(wordsIn(b));
  return wordsIn(a).some((word) => !known.has(word));
}
const hasMoreFiles = (a: Content, b: Content) => a.files.some((f) => !b.files.some(({ id }) => id === f.id));

function setAside(store: Store, node: Node): void {
  // Several devices may have the same version, or different ones stamped in the same millisecond.
  // Leave a copy the owner already edited or deleted alone.
  const key = `${node.id}-${node.updated.toString(36)}`;
  let id = key.slice(-64);
  for (let i = 2; ; i++) {
    const kept = store.get(id);
    if (!kept) break;
    if (kept.purged || kept.deleted !== null || kept.updated !== node.updated || sameContent(kept, node)) return;
    id = `${key}-${i}`.slice(-64);
  }
  const list = store.get(NEWER);
  if (!isLive(list)) {
    store.put(blankNode(NEWER, ROOT, 'Zz', {
      text: 'Newer versions',
      note: 'You went back to a backup. These are bullets as they were on your devices, changed after it was made. Delete this list when you do not need it.',
    }));
  } else revive(store, NEWER, node.updated);
  store.put({ ...node, deleted: null, mirrorOf: null, starred: null, st: {}, seq: 0, id, parent: NEWER });
}

/** A place, or what was around it if it was deleted for good: what was on the private page does not get out of there. */
function standing(store: Store, place: string): string {
  let p = place;
  while (p !== ROOT && !isLive(store.get(p))) p = store.get(p)?.parent ?? ROOT;
  return p;
}

/** Whether a bullet can be put there: the place exists, and is not inside the bullet itself. */
function fits(store: Store, id: string, parent: string): boolean {
  if (parent !== ROOT && !isLive(store.get(parent))) return false;
  for (let p = parent; p !== ROOT; p = store.get(p)?.parent ?? ROOT) if (p === id) return false;
  return true;
}

/**
 * What cannot be stored yet, for an app that is newer than its server: `missing` collects the bullets and texts
 * concerned. Edits that build on those have to wait as well, or they would end up in the wrong place.
 */
export function waitsFor(op: Op, missing: Set<string>, refused = false): boolean {
  const supplies = op.t === 'create' || op.t === 'restore';
  const waits = refused || missing.has(op.id) || (op.t === 'text' && missing.has(`${op.id}/${op.f}`)) || (op.t === 'move' && missing.has(op.parent)) ||
    (supplies && (missing.has(op.node?.parent) || missing.has(op.node?.mirrorOf ?? '')));
  if (waits && supplies) missing.add(op.id);
  if (waits && op.t === 'text') missing.add(`${op.id}/${op.f}`);
  return waits;
}

export const isLive = (row: Node | undefined): row is Node => row !== undefined && !row.purged;

/** A purge can leave a stub, or just the words of the edit that brought it back. */
export function forRecovery(before: Node | undefined, row: Node): Node | undefined {
  if (!isLive(before) || (!row.purged && (row.st.deleted ?? 0) <= (before.st.deleted ?? 0))) return;
  // Keep the new position. Its old parent may now be a child of this row.
  if ((row.st.move ?? 0) <= (before.st.move ?? 0)) return before;
  return { ...before, parent: row.parent, order: row.order, st: { ...before.st, move: row.st.move } };
}

export function isInTrash(store: Pick<Store, 'get'>, id: string): boolean {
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
      store.put({ ...row, deleted: null, st: stamped(row, 'deleted', ts) });
    }
    p = row.parent;
  }
}
