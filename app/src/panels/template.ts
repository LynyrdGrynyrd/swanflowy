import {
  CHECK_INS, insertTrees, isDay, isMadeAlike, isWithin, MOMENTS, NEWER, readFillUp, ROOT, vehicleOf, YEARLY,
  type Node, type Outline, type Tree,
} from '@swanflowy/core';
import { area, location } from './reviewEdits.ts';
import { templateText } from './templateText.ts';

interface Item extends Pick<Node, 'id' | 'parent' | 'order' | 'kind' | 'collapsed' | 'text' | 'note'> {
  depth: number;
  title: string;
  body: string;
}

interface Preview {
  root: string;
  day: string;
  path: string;
  rows: Item[];
  count: number;
  blocked?: string;
}

/** Check even folded descendants. Never offer a partial copy of a list we can't reproduce. */
export function readTemplate(o: Outline, root: string, day: string, openedIn?: string): Preview {
  const stop = (blocked: string): Preview => ({ root, day, path: '', rows: [], count: 0, blocked });
  if (!isDay(day)) return stop('Choose a valid date.');
  const source = o.get(root);
  if (!source || o.isDeleted(root)) return stop('This list is no longer here.');
  if (openedIn !== undefined && area(o, root) !== openedIn) return stop('This list moved to another area. Open it there.');
  if (isWithin(o, root, [CHECK_INS, MOMENTS, NEWER]) || (YEARLY.includes(source.parent) && /^20\d\d$/.test(source.text))) {
    return stop('Choose a plain list outside the app’s records.');
  }
  // A list shown as a table row through a mirror also owns the cells of that row.
  for (const p of o.ancestors(root)) {
    if (p.view !== 'list' || p.mirrorOf || o.mirrorsOf(p.id).some((id) => {
      const parent = o.get(id)!.parent;
      return parent !== ROOT && o.get(parent)?.view !== 'list';
    })) return stop('Choose a list outside a table or board.');
  }
  const siblings = o.children(source.parent);
  const index = siblings.indexOf(root);
  if (index < 0) return stop('This list is no longer here.');
  // The gap below the source is part of what the writer approved.
  const next = siblings[index + 1];
  const path = JSON.stringify([location(o, source), next, next && o.get(next)!.order]);
  const rows: Item[] = [];
  let count = 0;
  const stack = [{ id: root, depth: 0 }];
  while (stack.length) {
    const { id, depth } = stack.pop()!;
    const row = o.get(id)!;
    const { parent, order, kind, collapsed, text, note } = row;
    if (depth > 200) return stop('Choose a smaller list with at most 200 levels below its title.');
    if (isMadeAlike(id)) return stop('Choose a list without fixed pages or journal days.');
    if (row.mirrorOf) return stop('Choose a list without mirrors.');
    if (row.files.length) return stop('Choose a list without attachments.');
    if (readFillUp(text) || vehicleOf(row)) return stop('Choose a list without vehicles or fill-ups.');
    if (row.view !== 'list') return stop('Choose a list without tables or boards.');
    if (kind === 'todo' || row.done !== null || row.priority || row.lastDone != null) {
      return stop('Choose a list without to-dos, priorities or completed bullets.');
    }
    if (!['bullet', 'h1', 'h2', 'h3'].includes(kind)) return stop('Only plain bullets and headings can be used as a template.');
    const title = templateText(text, day, 'text');
    if (title.blocked) return stop(title.blocked);
    const body = templateText(note, day, 'note');
    if (body.blocked) return stop(body.blocked);
    rows.push({ id, parent, order, kind, collapsed, depth, text, note, title: title.text, body: body.text });
    count += title.count + body.count;
    const children = o.children(id);
    for (let i = children.length - 1; i >= 0; i--) stack.push({ id: children[i]!, depth: depth + 1 });
  }
  return { root, day, path, rows, count };
}

/** A date change can update the proposed words, but cannot approve a concurrent edit. */
export function sameSource(a: Preview, b: Preview) {
  return a.root === b.root && a.path === b.path && a.blocked === b.blocked && a.rows.length === b.rows.length &&
    a.rows.every((r, i) => {
      const s = b.rows[i]!;
      return r.id === s.id && r.parent === s.parent && r.order === s.order && r.kind === s.kind &&
        r.collapsed === s.collapsed && r.text === s.text && r.note === s.note;
    });
}

export function insertTemplate(o: Outline, preview: Preview) {
  if (preview.blocked) return;
  o.finishRename();
  const fresh = readTemplate(o, preview.root, preview.day);
  if (!sameSource(preview, fresh)) return;
  // Only ordinary creates reach other devices. Links keep their targets, and stars and history stay on the originals.
  const trees: Tree[] = [];
  const stack = [trees];
  for (const row of fresh.rows) {
    const children: Tree[] = [];
    stack[row.depth]!.push({ text: row.title, note: row.body, kind: row.kind, collapsed: row.collapsed, children });
    stack[row.depth + 1] = children;
  }
  const { ids, drafts } = insertTrees(o, trees, fresh.rows[0]!.parent, fresh.root);
  o.run(drafts);
  return ids[0];
}
