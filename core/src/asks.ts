import { toClose } from './closing.ts';
import { addDays, DAY, formatDate, isDay } from './dates.ts';
import { isBlank } from './id.ts';
import { checkIns, readDay, type Day } from './journal.ts';
import { YEARLY } from './lists.ts';
import type { Outline } from './outline.ts';
import { JOURNAL, MOMENTS, type Node } from './types.ts';
import { yearToEnd } from './years.ts';

/** Something from this date in an earlier year: a day of the journal, or a moment. */
export interface Past extends Day {
  /** Its bullet. */
  id: string;
}

/** What there is to ask, or to show. `key` names it for who does not want to be asked about that again. */
export type Ask =
  | { about: 'evening'; key: string }
  | { about: 'year'; key: string; page: string; year: number }
  | { about: 'moment'; key: string }
  | { about: 'past'; past: Past[] };

type Find = (o: Outline, now: Date, off: ReadonlySet<string>) => Ask | null;

/**
 * From 5pm, when there is something to go through. Also on the weekend: the three for tomorrow are for all of life, nobody
 * told the app when they work, and Sunday evening is when Monday begins.
 */
const evening: Find = (o, now, off) => {
  if (now.getHours() < 17 || off.has('evening')) return null;
  const { left, inbox, tomorrow, journal } = toClose(o, now);
  return left.length || inbox.length || tomorrow.length || journal ? { about: 'evening', key: 'evening' } : null;
};

/** From the day after Christmas until the end of January, for a page that did not begin again yet. */
const newYear: Find = (o, now, off) => {
  const next = addDays(now, 6).getFullYear();
  if (next === now.getFullYear() && now.getMonth() > 0) return null;
  const year = next - 1;
  const page = YEARLY.find((id) => yearToEnd(o, id, now) === year && !off.has(`${id}-${year}`));
  return page ? { about: 'year', key: `${page}-${year}`, page, year } : null;
};

const people = (o: Outline) => (o.isDeleted(MOMENTS) ? [] : o.children(MOMENTS).map((id) => o.get(id)!).filter((n) => n.text && n.done === null));

/** Who nothing was written about for the longest time, when that is a month. Whoever was added has that month too. */
const quiet: Find = (o, now, off) => {
  const last = people(o).map((n) => ({ key: n.id, at: [...o.walk(n.id)].reduce((at, m) => (isBlank(m) ? at : Math.max(at, m.created)), n.created) }));
  // One a day is enough, also when there are more.
  if (last.some(({ at }) => formatDate(new Date(at)) === formatDate(now))) return null;
  const [first] = last.filter(({ key, at }) => now.getTime() - at > 30 * DAY && !off.has(key)).sort((a, b) => a.at - b.at);
  return first ? { about: 'moment', key: first.key } : null;
};

/** What was written on this date in earlier years, the newest first. Days that have only check-ins are for when nothing was. */
const onThisDay: Find = (o, now) => {
  const today = formatDate(now);
  const isThen = (day: string) => day < today && day.slice(4) === today.slice(4);
  const all = checkIns(o);
  const days = o.children(JOURNAL).filter((id) => isDay(id) && isThen(id)).map((id): Past => ({ id, ...readDay(o, id) }));
  const moments = people(o).flatMap((n) => o.children(n.id)).map((id) => o.get(id)!).filter((n) => !isBlank(n))
    .map((n): Past => ({ id: n.id, day: formatDate(new Date(n.created)), values: new Map(), written: [n] })).filter((p) => isThen(p.day));
  const wrote = [...days.filter((d) => d.written.length), ...moments];
  const past = wrote.length ? wrote : days.filter((d) => all.some((c) => d.values.has(c.key)));
  return past.length ? { about: 'past', past: past.sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, 3) } : null;
};

/** What can stand on *Today*, below what is due, with what matters most first. */
const ASKS: Find[] = [evening, newYear, quiet, onThisDay];

/** The one thing that Today asks. The same one all day, without anything being kept for it. `off` has the keys of what is not to be asked. */
export function toAsk(o: Outline, now = new Date(), off: ReadonlySet<string> = new Set()): Ask | null {
  for (const find of ASKS) {
    const ask = find(o, now, off);
    if (ask) return ask;
  }
  return null;
}
