import type { Outline } from './outline.ts';
import type { SearchResult } from './search.ts';
import type { Node } from './types.ts';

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
  search?: SearchResult | null;
}

export function childKey(parent: Row | null, id: string): string {
  if (!parent) return id;
  const cut = parent.key.lastIndexOf('>') + 1;
  return (parent.id === parent.cid ? parent.key.slice(0, cut) : parent.key + '>') + id;
}

export function isHidden(node: Node, options: RowOptions): boolean {
  return node.done !== null && !options.showDone && !options.linger?.has(node.id);
}

export function makeRow(o: Outline, id: string, parent: Row | null, rootCid: string, options: RowOptions): Row | null {
  const node = o.get(id);
  if (!node) return null;
  const cid = o.contentId(id);
  const content = o.get(cid);
  const key = childKey(parent, id);
  const { search } = options;
  if (search ? !search.shown.has(key) && !(parent && search.expanded.has(parent.key)) && !search.keep.has(id)
    : content && isHidden(content, options)) return null;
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

/** The visible lines under `rootCid`, top to bottom. */
export function flatten(o: Outline, rootCid: string, options: RowOptions): Row[] {
  const out: Row[] = [];
  const add = (cid: string, parent: Row | null) => {
    for (const id of o.children(cid)) {
      const row = makeRow(o, id, parent, rootCid, options);
      if (!row) continue;
      out.push(row);
      if (row.open && !row.board) add(row.cid, row);
    }
  };
  add(rootCid, null);
  return out;
}
