import { fold, parseInline, type Outline, type Steps } from '@swanflowy/core';
import { consistentScan, inScope, location, protectedField, type ReviewedField } from './reviewEdits.ts';

export interface TagRow extends ReviewedField { start: number }

export interface TagScan {
  rows: TagRow[];
  variants: string[];
  protectedCount: number;
  existing: number;
}

export const isTagName = (text: string) => text.startsWith('#') && !text.includes(':') && parseInline(text)[0]?.tag === text;

export function tagMatches(o: Outline, root: string, source: string, target: string) {
  return consistentScan(o, () => scan(o, root, source, target));
}

/** Keep exact spelling and source offsets for edits. Folding is only for offering other choices. */
function* scan(o: Outline, root: string, source: string, target: string): Steps<TagScan> {
  const rows: TagRow[] = [];
  const variants = new Set<string>();
  const key = fold(source);
  const replacement = target || source;
  const growth = replacement.length - source.length;
  let protectedCount = 0, existing = 0;
  for (const { node, via, outside } of inScope(o, root, target && source !== target ? 'merge' : 'tag')) {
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
