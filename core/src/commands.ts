import { nextDate } from './dates.ts';
import { newId } from './id.ts';
import { orderBetween, ordersBetween } from './order.ts';
import type { Outline } from './outline.ts';
import { dueIn } from './text.ts';
import { ROOT, type Draft, type Node } from './types.ts';

/** Which completed bullets to skip over: moves should follow what is on screen. */
export type Visible = (id: string) => boolean;
const everything: Visible = () => true;

export function blankNode(id: string, parent: string, order: string, init: Partial<Node> = {}): Node {
  const now = Date.now();
  return {
    text: '', note: '', files: [], done: null, collapsed: false, starred: null, kind: 'bullet', view: 'list',
    deleted: null, mirrorOf: null, created: now, updated: now, st: {}, seq: 0, ...init, id, parent, order,
  };
}

export function create(parent: string, order: string, init: Partial<Node> = {}): { id: string; draft: Draft } {
  const id = newId();
  return { id, draft: { t: 'create', id, node: blankNode(id, parent, order, init) } };
}

const orderOf = (o: Outline, id: string | undefined) => (id === undefined ? null : o.get(id)!.order);

/** Sort key for the place after `after` (or first, when null) among the children of `parent`. */
export function orderAfter(o: Outline, parent: string, after: string | null): string {
  const kids = o.children(parent);
  const i = after === null ? -1 : kids.indexOf(after);
  return orderBetween(orderOf(o, kids[i]), orderOf(o, kids[i + 1]));
}

export function orderLast(o: Outline, parent: string): string {
  return orderBetween(orderOf(o, o.children(parent).at(-1)), null);
}

/** Consecutive keys for `n` nodes placed after `after`, ignoring the nodes that are being moved. */
function ordersAt(o: Outline, parent: string, after: string | null, n: number, moving: ReadonlySet<string>): string[] {
  const kids = o.children(parent).filter((k) => !moving.has(k));
  const i = after === null ? -1 : kids.indexOf(after);
  return ordersBetween(orderOf(o, kids[i]), orderOf(o, kids[i + 1]), n);
}

/** Whether `ids` can be placed under `parent` without ending up inside themselves. */
export function canMove(o: Outline, ids: readonly string[], parent: string): boolean {
  return ids.every((id) => !o.isInside(parent, id) && !(o.get(id)?.mirrorOf && o.isInside(parent, o.get(id)!.mirrorOf!)));
}

export function moveTo(o: Outline, ids: readonly string[], parent: string, after: string | null): Draft[] {
  if (!canMove(o, ids, parent)) return [];
  const orders = ordersAt(o, parent, after, ids.length, new Set(ids));
  return ids.map((id, i) => ({ t: 'move', id, parent, order: orders[i]! }));
}

/** Make the bullets children of the bullet above them. */
export function indent(o: Outline, ids: readonly string[], visible: Visible = everything): Draft[] {
  const first = o.get(ids[0]!);
  if (!first) return [];
  const siblings = o.children(first.parent).filter((k) => visible(k) || k === first.id);
  const above = siblings[siblings.indexOf(first.id) - 1];
  if (above === undefined) return [];
  const target = o.contentId(above);
  const drafts = moveTo(o, ids, target, o.children(target).at(-1) ?? null);
  if (drafts.length && o.get(above)!.collapsed) drafts.push({ t: 'set', id: above, f: 'collapsed', v: false });
  return drafts;
}

/** Move the bullets out one level, to just after `parentRow`, the bullet they are shown under. */
export function outdent(o: Outline, ids: readonly string[], parentRow: string): Draft[] {
  const parent = o.get(parentRow);
  return parent ? moveTo(o, ids, parent.parent, parentRow) : [];
}

/**
 * Move a run of siblings one place up or down. At the end of their list they
 * hop to the neighbouring list of the bullet they are shown under.
 */
export function shift(
  o: Outline, ids: readonly string[], dir: -1 | 1, parentRow: string | null, visible: Visible = everything,
): Draft[] {
  const edge = o.get(dir < 0 ? ids[0]! : ids.at(-1)!);
  if (!edge) return [];
  const moving = new Set(ids);
  const siblings = o.children(edge.parent).filter((k) => moving.has(k) || visible(k));
  const next = siblings[siblings.indexOf(edge.id) + dir];
  if (next !== undefined) {
    const all = o.children(edge.parent);
    return moveTo(o, ids, edge.parent, dir > 0 ? next : (all[all.indexOf(next) - 1] ?? null));
  }
  const holder = parentRow === null ? undefined : o.get(parentRow);
  if (!holder) return [];
  const uncles = o.children(holder.parent).filter((k) => visible(k) || k === holder.id);
  const uncle = uncles[uncles.indexOf(holder.id) + dir];
  if (uncle === undefined) return [];
  const target = o.contentId(uncle);
  const drafts = moveTo(o, ids, target, dir > 0 ? null : (o.children(target).at(-1) ?? null));
  if (drafts.length && o.get(uncle)!.collapsed) drafts.push({ t: 'set', id: uncle, f: 'collapsed', v: false });
  return drafts;
}

/**
 * Delete bullets with everything under them. If something being deleted is
 * still mirrored elsewhere, the original moves to where that mirror was, so
 * the other place keeps its content.
 */
export function remove(o: Outline, ids: readonly string[]): Draft[] {
  const drafts: Draft[] = [];
  const now = Date.now();
  const going = (id: string) => ids.some((top) => o.isInside(id, top));
  const rescued = new Set<string>();
  for (const id of ids) {
    for (const node of [o.get(id)!, ...o.walk(id)]) {
      if ([...rescued].some((r) => o.isInside(node.id, r))) continue;
      const heir = o.mirrorsOf(node.id).find((m) => !going(m));
      if (heir === undefined) continue;
      drafts.push(...takePlaceOf(o, node, heir, now));
      rescued.add(node.id);
    }
    if (!rescued.has(id)) drafts.push({ t: 'set', id, f: 'deleted', v: now });
  }
  return drafts;
}

/** Puts a bullet where one of its mirrors is, so that it lives on there. */
function takePlaceOf(o: Outline, node: Node, mirror: string, now: number): Draft[] {
  const place = o.get(mirror)!;
  const drafts: Draft[] = [
    { t: 'set', id: mirror, f: 'deleted', v: now },
    { t: 'move', id: node.id, parent: place.parent, order: place.order },
  ];
  if (node.deleted !== null) drafts.push({ t: 'set', id: node.id, f: 'deleted', v: null });
  if (node.collapsed !== place.collapsed) drafts.push({ t: 'set', id: node.id, f: 'collapsed', v: place.collapsed });
  return drafts;
}

export function restore(o: Outline, id: string): Draft[] {
  const node = o.get(id);
  if (!node) return [];
  const drafts: Draft[] = [];
  // Move first: undoing this must mark the bullet deleted before putting it back
  // under a deleted parent, or that would look like new work there and revive it.
  if (node.parent !== ROOT && (!o.get(node.parent) || o.isDeleted(node.parent))) {
    drafts.push({ t: 'move', id, parent: ROOT, order: orderAfter(o, ROOT, null) });
  }
  drafts.push({ t: 'set', id, f: 'deleted', v: null });
  return drafts;
}

/**
 * Remove a deleted subtree for good. Bullets that had been deleted from it
 * earlier are separate entries in the trash, and stay there; those that still
 * show elsewhere through a mirror move there. Children go first; the server
 * refuses to orphan anything.
 */
export function purge(o: Outline, id: string): Draft[] {
  const drafts: Draft[] = o.deletedInside(id).map((x) => ({ t: 'move', id: x, parent: ROOT, order: o.get(x)!.order }));
  const all: string[] = [];
  const rescued: string[] = [];
  for (const node of [o.get(id)!, ...o.walk(id)]) {
    if (rescued.some((r) => o.isInside(node.id, r))) continue;
    const heir = o.mirrorsOf(node.id)[0];
    if (heir === undefined) all.push(node.id);
    else {
      drafts.push(...takePlaceOf(o, node, heir, Date.now()));
      rescued.push(node.id);
    }
  }
  return drafts.concat(all.reverse().map((x) => ({ t: 'purge', id: x })));
}

export function toggleDone(o: Outline, ids: readonly string[], now = new Date()): Draft[] {
  const targets = [...new Set(ids.map((id) => o.contentId(id)))];
  return setDone(o, targets, targets.some((id) => o.get(id)?.done === null), now);
}

/** Completing something that repeats moves it to its next date, with everything inside open again. */
export function setDone(o: Outline, ids: readonly string[], done: boolean, now = new Date()): Draft[] {
  return ids.flatMap((id): Draft[] => {
    const node = o.get(id);
    if (!node || (node.done !== null) === done) return [];
    const due = done ? dueIn(node) : null;
    const next = due?.repeat ? nextDate(due.date, due.repeat, now) : null;
    if (!due || !next) return [{ t: 'set', id, f: 'done', v: done ? now.getTime() : null }];
    const text = node[due.field];
    const v = `${text.slice(0, due.start)}@${next} ${due.repeat}${text.slice(due.end)}`;
    const inside = [...o.walk(id)].filter((n) => n.done !== null);
    return [{ t: 'text', id, f: due.field, base: text, v }, ...inside.map((n): Draft => ({ t: 'set', id: n.id, f: 'done', v: null }))];
  });
}

/** Collapse or expand a bullet and everything under it. */
export function setCollapsedDeep(o: Outline, id: string, collapsed: boolean): Draft[] {
  const nodes = [...(id === ROOT ? [] : [o.get(id)!]), ...o.walk(o.contentId(id))];
  return nodes
    .filter((n) => n.collapsed !== collapsed && o.children(o.contentId(n.id)).length > 0)
    .map((n) => ({ t: 'set', id: n.id, f: 'collapsed', v: collapsed }));
}

export interface Tree extends Partial<Omit<Node, 'id' | 'parent' | 'order' | 'seq' | 'st' | 'purged'>> {
  children: Tree[];
  /** Id in the file this came from, so that mirrors and links between imported bullets keep working. */
  ref?: string;
  mirrorRef?: string;
}

/** Insert a tree of new bullets. Returns the ids of its top level. */
export function insertTrees(
  o: Outline, trees: Tree[], parent: string, after: string | null,
): { drafts: Draft[]; ids: string[] } {
  const drafts: Draft[] = [];
  const renamed = new Map<string, string>();
  const assign = (list: Tree[]) => {
    for (const t of list) {
      if (t.ref) renamed.set(t.ref, newId());
      assign(t.children);
    }
  };
  assign(trees);
  const relink = (s: string) => s.replace(/\]\(#\/(\w+)\)/g, (all, id) => (renamed.has(id) ? `](#/${renamed.get(id)})` : all));
  const add = (list: Tree[], under: string, orders: string[]): string[] =>
    list.map(({ children, ref, mirrorRef, ...init }, i) => {
      const id = (ref && renamed.get(ref)) || newId();
      const source = mirrorRef && renamed.get(mirrorRef);
      const node = blankNode(id, under, orders[i]!, init);
      if (renamed.size) {
        node.text = relink(node.text);
        node.note = relink(node.note);
      }
      if (source) Object.assign(node, { mirrorOf: source, text: '', note: '' });
      drafts.push({ t: 'create', id, node });
      if (children.length) add(children, id, ordersBetween(null, null, children.length));
      return id;
    });
  const ids = add(trees, parent, ordersAt(o, parent, after, trees.length, new Set()));
  return { drafts, ids };
}

/** Copy of a bullet with everything under it, ready for insertTrees. */
export function toTree(o: Outline, id: string): Tree {
  const { id: _i, parent: _p, order: _o, seq: _s, st: _st, ...rest } = o.get(id)!;
  return { ...rest, files: rest.files.map((f) => ({ ...f, id: newId() })), children: o.children(id).map((k) => toTree(o, k)) };
}

export function mirror(o: Outline, id: string, parent: string, after: string | null): { drafts: Draft[]; id: string } {
  const made = create(parent, orderAfter(o, parent, after), { mirrorOf: o.contentId(id), collapsed: true });
  return { drafts: [made.draft], id: made.id };
}
