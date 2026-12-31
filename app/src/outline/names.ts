import { describeDue, joinDue, nameOfList, NOTES, parseInline, ROOT, titleOf } from '@swanflowy/core';
import { outline } from '../data/engine.ts';

/** What a bullet is called wherever it is only mentioned. */
export const nameOf = (id: string) => (id === ROOT ? 'Home' : inWords(outline.get(id)?.text ?? '') || nameOfList(id) || 'Untitled');

const inWords = (text: string) =>
  parseInline(text).map((s) => (s.syntax ? '' : s.date ? describeDue(joinDue(s.date, s.repeat ?? null)) : s.text)).join('');

/** The same without its dates: where they are shown next to it, and in the text of a link, which would still say "Today" tomorrow. */
export const labelOf = (id: string) => titleOf(outline.get(id)?.text ?? '') || nameOf(id);

/** Where a bullet is: the names of all that it is in, from the top. */
export const pathOf = (id: string) => outline.ancestors(id).filter((a) => a.id !== NOTES || a.parent !== ROOT).map((a) => nameOf(a.id)).join(' › ');
