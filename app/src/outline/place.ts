import { insertTrees, mirror, moveTo, plainText, remove, ROOT, type Draft, type Row } from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { reveal } from '../address.ts';
import { run } from '../screen.ts';
import { toast, ui } from '../ui.ts';

/** Turn the row into a mirror of `source`, or put the mirror below it when the row has text of its own. */
export function mirrorInto(row: Row, text: string, source: string) {
  const node = outline.get(row.cid)!;
  const parent = outline.get(row.id)?.parent;
  if (parent === undefined || row.key === 'title') return toast('Start a new bullet for the mirror');
  if (outline.isInside(parent, outline.contentId(source))) return toast('A bullet can’t be mirrored inside itself');
  const made = mirror(outline, source, parent, row.id);
  const empty = !text && !node.note && !node.files.length && !outline.children(row.cid).length && row.id === row.cid;
  const tidy: Draft[] = empty ? remove(outline, [row.id]) : [{ t: 'text', id: row.cid, f: 'text', base: node.text, v: text }];
  run([...made.drafts, ...tidy], { id: made.id, at: 'end' });
}

/** Put mirrors of the bullets at the top of another list. */
export function mirrorTo(ids: string[], target: string) {
  const sources = ids.map((id) => outline.contentId(id));
  if (sources.some((id) => outline.isInside(target, id))) return toast('A bullet can’t be mirrored inside itself');
  const { drafts, ids: made } = insertTrees(outline, sources.map((mirrorOf) => ({ mirrorOf, collapsed: true, children: [] })), target, null);
  run(drafts);
  ui.set({ selection: null });
  toast(`Mirrored to ${nameOf(target)}`, { label: 'Show', run: () => reveal(made[0]!) });
}

export function moveInto(ids: string[], target: string) {
  const drafts = moveTo(outline, ids, target, null);
  if (!drafts.length) return toast('A bullet can’t be moved inside itself');
  run(drafts);
  ui.set({ selection: null });
  toast(`Moved to ${nameOf(target)}`, { label: 'Show', run: () => reveal(ids[0]!) });
}

const nameOf = (id: string) => (id === ROOT ? 'Home' : plainText(outline.get(id)!.text) || 'an empty bullet');
