import { applyToRow, isLive, newest, sameContent, writes } from './apply.ts';
import { isMadeAlike, isReplacement, newId } from './id.ts';
import { ROOT, type CreateOp, type MoveOp, type Node, type Op } from './types.ts';

type Rows = ReadonlyMap<string, Node | undefined>;

/**
 * Another device emptied the trash before the edits from here arrived, so the server had only stubs left to apply them
 * to. This gives the edits that make it end as if the trash had been emptied after them: a bullet that was moved out,
 * restored or written in here is made again, with everything inside it. The list around it stays deleted, and so does the
 * rest of it.
 *
 * `rows` are as the server has them now, and `was` holds those that this sync has changed as they were before. The server
 * has seen the `sent` edits. A lost reply can leave some it has seen among the `waiting` ones too.
 */
export function makeAgain(rows: Rows, was: Rows, sent: Op[], waiting: Op[], mayHaveArrived: (op: Op) => boolean) {
  const retry = new Set<string>();
  // A purged parent can prevent the server from accepting a ZIP row. Keep later
  // writing in that row, at the nearest surviving parent, without reviving its siblings.
  const keep: CreateOp[] = [];
  let needed: Set<string> | undefined;
  for (const op of sent) {
    if (op.t !== 'restore' || op.reverse || op.fill || rows.has(op.id)) continue;
    needed ??= new Set(waiting.filter(writes).map((edit) => edit.id));
    if (needed.delete(op.id)) keep.push({ t: 'create', op: newId(), id: op.id, ts: op.ts, node: { ...op.node, deleted: null } });
  }
  // A copy by itself is never evidence of a later edit.
  sent = sent.filter((op) => op.t !== 'restore');
  waiting = waiting.filter((op) => op.t !== 'restore');
  if (!sent.length && !waiting.length) return { first: [], retry };
  const [sentTo, waitingFor] = [sent, waiting].map((ops) => groupBy(ops, (op) => op.id)) as [Map<string, Op[]>, Map<string, Op[]>];
  const edited = (row: Node | undefined, ops: Op[] = []) => ops.reduce(applyToRow, row);
  // A page saved before a restart can already contain our new child, where the
  // server put it. A shared id or a later move makes that placement ambiguous.
  function savedCreate(op: CreateOp) {
    const [before, child] = [was.get(op.id), rows.get(op.id)];
    return !op.again && isLive(before) && before.created === op.node.created && isLive(child) && !child.st.move &&
      !isMadeAlike(op.id) && !isReplacement(op.id);
  }
  // How a bullet would be if the other devices had done nothing, and how it is.
  const asSent = (id: string) => {
    const ops = sentTo.get(id);
    const first = ops?.[0];
    let before = was.has(id) ? was.get(id) : rows.get(id);
    if (before && first?.t === 'create' && savedCreate(first)) before = { ...before, parent: first.node.parent, order: first.node.order };
    return edited(before, ops);
  };
  const asMine = (id: string) => edited(asSent(id), waitingFor.get(id));
  const asIs = (id: string) => edited(find(id) ?? rows.get(id), waitingFor.get(id));
  const isShown = (id: string, repaired?: ReadonlyMap<string, string>) => {
    if (id !== ROOT && !isLive(asIs(id))) return false;
    for (let p = id, depth = 0; p !== ROOT; depth++) {
      const node = asIs(p);
      // One that was deleted for good is not in the way: what comes back goes into what was around it.
      if (!node || (!node.purged && node.deleted !== null) || depth > 10_000) return false;
      p = repaired?.get(p) ?? node.parent;
    }
    return true;
  };

  const ids = [...new Set([...was.keys(), ...sentTo.keys()])];
  // Also those that nothing happened to: one may be in a list that was restored. Only looked for when it matters.
  let mirrors: Map<string | null | undefined, string[]> | undefined;
  const mirrorsOf = (id: string) => (mirrors ??= groupBy([...new Set([...rows.keys(), ...waitingFor.keys()])], (m) => asMine(m)?.mirrorOf)).get(id) ?? [];
  /** What comes back, and null for what stays gone. */
  const found = new Map<string, Node | null>();
  function find(id: string): Node | null {
    if (!found.has(id)) {
      found.set(id, null);
      found.set(id, rows.get(id)?.purged && isLive(was.get(id)) ? rescued(id) : null);
    }
    return found.get(id)!;
  }
  function rescued(id: string): Node | null {
    const [{ purged: _, ...stub }, old, mine] = [rows.get(id)!, asSent(id)!, asMine(id)!];
    if (old.purged || mine.purged) return null;
    // A lost reply can leave our own purge in the queue. The Journal or day made after it
    // has the same id, but nothing from the old one belongs in it.
    const pending = waitingFor.get(id) ?? [];
    const purge = pending.findLastIndex((op) => op.t === 'purge');
    if (purge >= 0 && pending.some((op, i) => i > purge && op.t === 'create' && !op.again)) return null;
    // One that was deleted by itself has a time for that. The others only went with what was around them.
    const deleted = stub.deleted! <= (stub.st.deleted ?? 0) ? stub.deleted : null;
    const node = newest({ ...stub, ...contentOf(old), deleted, updated: stub.updated + 1 }, { ...mine, updated: 0 });
    if (pending.some(writes)) return { ...node, deleted: null };
    if (node.deleted === null) {
      if (node.parent !== ROOT && (find(node.parent) || isShown(node.parent))) return node;
      const isMoved = (mine.st.move ?? 0) > (was.get(id)!.st.move ?? 0) && mine.st.move === node.st.move;
      const isRestored = node.st.deleted !== stub.st.deleted;
      if ((isMoved || isRestored) && (node.parent === ROOT || isLive(asIs(node.parent)))) return node;
    }
    // A mirror needs it, and shows it from the trash.
    return mirrorsOf(id).some((m) => isShown(m)) ? applyToRow(node, { op: '', t: 'set', id, ts: stub.deleted!, f: 'deleted', v: stub.deleted }) as Node : null;
  }

  // Where a new child landed tells us whether the parent was missing before the first write.
  function placeBeforeWriting(parent: string) {
    for (const op of sent) {
      if (op.id === parent && writes(op)) break;
      if (op.t !== 'create' || op.again || op.node.parent !== parent || (was.get(op.id) && !savedCreate(op))) continue;
      const child = rows.get(op.id);
      if (isLive(child) && !child.st.move) return child.parent;
    }
    return undefined;
  }
  for (const id of was.keys()) {
    const [row, before] = [rows.get(id)!, was.get(id)];
    if (row.purged || !isLive(before) || (row.st.deleted ?? 0) <= (before.st.deleted ?? 0)) continue;
    const place = placeBeforeWriting(id);
    if (place === id) continue;
    let ops = sentTo.get(id) ?? [];
    if (!ops.some(writes)) {
      // A smaller retry can bring back the child before the edit that revived its parent.
      // Matching words alone could also be a regular restore on another device.
      const pending = waitingFor.get(id);
      if (place === undefined || !pending || row.deleted !== null || isMadeAlike(id) || row.created !== before.created) continue;
      if (pending.some((op) => op.t === 'purge' || op.t === 'create' || (op.t === 'set' && op.f === 'deleted'))) continue;
      const frozen = pending.filter((op) => (op.t === 'text' || op.t === 'file+' || op.t === 'file-') && mayHaveArrived(op));
      if (!frozen.some(writes)) continue;
      ops = [...ops, ...frozen];
    }
    // If the server has nothing more than what was written here, the rest was gone.
    const bare = edited(applyToRow(before, { op: '', t: 'purge', id, ts: 0 }), ops)!;
    if (sameContent(bare, row)) {
      const old = edited(before, ops)!;
      found.set(id, newest({ ...row, ...contentOf(old), updated: row.updated + 1 }, { ...old, updated: 0, st: { ...old.st, move: 0 } }));
    } else found.set(id, row);
  }
  // After those, because what was inside of them comes along.
  for (const id of was.keys()) if (rows.get(id)!.purged) find(id);
  // Nor did the server have the place for what was put into such a bullet, or was in there and has come back by itself.
  const moves = ids.flatMap((id): MoveOp[] => {
    const [row, mine] = [rows.get(id), asSent(id)];
    if (!row || !mine || row.parent === mine.parent || !(found.get(id) || found.get(mine.parent))) return [];
    // Nothing goes into the trash with it.
    if (!isShown(mine.parent)) return [];
    return [{ op: newId(), t: 'move', id, ts: mine.st.move ?? mine.created, parent: mine.parent, order: mine.order }];
  });
  // A child of a missing list lands in its grandparent. Moving that grandparent into the child
  // or one of its descendants would have made a loop. Retry that move after the child goes back.
  if (moves.length) {
    const repaired = new Map(moves.map((move) => [move.id, move.parent]));
    const last = new Map<string, MoveOp>();
    for (const op of [...sent, ...waiting]) if (op.t === 'move') last.set(op.id, op);
    for (const move of last.values()) {
      if (repaired.has(move.id)) continue;
      const row = rows.get(move.id);
      if (!isLive(row) || row.parent === move.parent || (row.st.move ?? 0) >= move.ts) continue;
      let throughRepair = false;
      let p = move.parent;
      for (let depth = 0; p !== ROOT && p !== move.id && depth < 10_000; depth++) {
        if (repaired.has(p)) throughRepair = true;
        p = rows.get(p)?.parent ?? ROOT;
      }
      if (p !== move.id || !throughRepair || !isShown(move.parent, repaired)) continue;
      if (mayHaveArrived(move)) retry.add(move.op);
      else if (sentTo.get(move.id)?.includes(move)) moves.push({ ...move, op: newId() });
    }
  }
  const comeBack = [...found.values()].filter((node) => node !== null && node !== rows.get(node.id)) as Node[];
  return { first: [...keep, ...offers(comeBack).map((op) => ({ ...op, ts: op.node.updated })), ...moves], retry };
}

/** Edits that give the server bullets that it does not have, each after the one that it is in. */
export function offers(nodes: Node[]): CreateOp[] {
  const known = new Map(nodes.map((n) => [n.id, n]));
  const depth = (node: Node): number => {
    let d = 0;
    for (let p = known.get(node.parent); p && d < 10_000; p = known.get(p.parent)) d++;
    return d;
  };
  return nodes.map((node) => ({ node, d: depth(node) })).sort((a, b) => a.d - b.d)
    .map(({ node }) => ({ op: newId(), t: 'create', id: node.id, ts: node.created, node: { ...node, seq: 0 }, again: true }));
}

const contentOf = ({ text, note, files, mirrorOf }: Node) => ({ text, note, files, mirrorOf });

function groupBy<K, T>(items: T[], key: (item: T) => K) {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}
