import { insertTrees, insideNamed, orderAfter, ordersAt, restore, type Tree } from './commands.ts';
import { isDay, parseDate } from './dates.ts';
import { blankNode, isPlan } from './id.ts';
import { isMoments } from './moments.ts';
import type { Outline } from './outline.ts';
import type { Capture } from './tasks.ts';
import { CHECK_INS, JOURNAL, NOTES, OWN, ROOT, type Draft } from './types.ts';

export { isMoments, momentDay } from './moments.ts';

/** The app's own lists of which this is true. */
const ownLists = (is: (list: (typeof OWN)[string]) => unknown) => Object.keys(OWN).filter((id) => is(OWN[id]!));
/** The lists that have a name before there is anything in them. */
export const LISTS: Record<string, string> = Object.assign(Object.create(null), Object.fromEntries(ownLists((l) => l.name).map((id) => [id, OWN[id]!.name!])));
/** What no agent sees: these, and all that is in them. After a restore, the newer versions can come from the private page or the journal. */
export const NEVER: readonly string[] = ownLists((l) => l.agents === 'never');
/** What they only see when the owner lets them. */
const ON_REQUEST: readonly string[] = ownLists((l) => l.agents === 'ask');
/** The pages that an agent does not see. Without the journal, it is also what goes to no other service. */
export const hiddenFrom = ({ journal }: { journal: boolean }): readonly string[] => (journal ? NEVER : [...NEVER, ...ON_REQUEST]);

/** Whether an id is that of one of these pages. A day and its plan belong to the journal, also where the owner has moved them out of there. */
export const isPage = (id: string, pages: readonly string[]) => pages.includes(id) || (pages.includes(JOURNAL) && (isDay(id) || isPlan(id)));
/** The same, or in one of them. */
export function isWithin(o: Outline, id: string, pages: readonly string[]): boolean {
  for (let at: string | undefined = id; at !== undefined && at !== ROOT; at = o.get(at)?.parent) if (isPage(at, pages)) return true;
  return false;
}

/** What is in a list of the app, which is nothing while that is in the trash. */
export const inList = (o: Outline, id: string): readonly string[] => (o.isDeleted(id) ? [] : o.children(id));
/** How much of it is still open. */
export const openIn = (o: Outline, id: string) => inList(o, id).filter((k) => o.content(k)?.done === null).length;

/** Where a new card goes on a page, which is one for cards when it has *Bonus received*. The others can have any name. */
export function cardColumn(o: Outline, page: string): string | undefined {
  const received = insideNamed(o, page, 'Bonus received');
  if (!received) return;
  const columns = o.children(page).map((id) => o.contentId(id));
  return insideNamed(o, page, 'Working on it') ?? columns[Math.max(0, columns.indexOf(received) - 1)];
}

/** Pages that can begin again every year. What was there is then in a bullet with the old year. */
export const YEARLY: readonly string[] = ownLists((l) => l.yearly);
const isPastYear = (o: Outline, id: string) => YEARLY.includes(o.get(id)?.parent ?? '') && /^20\d\d$/.test(o.get(id)!.text);
/** Where the newest comes first. */
const goesFirst = (o: Outline, id: string) => (id !== NOTES && OWN[id]?.takes !== undefined) || isMoments(o, id);
/** Where something goes when nobody says where. */
export const LIST_FOR = Object.fromEntries(ownLists((l) => l.takes).map((id) => [OWN[id]!.takes, id])) as Record<Capture, string>;
/** What such a list, or a day in the journal, is called when it is made. */
export const nameOfList = (id: string): string | undefined => LISTS[id] ?? (isDay(id) ? nameOfDay(id) : undefined);

/** Puts new bullets into a bullet, or into a list or a day of the journal, which are made when there is none yet. */
export function addTo(o: Outline, parent: string, trees: Tree[], where = goesFirst(o, parent) ? 'first' : 'last'): { drafts: Draft[]; ids: string[] } {
  // Notes can be long. Folded, their list stays a list of titles.
  const folded = o.isInside(parent, NOTES) ? trees.map((t) => ({ ...t, collapsed: t.children.length > 0 })) : trees;
  // What is new does not go below the years that are over.
  const made = insertTrees(o, folded, parent, where === 'first' ? null : (o.children(parent).findLast((id) => !isPastYear(o, id)) ?? null));
  return { drafts: [...openList(o, parent), ...made.drafts], ids: made.ids };
}

/** What it takes for a list, or a day of the journal, to exist; nothing for other bullets. */
export function openList(o: Outline, id: string): Draft[] {
  if (!nameOfList(id) || (o.get(id) && !o.isDeleted(id))) return [];
  if (isDay(id) || id === CHECK_INS) return openDays(o, [id]);
  if (o.get(id)) return restore(o, id);
  const drafts: Draft[] = [];
  const after = id === JOURNAL ? (o.children(ROOT).at(-1) ?? null) : null;
  drafts.push(make(id, ROOT, orderAfter(o, ROOT, after, drafts)));
  return drafts;
}

/** What it takes for days of the journal, or its list of check-ins, to exist: that first, then the newest day. */
export function openDays(o: Outline, ids: string[]): Draft[] {
  const drafts = openList(o, JOURNAL);
  const places = new Map<string | null, string[]>(); // by the bullet that they come after
  for (const id of [...ids].sort().reverse()) {
    const old = o.get(id);
    if (old && old.parent !== JOURNAL) {
      if (o.isDeleted(id)) drafts.push(...restore(o, id));
    } else if (!old || old.deleted !== null) {
      const after = isDay(id) ? beforeDay(o, id) : null;
      places.set(after, [...(places.get(after) ?? []), id]);
    }
  }
  for (const [after, list] of places) {
    ordersAt(o, JOURNAL, after, list.length, undefined, drafts).forEach((order, i) => {
      const id = list[i]!;
      // It comes back with the journal around it, where `restore` would take it out of one that is in the trash.
      if (o.get(id)) drafts.push({ t: 'move', id, parent: JOURNAL, order }, { t: 'set', id, f: 'deleted', v: null });
      else drafts.push(make(id, JOURNAL, order));
    });
  }
  return drafts;
}

const make = (id: string, parent: string, order: string): Draft =>
  ({ t: 'create', id, node: blankNode(id, parent, order, { text: nameOfList(id), collapsed: id === JOURNAL }) });

const nameOfDay = (day: string) =>
  parseDate(day).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

/** The bullet that a day comes after, with the newest day first. */
function beforeDay(o: Outline, day: string): string | null {
  const kids = o.children(JOURNAL);
  const older = kids.findIndex((k) => k < day && isDay(k));
  return kids[(older < 0 ? kids.length : older) - 1] ?? null;
}
