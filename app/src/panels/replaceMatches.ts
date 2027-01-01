import { isMadeAlike, type Outline, type Steps } from '@swanflowy/core';
import { consistentScan, inScope, location, protectedField, type ReviewedField } from './reviewEdits.ts';
import { replaceText, type Hit } from './replaceText.ts';

export interface ReplaceRow extends ReviewedField { hits: Hit[] }
export interface ReplaceScan { rows: ReplaceRow[]; skipped: number; reason?: string }

export function replaceMatches(o: Outline, root: string, find: string, replacement: string, matchCase: boolean) {
  return consistentScan(o, () => scan(o, root, find, replacement, matchCase));
}

function* scan(o: Outline, root: string, find: string, replacement: string, matchCase: boolean): Steps<ReplaceScan> {
  const result: ReplaceScan = { rows: [], skipped: 0 };
  if (!find || (matchCase && find === replacement)) return result;
  for (const { node } of inScope(o, root, 'page')) {
    yield;
    let path;
    for (const field of ['text', 'note'] as const) {
      const before = node[field];
      if (!before || (field === 'text' && (node.kind === 'code' || isMadeAlike(node.id))) || protectedField(o, node, field)) continue;
      const { after, hits, unsafe } = replaceText(before, find, replacement, matchCase, field);
      if (unsafe) {
        result.skipped++;
        result.reason ??= unsafe;
      } else if (hits.length && before !== after) {
        path ??= location(o, node);
        result.rows.push({ id: node.id, field, path, before, after, hits, count: hits.length });
      }
    }
  }
  return result;
}
