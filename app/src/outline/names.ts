import { describeDue, joinDue, nameOfList, parseInline, ROOT, titleOf } from '@swanflowy/core';
import { outline } from '../data/engine.ts';

/** What a bullet is called wherever it is only mentioned. */
export const nameOf = (id: string) => (id === ROOT ? 'Home' : inWords(outline.get(id)?.text ?? '') || nameOfList(id) || 'Untitled');

const inWords = (text: string) =>
  parseInline(text).map((s) => (s.syntax ? '' : s.date ? describeDue(joinDue(s.date, s.repeat ?? null)) : s.text)).join('');

/** What a link to it says. It stays in the text, and "Today" is wrong tomorrow. */
export const labelOf = (id: string) => titleOf(outline.get(id)?.text ?? '') || nameOf(id);

/** Where a bullet is: the names of all that it is in, from the top. */
export const pathOf = (id: string) => outline.ancestors(id).map((a) => nameOf(a.id)).join(' › ');
