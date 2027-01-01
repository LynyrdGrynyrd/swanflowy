import { canMove, CHECK_INS, inWords, isMadeAlike, isMoments, isWithin, moveTo, NEWER, ROOT, type Outline } from '@swanflowy/core';
import { area, location } from './reviewEdits.ts';

/** Cheap enough for the menu. Check individual rows only when the writer asks for a preview. */
export function canSortList(o: Outline, root: string) {
  const list = o.get(root);
  if (!list || list.mirrorOf || list.view !== 'list' || o.children(root).length < 2 || o.isDeleted(root)) return false;
  if (isMadeAlike(root) || isMoments(o, root) || isWithin(o, root, [CHECK_INS, NEWER])) return false;
  // Zooming into a table row or board column, even via a mirror, must not reorder the cells or cards.
  return [root, ...o.mirrorsOf(root)].every((id) => {
    const parent = o.get(id)!.parent;
    return parent === ROOT || o.get(parent)?.view === 'list';
  });
}

interface Item {
  id: string;
  order: string;
  source: string;
  title: string;
  position: number;
  done: boolean;
}

interface List {
  root: string;
  path: string;
  rows: Item[];
  blocked?: string;
}

/** The child array itself changes in place on sync. Keep the positions the writer reviewed. */
export function readList(o: Outline, root: string, showDone: boolean, openedIn?: string): List {
  const stop = (blocked: string): List => ({ root, path: '', rows: [], blocked });
  if (!canSortList(o, root)) return stop('Open a plain list with at least two bullets.');
  const ids = o.children(root);
  const here = area(o, root);
  if (openedIn !== undefined && here !== openedIn) return stop('This list moved to another area. Open it there to sort it.');
  const rows: Item[] = [];
  for (const id of ids) {
    const row = o.get(id)!;
    const content = o.content(id);
    if (!content || content.mirrorOf || (row.mirrorOf && area(o, content.id) !== here)) {
      return stop('A mirror points outside this area or its original is unavailable.');
    }
    if (isMadeAlike(id)) return stop('This list includes a fixed bullet that must stay in place.');
    if (!showDone && content.done !== null) return stop('Turn on Show completed to review every bullet before sorting.');
    const title = (content.kind === 'code' ? content.text : inWords(content.text)).trim();
    rows.push({ position: rows.length + 1, id, order: row.order, source: content.id, title, done: content.done !== null });
  }
  if (!canMove(o, ids, root)) return stop('A mirror points back to this list.');
  return { root, path: location(o, o.get(root)!), rows };
}

export function sameList(before: List, now: List) {
  return before.root === now.root && before.path === now.path && before.blocked === now.blocked &&
    before.rows.length === now.rows.length && before.rows.every((row, i) => {
      const next = now.rows[i]!;
      return row.id === next.id && row.source === next.source && row.order === next.order &&
        row.title === next.title && row.done === next.done;
    });
}

export function inOrder(rows: Item[], descending: boolean, locale?: string) {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'accent' });
  // Stable in both directions. Reversing a sorted array would also reverse ties and bring blanks to the top.
  return [...rows].sort((a, b) => {
    if (!a.title || !b.title) return Number(!a.title) - Number(!b.title);
    return descending ? collator.compare(b.title, a.title) : collator.compare(a.title, b.title);
  });
}

export function applySort(o: Outline, list: List, next: Item[], showDone: boolean) {
  if (list.blocked || next.length !== list.rows.length || next.every((row, i) => row.id === list.rows[i]?.id)) return false;
  const members = new Set(list.rows);
  if (!next.every((row) => members.delete(row))) return false;
  o.finishRename();
  if (!sameList(list, readList(o, list.root, showDone))) return false;
  // Send the reviewed order as ordinary moves. Other devices need neither the locale nor the comparison.
  const drafts = moveTo(o, next.map((row) => row.id), list.root, null);
  if (!drafts.length) return false;
  o.run(drafts, { guardMoves: true });
  return true;
}
