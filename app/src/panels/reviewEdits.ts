import type { Draft, Outline, TextField } from '@swanflowy/core';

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
