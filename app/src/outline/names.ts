import { nameOfList, plainText, ROOT } from '@swanflowy/core';
import { outline } from '../data/engine.ts';

/** What a bullet is called wherever it is only mentioned. */
export const nameOf = (id: string) => (id === ROOT ? 'Home' : plainText(outline.get(id)?.text ?? '') || nameOfList(id) || 'Untitled');

/** Where a bullet is: the names of all that it is in, from the top. */
export const pathOf = (id: string) => outline.ancestors(id).map((a) => nameOf(a.id)).join(' › ');
