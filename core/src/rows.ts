import { listedChildren } from './moments.ts';
import type { Outline } from './outline.ts';
import type { SearchResult } from './search.ts';
import { ROOT, type Node, type ViewMode } from './types.ts';

/** One visible line. The same bullet can be on several lines through mirrors, so lines have their own key. */
export interface Row {
  key: string;
  id: string;
  /** Id of the node whose text and children are shown (differs from `id` for mirrors). */
  cid: string;
  depth: number;
  /** The row this one is shown under; null at the top level of the current view. */
  parent: Row | null;
  hasChildren: boolean;
  open: boolean;
  /** A mirror shown somewhere inside its own original: not expandable, or it would never end. */
  loop: boolean;
  /** As a board or a table, the children are drawn below the row instead of as rows. */
  view: ViewMode;
}

export interface RowOptions {
  showDone: boolean;
  /** Rows to keep on screen even though they are complete (just checked off). */
  linger?: ReadonlySet<string>;
  /** Bullets that have a page of their own. Only a search shows them here. */
  apart?: (id: string) => boolean;
  /** Show these rows as a list, even if the usual board or table is in Trash. */
  top?: readonly string[];
  search?: SearchResult | null;
}

export const childKey = (parent: Row | null, id: string): string => (parent ? keysUnder(parent) : '') + id;

/** What the keys of all children of a row start with. */
export const keysUnder = ({ key, id, cid }: Pick<Row, 'key' | 'id' | 'cid'>): string =>
  id === cid ? key.slice(0, key.lastIndexOf('>') + 1) : `${key}>`;

function isHidden(node: Node, options: RowOptions): boolean {
  return node.done !== null && !options.showDone && !options.linger?.has(node.id);
}

function makeRow(o: Outline, id: string, parent: Row | null, rootCid: string, options: RowOptions): Row | null {
  const key = childKey(parent, id);
  const { search } = options;
  if (search && !search.shown.has(key) && !(parent && search.expanded.has(parent.key)) && !search.keep.has(id)) return null;
  const node = o.get(id);
  if (!node) return null;
  const cid = node.mirrorOf ?? id;
  const content = cid === id ? node : o.get(cid);
  if (!search && ((content && isHidden(content, options)) || options.apart?.(id))) return null;
  let loop = cid === rootCid && id !== cid;
  for (let p = parent; p && !loop; p = p.parent) loop = p.cid === cid;
  const kids = o.children(cid);
  const hasChildren = kids.length > 0 && !loop;
  const open =
    hasChildren &&
    (search
      ? search.expanded.has(key) || kids.some((k) => search.keep.has(k) || search.shown.has(childKey({ key, id, cid } as Row, k)))
      : !node.collapsed);
  const view = content && !search && open ? content.view : 'list';
  return { key, id, cid, depth: parent ? parent.depth + 1 : 0, parent, hasChildren, open, loop, view };
}

export interface BoardColumn {
  row: Row;
  cards: Row[];
}

/** The text of the row itself is its first cell, and what is in it are the others. */
export interface TableRow {
  row: Row;
  cells: Row[];
}

/** Everything the current view shows: its lines, and the boards and tables among them. */
export interface Layout {
  rows: Row[];
  /** Columns by the key of the row the board belongs to; '' when the opened bullet is a board itself. */
  boards: Map<string, BoardColumn[]>;
  /** The same for tables. */
  tables: Map<string, TableRow[]>;
  byKey: Map<string, Row>;
}

export function layout(o: Outline, rootCid: string, options: RowOptions): Layout {
  const out: Layout = { rows: [], boards: new Map(), tables: new Map(), byKey: new Map() };
  const all = { ...options, showDone: true, apart: undefined };
  /** `fixed` is how many of the first stay when they are completed. */
  const list = (cid: string, parent: Row | null, fixed = 0): Row[] => {
    const rows: Row[] = [];
    const ids = !parent && options.top ? options.top : listedChildren(o, cid);
    for (const [i, id] of ids.entries()) {
      const row = makeRow(o, id, parent, rootCid, i < fixed ? all : options);
      if (!row) continue;
      out.byKey.set(row.key, row);
      rows.push(row);
    }
    return rows;
  };
  const board = (cid: string, parent: Row | null) => {
    out.boards.set(parent?.key ?? '', list(cid, parent).map((row) => ({ row, cards: row.loop ? [] : list(row.cid, row) })));
  };
  // Without its header, the next row would be one. Without one of its cells, the others would be in the wrong columns.
  const table = (cid: string, parent: Row | null) => {
    out.tables.set(parent?.key ?? '', list(cid, parent, 1).map((row) => ({ row, cells: row.loop ? [] : list(row.cid, row, Infinity) })));
  };
  const add = (cid: string, parent: Row | null, view?: ViewMode): void => {
    if (view === 'board') return board(cid, parent);
    if (view === 'table') return table(cid, parent);
    for (const row of list(cid, parent)) {
      out.rows.push(row);
      if (row.open) add(row.cid, row, row.view);
    }
  };
  add(rootCid, null, rootCid === ROOT || options.search || options.top ? 'list' : o.get(rootCid)?.view);
  return out;
}

/**
 * Selecting from one row to another selects whole bullets: the run of siblings
 * that covers both ends.
 */
export function siblingsBetween(all: Iterable<Row>, a: Row, b: Row): Row[] {
  const chain = (r: Row) => {
    const out = [r];
    for (let p = r.parent; p; p = p.parent) out.unshift(p);
    return out;
  };
  const [ca, cb] = [chain(a), chain(b)];
  let i = 0;
  while (i < ca.length - 1 && i < cb.length - 1 && ca[i]!.key === cb[i]!.key) i++;
  const [from, to] = [ca[i]!, cb[i]!];
  const siblings = [...all].filter((r) => r.parent?.key === from.parent?.key);
  const [x, y] = [siblings.findIndex((r) => r.key === from.key), siblings.findIndex((r) => r.key === to.key)];
  return siblings.slice(Math.min(x, y), Math.max(x, y) + 1);
}
