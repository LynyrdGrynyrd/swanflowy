import type { LucideIcon } from 'lucide-react';
import { LISTS, NOTES, ROOT, siblingsBetween, type Draft, type Layout, type Row, type SearchResult, type TableRow, type TextField } from '@swanflowy/core';
import { outline } from './data/engine.ts';
import { createStore } from './store.ts';
import { redraw, toast, ui } from './ui.ts';

/** What is on screen right now. Set by the outline view; read by keyboard and pointer handlers. */
export const live: { layout: Layout; search: SearchResult | null } = {
  layout: { rows: [], boards: new Map(), tables: new Map(), byKey: new Map() }, search: null,
};

export interface Suggestion {
  label: string;
  icon?: LucideIcon;
  detail?: string;
  /** From the owner's contacts, which can be forgotten while the list is open. */
  isPerson?: true;
  pick: () => void;
}
/** The little list that appears while typing # @ / [[ or ((. */
export const suggest = createStore({ box: undefined as HTMLElement | undefined, items: [] as Suggestion[], index: 0, chosen: false, x: 0, y: 0, top: 0 });

/** Bullets checked off a moment ago: shown a little longer, so that they do not vanish under the finger. */
export const linger = new Set<string>();

/** The key of the opened bullet's own row, at the top of the page. */
export const TITLE = 'title';
/** It can be edited like any other, but it has no place among the rows: it cannot be moved, selected or deleted there. */
export const isTitle = (row: Row) => row.key === TITLE;
export const titleRow = (id: string): Row =>
  ({ key: TITLE, id, cid: id, depth: -1, parent: null, hasChildren: false, open: true, loop: false, view: 'list' });

// ---- rows -----------------------------------------------------------------------

/** Built-in lists have their own menu entries. Show ordinary top-level items alongside Notes. */
export const isApart = (id: string) => id in LISTS && outline.get(id)?.parent === ROOT;

/** Only items from Home are editable here until the owner restores Notes. */
export const onDeletedNotes = (root: string) => root === NOTES && outline.isDeleted(root);

/** Which bullets can be seen now: the others should not get in the way of moving these. A search shows only some, also completed ones. */
export function visible(): (id: string) => boolean {
  if (live.search) {
    const shown = new Set([...live.layout.byKey.values()].map((r) => r.id));
    return (id) => shown.has(id);
  }
  const { showDone } = ui.get();
  return (id) => (showDone || linger.has(id) || outline.content(id)?.done === null) && !isApart(id);
}

export function rowOf(key: string): Row | undefined {
  const { root, page } = ui.get();
  if (page !== 'outline') {
    // Lists such as Today name a bullet by its id, and what is in the trash is on none of them. The actions for rows work on this.
    return outline.isDeleted(key) ? undefined : { key, id: key, cid: key, depth: 0, parent: null, hasChildren: false, open: false, loop: false, view: 'list' };
  }
  if (key === TITLE) return onDeletedNotes(root) ? undefined : titleRow(root);
  return live.layout.byKey.get(key);
}

/** Whether a row is drawn as a column of a board; the rows in it are its cards. */
export const isColumn = (row: Row) => live.layout.boards.get(row.parent?.key ?? '')?.some((c) => c.row.key === row.key) ?? false;
export const isCard = (row: Row) => row.parent !== null && isColumn(row.parent);

export interface Place {
  rows: TableRow[];
  /** Which row of the table, and which cell in it: 0 is the text of the row itself. */
  at: number;
  column: number;
}
/** Where a bullet is in the table that it is drawn in, as a row or as a cell; null for all others. */
export function placeOf(row: Row): Place | null {
  for (const line of [row, row.parent]) {
    const rows = (line && live.layout.tables.get(line.parent?.key ?? '')) ?? [];
    const at = rows.findIndex((r) => r.row.key === line?.key);
    // A row is not one of its own cells, which gives 0.
    if (at >= 0) return { rows, at, column: 1 + rows[at]!.cells.findIndex((c) => c.key === row.key) };
  }
  return null;
}
export const widthOf = (rows: TableRow[]) => 1 + Math.max(0, ...rows.map((r) => r.cells.length));

/** What is picked, in the order of the page: `byKey` has all children of a bullet before what is in them. */
function pickedRows(picked: ReadonlySet<string>): Row[] {
  const { rows, boards, tables } = live.layout;
  const below = (key: string) => [...(boards.get(key) ?? []).flatMap((c) => [c.row, ...c.cards]), ...(tables.get(key) ?? []).flatMap((r) => [r.row, ...r.cells])];
  return [...below(''), ...rows.flatMap((r) => [r, ...below(r.key)])].filter((r) => picked.has(r.key));
}

/** The bullets that are selected as a whole. Those that were picked can be anywhere on the page. */
export function selectedRows(): Row[] {
  const { selection, picked } = ui.get();
  if (picked) return pickedRows(new Set(picked));
  const a = selection && live.layout.byKey.get(selection.anchor);
  const b = selection && live.layout.byKey.get(selection.head);
  return a && b ? siblingsBetween(live.layout.byKey.values(), a, b) : [];
}

/**
 * For what takes a bullet along with everything in it, such as moving: without the rows inside another one of them, and
 * with a bullet that a mirror shows once more only once.
 */
export function outermost(rows: Row[]): Row[] {
  const keys = new Set(rows.map((r) => r.key));
  const isInside = ({ parent }: Row): boolean => parent !== null && (keys.has(parent.key) || isInside(parent));
  const seen = new Set<string>();
  return rows.filter((r) => !isInside(r) && !seen.has(r.id) && seen.add(r.id));
}

// ---- caret ------------------------------------------------------------------------

export interface FocusTarget {
  id: string;
  /** Preferred row when the bullet is shown in several places. */
  key?: string;
  field?: TextField;
  at?: number | 'end';
  /** Where the selected words end, if there are any. */
  to?: number;
}
// Only the cursor, in this tab. Never store words from a private page.
export const lastPlace: { cursor?: FocusTarget } = {};
let wanted: FocusTarget | null = null;

export function focusLater(target: FocusTarget) {
  // Only the outline has a caret to place.
  const { page, editing, refocus } = ui.get();
  if (page !== 'outline') return;
  wanted = target;
  // A different editor may have to be drawn first. A search can also have new matches to keep.
  if (!live.search && editing && editing.key === target.key && editing.field === (target.field ?? 'text')) {
    ui.set({ refocus: refocus + 1 });
  } else redraw();
}

export function takeFocus(): FocusTarget | null {
  const target = wanted;
  wanted = null;
  return target;
}

export const peekFocus = () => wanted;

/** Where the caret is, to come back to. */
export const caretNow = () => outline.focusProbe() as FocusTarget | null;

/**
 * A mirror can be back while its original is still in the trash. What is done to it would change the original in there. That is
 * only for the page of the original itself, and for an edit that also takes something out of the trash, like a day.
 */
const isForTrash = (drafts: Draft[]) => !drafts.some((d) => d.t === 'set' && d.f === 'deleted' && d.v === null) && drafts.some((d) =>
  (d.t === 'text' || d.t === 'file+' || d.t === 'file-' || (d.t === 'set' && d.f !== 'deleted' && d.f !== 'collapsed')) &&
  outline.mirrorsOf(d.id).length > 0 && outline.isDeleted(d.id) && d.id !== ui.get().root);

/** Makes an edit, and then puts the caret where it belongs. Returns whether it did. */
export function run(drafts: Draft[], focus?: FocusTarget): boolean {
  if (!drafts.length) return false;
  if (isForTrash(drafts)) {
    toast('The original is in the trash');
    return false;
  }
  for (const d of drafts) if (d.t === 'create' || d.t === 'move') live.search?.keep.add(d.id);
  outline.run(drafts);
  if (focus) focusLater(focus);
  return true;
}
