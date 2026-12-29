import { insertTrees, isBlank, mirror, moveTo, openList, remove, type Draft, type Row } from '@swanflowy/core';
import { reveal } from '../address.ts';
import { outline } from '../data/engine.ts';
import { isTitle, placeOf, run } from '../screen.ts';
import { toast, ui, UNSELECTED } from '../ui.ts';
import { nameOf } from './names.ts';

/** Turn the row into a mirror of `source`, or put the mirror below it when the row has text of its own. */
export function mirrorInto(row: Row, text: string, source: string) {
  const node = outline.get(row.cid)!;
  const parent = outline.get(row.id)?.parent;
  if (parent === undefined || isTitle(row)) return toast('Start a new bullet for the mirror');
  const empty = isBlank({ ...node, text }) && !outline.children(row.cid).length && row.id === row.cid;
  // A cell with words of its own keeps its place, and gets the mirror inside.
  const inCell = !!placeOf(row)?.column && !empty;
  if (outline.isInside(inCell ? row.cid : parent, outline.contentId(source))) return toast('A bullet can’t be mirrored inside itself');
  const made = inCell ? mirror(outline, source, row.cid, null) : mirror(outline, source, parent, row.id);
  // Without its text first, or what was typed to find the other one would be in the trash.
  const tidy: Draft[] = [{ t: 'text', id: row.cid, f: 'text', base: node.text, v: text }, ...empty ? remove(outline, [row.id], true) : []];
  run([...made.drafts, ...tidy], { id: made.id, at: 'end' });
}

/** Put mirrors of the bullets at the top of another list. */
export function mirrorTo(ids: string[], target: string) {
  const sources = [...new Set(ids.map((id) => outline.contentId(id)))];
  if (sources.some((id) => outline.isInside(target, id))) return toast('A bullet can’t be mirrored inside itself');
  const { drafts, ids: made } = insertTrees(outline, sources.map((mirrorOf) => ({ mirrorOf, collapsed: true, children: [] })), target, null);
  run([...openList(outline, target), ...drafts]);
  ui.set(UNSELECTED);
  toast(`Mirrored to ${nameOf(target)}`, { label: 'Show', run: () => reveal(made[0]!) });
}

export function moveInto(ids: string[], target: string) {
  const drafts = moveTo(outline, ids, target, null);
  if (!drafts.length) return toast('A bullet can’t be moved inside itself');
  run([...openList(outline, target), ...drafts]);
  ui.set(UNSELECTED);
  toast(`Moved to ${nameOf(target)}`, { label: 'Show', run: () => reveal(ids[0]!) });
}
