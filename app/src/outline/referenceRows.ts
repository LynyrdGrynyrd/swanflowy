import { hiddenFrom, inWords, isPage, isShared, isWithin, keysUnder, nameOfList, NOTES, ROOT, type Node, type Outline } from '@swanflowy/core';

const hidden = hiddenFrom({ journal: false });
const title = (n: Node) => (n.kind === 'code' ? n.text : inWords(n.text)) || nameOfList(n.id) || 'Untitled';

function ordinary(o: Outline, id: string, child = false) {
  const node = o.get(id);
  if (!node || node.view !== 'list' || isShared(id)) return;
  // Direct children come from a live list whose path we already checked.
  if (child) return isPage(id, hidden) ? undefined : node;
  if (o.isDeleted(id) || isWithin(o, id, hidden)) return;
  if (o.ancestors(id).some((p) => p.view !== 'list' || p.mirrorOf)) return;
  return node;
}

/** Check both places. A mirror of a mirror has no ordinary original here. */
function source(o: Outline, id: string, child = false) {
  const row = ordinary(o, id, child);
  if (!row?.mirrorOf) return row;
  const original = ordinary(o, row.mirrorOf);
  if (original && !original.mirrorOf) return original;
}

export const canReference = (o: Outline, id: string) => !!source(o, id);

interface ReferenceRow {
  key: string;
  text: string;
  note: string;
  depth: number;
  hasChildren: boolean;
  done: boolean;
}

/** Read one batch without changing any folds in the editor. */
export function readReference(o: Outline, id: string, folded: ReadonlySet<string>, limit: number) {
  const root = source(o, id);
  if (!root) return;
  const path = o.ancestors(id).filter((p) => p.id !== NOTES || p.parent !== ROOT).map(title);
  const rows: ReferenceRow[] = [];
  const stack: { id: string; via: string; next: number; row?: ReferenceRow }[] = [{ id: root.id, via: '', next: 0 }];
  const parents = new Set([root.id]);
  const leave = () => parents.delete(stack.pop()!.id);
  let more = false;
  while (stack.length) {
    const level = stack.at(-1)!;
    const child = o.children(level.id)[level.next++];
    if (!child) {
      leave();
      continue;
    }
    const node = source(o, child, true);
    if (!node || parents.has(node.id)) continue;
    // Only a readable child earns a fold button, even at the end of a batch.
    if (level.row) {
      level.row.hasChildren = true;
      if (folded.has(level.row.key)) {
        leave();
        continue;
      }
    }
    if (rows.length >= limit) {
      more = true;
      break;
    }
    const key = level.via + child;
    const row = { key, text: title(node), note: inWords(node.note), depth: stack.length - 1, hasChildren: false, done: node.done !== null };
    rows.push(row);
    parents.add(node.id);
    stack.push({ id: node.id, via: keysUnder({ key, id: child, cid: node.id }), next: 0, row });
  }
  return { path, title: title(root), note: inWords(root.note), rows, more };
}
