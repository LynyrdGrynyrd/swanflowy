import {
  CHECK_INS, fold, hiddenFrom, isDay, isPage, isWithin, JOURNAL, parseInline, ROOT, type Node, type Outline, type Steps, type TextField,
} from '@swanflowy/core';
import type { ReviewedField } from './reviewEdits.ts';

export interface TagRow extends ReviewedField { start: number }

export interface TagScan {
  rows: TagRow[];
  variants: string[];
  protectedCount: number;
  existing: number;
}

const hidden = hiddenFrom({ journal: false });

export const isTagName = (text: string) => text.startsWith('#') && !text.includes(':') && parseInline(text)[0]?.tag === text;

// Only a page opened from inside a hidden area can include it. A mirror can cross that boundary either way.
export function area(o: Outline, id: string) {
  if (o.isDeleted(id)) return 'deleted';
  return hidden.filter((page) => page !== CHECK_INS && isWithin(o, id, page === JOURNAL ? [JOURNAL, CHECK_INS] : [page])).join('/');
}

/** Locations, including the bullet's own title for a note. Exclude server timestamps and sequence numbers. */
const location = (o: Outline, node: Node) => JSON.stringify([...o.ancestors(node.id), node].map((n) => [n.id, n.order, n.text]));

function* inScope(o: Outline, root: string, checkMerge: boolean) {
  const scope = area(o, root);
  if (scope === 'deleted') return;
  const seen = new Set<string>();
  // Visit the chosen list first. A destination elsewhere can require a merge, but never propose edits there.
  const stack = [{ ids: (root === ROOT ? o.children(ROOT) : [root]).values(), via: '', outside: false }];
  if (checkMerge && root !== ROOT && !scope) stack.unshift({ ids: o.children(ROOT).values(), via: '', outside: true });
  while (stack.length) {
    const under = stack.at(-1)!;
    const next = under.ids.next();
    if (next.done) {
      stack.pop();
      continue;
    }
    const at = next.value;
    const node = o.content(at);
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
function protectedField(o: Outline, node: Node, field: TextField) {
  if (isWithin(o, node.id, [CHECK_INS]) || (field === 'note' && (isDay(node.id) || isDay(node.parent)))) return true;
  return o.mirrorsOf(node.id).some((id) => isWithin(o, id, [CHECK_INS]) || (field === 'note' && isDay(o.get(id)!.parent)));
}

/** If a move changes what is visible during a pause, restart before using any more of the old traversal. */
export function* tagMatches(o: Outline, root: string, source: string, target: string): Steps<TagScan> {
  for (;;) {
    const version = o.searchVersion;
    const steps = scan(o, root, source, target);
    while (version === o.searchVersion) {
      const step = steps.next();
      if (step.done) return step.value;
      yield;
    }
  }
}

/** Keep exact spelling and source offsets for edits. Folding is only for offering other choices. */
function* scan(o: Outline, root: string, source: string, target: string): Steps<TagScan> {
  const rows: TagRow[] = [];
  const variants = new Set<string>();
  const key = fold(source);
  const replacement = target || source;
  const growth = replacement.length - source.length;
  let protectedCount = 0, existing = 0;
  for (const { node, via, outside } of inScope(o, root, !!target && source !== target)) {
    yield;
    let destination = false;
    let path;
    for (const field of ['text', 'note'] as const) {
      const before = node[field];
      if (!before.includes(outside ? target : '#') || (field === 'text' && node.kind === 'code')) continue;
      const reserved = protectedField(o, node, field);
      let end = 0, last = 0, count = 0, first = 0, after = '';
      for (const { text, tag } of parseInline(before)) {
        const start = end;
        end += text.length;
        if (!tag) continue;
        if (reserved || tag.includes(':')) {
          if (!outside && (tag === source || tag.startsWith(source + ':'))) protectedCount++;
          continue;
        }
        if (tag === target) destination = true;
        if (outside) continue;
        if (fold(tag) === key) variants.add(tag);
        if (tag !== source) continue;
        if (!count) first = start;
        count++;
        // readOp limits both the base and the replacement. Check before building a very large string.
        if (before.length > 1_000_000 || before.length + count * growth > 1_000_000) {
          throw new RangeError('That would make a title or note too long.');
        }
        after += before.slice(last, start) + replacement;
        last = end;
      }
      if (count) {
        path ??= via + location(o, node);
        rows.push({ id: node.id, path, field, before, start: first, after: after + before.slice(last), count });
      }
    }
    if (destination) existing++;
  }
  return { rows, variants: [...variants], protectedCount, existing };
}
