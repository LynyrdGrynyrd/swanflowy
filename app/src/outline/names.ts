import { IDEAS, INBOX, plainText, ROOT } from '@swanflowy/core';
import { outline } from '../data/engine.ts';

/** These have a name before there is anything in them. */
const LISTS: Record<string, string> = { [ROOT]: 'Home', [INBOX]: 'Inbox', [IDEAS]: 'Ideas' };

/** What a bullet is called wherever it is only mentioned. */
export const nameOf = (id: string) => plainText(outline.get(id)?.text ?? '') || LISTS[id] || 'Untitled';

/** Where a bullet is: the names of all that it is in, from the top. */
export const pathOf = (id: string) => outline.ancestors(id).map((a) => nameOf(a.id)).join(' › ');
