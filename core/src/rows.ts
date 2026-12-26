import type { Outline } from './outline.ts';
import type { SearchResult } from './search.ts';
import { ROOT, type Node } from './types.ts';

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
  /** Children are drawn as a board below the row instead of as rows. */
  board: boolean;
}

export interface RowOptions {
  showDone: boolean;
  /** Rows to keep on screen even though they are complete (just checked off). */
  linger?: ReadonlySet<string>;
  /** Bullets that have a page of their own. Only a search shows them here. */
  apart?: (id: string) => boolean;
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
  const board = content?.view === 'board' && !search && open;
  return { key, id, cid, depth: parent ? parent.depth + 1 : 0, parent, hasChildren, open, loop, board };
}

export interface BoardColumn {
  row: Row;
  cards: Row[];
}

/** Everything the current view shows: its lines, and the boards among them. */
export interface Layout {
  rows: Row[];
  /** Columns by the key of the row the board belongs to; '' when the opened bullet is a board itself. */
  boards: Map<string, BoardColumn[]>;
  byKey: Map<string, Row>;
}

export function layout(o: Outline, rootCid: string, options: RowOptions): Layout {
  const out: Layout = { rows: [], boards: new Map(), byKey: new Map() };
  const list = (cid: string, parent: Row | null): Row[] => {
    const rows: Row[] = [];
    for (const id of o.children(cid)) {
      const row = makeRow(o, id, parent, rootCid, options);
      if (!row) continue;
      out.byKey.set(row.key, row);
      rows.push(row);
    }
    return rows;
  };
  const board = (cid: string, parent: Row | null) => {
    out.boards.set(parent?.key ?? '', list(cid, parent).map((row) => ({ row, cards: row.loop ? [] : list(row.cid, row) })));
  };
  const add = (cid: string, parent: Row | null) => {
    for (const row of list(cid, parent)) {
      out.rows.push(row);
      if (row.board) board(row.cid, row);
      else if (row.open) add(row.cid, row);
    }
  };
  if (rootCid !== ROOT && !options.search && o.get(rootCid)?.view === 'board') board(rootCid, null);
  else add(rootCid, null);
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
