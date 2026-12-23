import { insertTrees, orderAfter, restore, type Tree } from './commands.ts';
import { isDay, parseDate } from './dates.ts';
import { blankNode } from './id.ts';
import type { Outline } from './outline.ts';
import { CHECK_INS, IDEAS, INBOX, JOURNAL, ROOT, type Draft } from './types.ts';

/** The lists that have a name before there is anything in them. New things go at their top. */
export const LISTS: Record<string, string> = { [INBOX]: 'Inbox', [IDEAS]: 'Ideas', [JOURNAL]: 'Journal', [CHECK_INS]: 'Check-ins' };
/** What such a list, or a day in the journal, is called when it is made. */
export const nameOfList = (id: string): string | undefined => LISTS[id] ?? (isDay(id) ? nameOfDay(id) : undefined);

/** Puts new bullets into a bullet, or into a list or a day of the journal, which are made when there is none yet. */
export function addTo(o: Outline, parent: string, trees: Tree[], where = parent in LISTS ? 'first' : 'last'): { drafts: Draft[]; ids: string[] } {
  const made = insertTrees(o, trees, parent, where === 'first' ? null : (o.children(parent).at(-1) ?? null));
  return { drafts: [...openList(o, parent), ...made.drafts], ids: made.ids };
}

/** What it takes for a list, or a day of the journal, to exist; nothing for other bullets. */
export function openList(o: Outline, id: string): Draft[] {
  const text = nameOfList(id);
  if (!text || (o.get(id) && !o.isDeleted(id))) return [];
  const old = o.get(id);
  if (old && old.parent !== JOURNAL) return restore(o, id);
  const parent = isDay(id) || id === CHECK_INS ? JOURNAL : ROOT;
  // It comes back with the journal around it, where `restore` would take it out of one that is in the trash.
  const around = parent === JOURNAL ? openList(o, JOURNAL) : [];
  if (old) return old.deleted === null ? around : [...around, { t: 'set', id, f: 'deleted', v: null }];
  const order = orderAfter(o, parent, isDay(id) ? beforeDay(o, id) : id === JOURNAL ? (o.children(ROOT).at(-1) ?? null) : null);
  return [...around, { t: 'create', id, node: blankNode(id, parent, order, { text, collapsed: id === JOURNAL }) }];
}

const nameOfDay = (day: string) =>
  parseDate(day).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

/** The bullet that a day comes after, with the newest day first. */
function beforeDay(o: Outline, day: string): string | null {
  const kids = o.children(JOURNAL);
  const older = kids.findIndex((k) => isDay(k) && k < day);
  return kids[(older < 0 ? kids.length : older) - 1] ?? null;
}
