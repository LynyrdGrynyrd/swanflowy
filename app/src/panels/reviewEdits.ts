import {
  CHECK_INS, hiddenFrom, isDay, isPage, isWithin, JOURNAL, ROOT, type Draft, type Node, type Outline, type Steps, type TextField,
} from '@swanflowy/core';

export interface ReviewedField {
  id: string;
  field: TextField;
  path: string;
  before: string;
  after: string;
  count: number;
}

export const fieldKey = (row: ReviewedField) => row.id + '/' + row.field;

export function sameFields(a: ReviewedField[], b: ReviewedField[]) {
  return a.length === b.length && a.every((row, i) => {
    const next = b[i]!;
    return fieldKey(row) === fieldKey(next) && row.path === next.path && row.before === next.before && row.count === next.count;
  });
}

/** The version belongs to a complete scan, including visibility. No yielding between this check and the edit. */
export function applyReview(o: Outline, version: number, rows: ReviewedField[]) {
  o.finishRename();
  if (version !== o.searchVersion) return false;
  const drafts: Draft[] = [];
  for (const { id, field, before, after } of rows) {
    if (o.get(id)?.[field] !== before || o.isDeleted(id)) return false;
    if (before !== after) drafts.push({ t: 'text', id, f: field, base: before, v: after });
  }
  // A single title would otherwise also change link labels that were never reviewed.
  if (drafts.length) o.oneUndo(() => o.run(drafts), Symbol());
  return true;
}

const hidden = hiddenFrom({ journal: false });

// Only a page opened from inside a hidden area can include it. A mirror can cross that boundary either way.
export function area(o: Outline, id: string) {
  if (o.isDeleted(id)) return 'deleted';
  return hidden.filter((page) => page !== CHECK_INS && isWithin(o, id, page === JOURNAL ? [JOURNAL, CHECK_INS] : [page])).join('/');
}

/** Locations, including the bullet's own title for a note. Exclude server timestamps and sequence numbers. */
export const location = (o: Outline, node: Node) => JSON.stringify([...o.ancestors(node.id), node].map((n) => [n.id, n.order, n.text]));

export function* inScope(o: Outline, root: string, mode: 'page' | 'tag' | 'merge') {
  const scope = area(o, root);
  if (scope === 'deleted') return;
  const seen = new Set<string>();
  // Visit the chosen list first. A destination elsewhere can require a merge, but never propose edits there.
  const stack = [{ ids: (root === ROOT ? o.children(ROOT) : [root]).values(), via: '', outside: false }];
  if (mode === 'merge' && root !== ROOT && !scope) stack.unshift({ ids: o.children(ROOT).values(), via: '', outside: true });
  while (stack.length) {
    const under = stack.at(-1)!;
    const next = under.ids.next();
    if (next.done) {
      stack.pop();
      continue;
    }
    const at = next.value;
    // A page-only edit must never follow a mirror to a different list.
    const node = mode === 'page' ? o.get(at) : o.content(at);
    if (!node || node.mirrorOf || seen.has(node.id)) continue;
    if (isPage(at, hidden) && area(o, at) !== scope) continue;
    let via = under.via;
    if (at !== node.id) {
      if (area(o, node.id) !== scope) continue;
      via += location(o, o.get(at)!);
    }
    seen.add(node.id);
    yield { node, via, outside: under.outside };
    const kids = o.children(node.id);
    if (kids.length) stack.push({ ids: kids.values(), via, outside: under.outside });
  }
}

// A day uses even a bare tag for a yes/no answer. A written answer has its key in its note.
// A mirror in either place gives the original the same role.
export function protectedField(o: Outline, node: Node, field: TextField) {
  if (isWithin(o, node.id, [CHECK_INS]) || (field === 'note' && (isDay(node.id) || isDay(node.parent)))) return true;
  return o.mirrorsOf(node.id).some((id) => isWithin(o, id, [CHECK_INS]) || (field === 'note' && isDay(o.get(id)!.parent)));
}

/** A move may have changed which fields are visible while a scan was paused. */
export function* consistentScan<T>(o: Outline, start: () => Steps<T>): Steps<T> {
  for (;;) {
    const version = o.searchVersion;
    const steps = start();
    while (version === o.searchVersion) {
      const step = steps.next();
      if (step.done) return step.value;
      yield;
    }
  }
}
