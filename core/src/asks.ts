import { addDays, formatDate, isDay } from './dates.ts';
import { isBlank } from './id.ts';
import { checkIns, readDay, type Day } from './journal.ts';
import { inList, YEARLY } from './lists.ts';
import { momentDay } from './moments.ts';
import type { Outline } from './outline.ts';
import { JOURNAL, MOMENTS } from './types.ts';
import { yearToEnd } from './years.ts';

/** Something from this date in an earlier year: a day of the journal, or a moment. */
export interface Past extends Day {
  /** Its bullet. */
  id: string;
}

/** What there is to ask, or to show. `key` names it for who does not want to be asked about that again. */
export type Ask =
  | { about: 'year'; key: string; page: string; year: number }
  | { about: 'moment'; key: string }
  | { about: 'past'; past: Past[] };

type Find = (o: Outline, now: Date, off: ReadonlySet<string>) => Ask | null;

/** From the day after Christmas until the end of January, for a page that did not begin again yet. */
const newYear: Find = (o, now, off) => {
  const next = addDays(now, 6).getFullYear();
  if (next === now.getFullYear() && now.getMonth() > 0) return null;
  const year = next - 1;
  const page = YEARLY.find((id) => yearToEnd(o, id, now) === year && !off.has(`${id}-${year}`));
  return page ? { about: 'year', key: `${page}-${year}`, page, year } : null;
};

const people = (o: Outline) => inList(o, MOMENTS).map((id) => o.get(id)!).filter((n) => n.text && n.done === null);

// A mirror gets its words and date from the original, but belongs to this person's page.
function* momentsOf(o: Outline, person: string) {
  for (const id of o.children(person)) {
    const node = o.content(id);
    if (node && !isBlank(node) && (id === node.id || !o.isDeleted(node.id))) yield { id, node };
  }
}

/** Whose latest moment was longest ago, after a month. Whoever was added has that month too. */
const quiet: Find = (o, now, off) => {
  const today = formatDate(now);
  const monthAgo = formatDate(addDays(now, -30));
  const last = people(o).map((n) => {
    let day = formatDate(new Date(n.created));
    for (const { node } of momentsOf(o, n.id)) {
      const when = momentDay(node);
      if (when > day) day = when;
    }
    return { key: n.id, day };
  });
  // One a day is enough, also when there are more.
  if (last.some(({ day }) => day === today)) return null;
  const [first] = last.filter(({ key, day }) => day < monthAgo && !off.has(key)).sort((a, b) => a.day.localeCompare(b.day));
  return first ? { about: 'moment', key: first.key } : null;
};

/** What was written on this date in earlier years, the newest first. Days that have only check-ins are for when nothing was. */
const onThisDay: Find = (o, now) => {
  const today = formatDate(now);
  const isThen = (day: string) => day < today && day.slice(4) === today.slice(4);
  const all = checkIns(o);
  const days = o.children(JOURNAL).filter((id) => isDay(id) && isThen(id)).map((id): Past => ({ id, ...readDay(o, id) }));
  const moments: Past[] = [];
  for (const person of people(o)) for (const { id, node } of momentsOf(o, person.id)) {
    const day = momentDay(node);
    if (isThen(day)) moments.push({ id, day, values: new Map(), written: [node] });
  }
  const wrote = [...days.filter((d) => d.written.length), ...moments];
  const past = wrote.length ? wrote : days.filter((d) => all.some((c) => d.values.has(c.key)));
  return past.length ? { about: 'past', past: past.sort((a, b) => b.day.localeCompare(a.day)).slice(0, 3) } : null;
};

/** What can stand on *Today*, below what is due, with what matters most first. */
const ASKS: Find[] = [newYear, quiet, onThisDay];

/** The one thing that Today asks. The same one all day, without anything being kept for it. `off` has the keys of what is not to be asked. */
export function toAsk(o: Outline, now = new Date(), off: ReadonlySet<string> = new Set()): Ask | null {
  for (const find of ASKS) {
    const ask = find(o, now, off);
    if (ask) return ask;
  }
  return null;
}
