import { addDays, formatDate, parseDate } from './dates.ts';
import { addsUp, isWeather, isYesOrNo, toFace, type CheckIn, type CheckKind, type Day, type Goal } from './journal.ts';

/**
 * What one check-in was on each day it is known, the newest first. On a day in the past that has something else, not
 * checking "yes" means no, and not counting means none, from the first day that it was used.
 */
export function historyOf(days: readonly Day[], c: CheckIn, today: string): Map<string, number> {
  const { key, kind } = c;
  const out = new Map<string, number>();
  const first = days.findLast((d) => d.values.has(key))?.day;
  for (const { day, values } of days) {
    const v = values.get(key);
    if (v !== undefined) out.set(day, kind === 'yes' ? Math.min(v, 1) : v);
    else if (addsUp(c) && first && day > first && day < today) out.set(day, 0);
  }
  return out;
}

/** The first day of the week that a day is in; `firstDay` is what weeks start with, 0 for Sunday. */
export function weekOf(day: string, firstDay: number): string {
  const d = parseDate(day);
  return formatDate(addDays(d, -((d.getDay() - firstDay + 7) % 7)));
}

/** What counts for the goal so far: that of the day, or of the week up to it. */
export function soFar(history: ReadonlyMap<string, number>, goal: Goal, day: string, firstDay: number): number {
  const from = goal.per === 'day' ? day : weekOf(day, firstDay);
  let sum = 0;
  for (const [d, v] of history) if (d >= from && d <= day) sum += v;
  return Math.round(sum * 100) / 100;
}

export const isKept = (goal: Goal, n: number) => (goal.most ? n <= goal.n : n >= goal.n);

/** The day, or the week, that is still going on. */
const nowOf = (per: Goal['per'], today: string, firstDay: number) => (per === 'day' ? today : weekOf(today, firstDay));

/** What each day or week came to, the newest first. */
function sumsOf(history: ReadonlyMap<string, number>, per: Goal['per'], firstDay: number): Map<string, number> {
  const sums = new Map<string, number>();
  for (const [day, v] of history) {
    const at = nowOf(per, day, firstDay);
    sums.set(at, (sums.get(at) ?? 0) + v);
  }
  return sums;
}

/** In how many of the last 30 days, or 12 weeks, the goal was kept. One that is still going on, or began halfway, does not count. */
export function keptIn(history: ReadonlyMap<string, number>, goal: Goal, today: string, firstDay: number): { kept: number; of: number } {
  const current = nowOf(goal.per, today, firstDay);
  const first = [...history.keys()].at(-1) ?? today;
  const last = [...sumsOf(history, goal.per, firstDay)].filter(([at]) => at < current && at >= first).slice(0, goal.per === 'day' ? 30 : 12);
  return { kept: last.filter(([, n]) => isKept(goal, n)).length, of: last.length };
}

/**
 * For how many days or weeks in a row the goal is kept, and for how many at most. The one that is still going on only
 * counts when nothing can change it any more. When nothing is known about one, "at least" was not kept; "at most" skips it.
 */
export function streak(history: ReadonlyMap<string, number>, goal: Goal, today: string, firstDay: number): { now: number; longest: number } {
  const sums = sumsOf(history, goal.per, firstDay);
  const current = nowOf(goal.per, today, firstDay);
  const step = goal.per === 'day' ? 1 : 7;
  const first = [...history.keys()].at(-1) ?? today;
  let at = nowOf(goal.per, first, firstDay);
  if (at < first) at = later(at, step); // it began halfway
  let now = 0;
  let longest = 0;
  for (; at <= current; at = later(at, step)) {
    const sum = sums.get(at);
    const kept = sum === undefined ? goal.most : isKept(goal, sum);
    if (goal.most ? sum === undefined || (at === current && kept) : at === current && !kept) continue;
    now = kept ? now + 1 : 0;
    longest = Math.max(longest, now);
  }
  return { now, longest };
}

const later = (day: string, days: number) => formatDate(addDays(parseDate(day), days));

// ---- over a longer time ----------------------------------------------------------------

/** Whether it is told by the week, such as three walks a week. All others are told by the day, such as eight hours of sleep. */
export const isByWeek = (c: Pick<CheckIn, 'kind' | 'goal'>) => addsUp(c) && c.goal?.per !== 'day';

const within = (history: ReadonlyMap<string, number>, from: string, to: string) => [...history].filter(([day]) => day >= from && day <= to).map(([, v]) => v);

/** What a day was like on average, or a week of such days. */
const rate = (values: number[], c: CheckIn) => (values.length ? average(values) * (isByWeek(c) ? 7 : 1) : null);

export interface Stretch {
  from: string;
  to: string;
  /** What that week came to, or a day in it on average; for a month, what a week or a day in it did. Null when nothing is known. */
  value: number | null;
}

/** The last weeks or months of a check-in, the oldest first. */
export function trend(history: ReadonlyMap<string, number>, c: CheckIn, by: 'week' | 'month', today: string, firstDay: number, count = 12): Stretch[] {
  return Array.from({ length: count }, (_, i) => {
    const back = count - 1 - i;
    const d = parseDate(today);
    const from = by === 'week' ? later(weekOf(today, firstDay), -7 * back) : formatDate(new Date(d.getFullYear(), d.getMonth() - back, 1));
    const to = by === 'week' ? later(from, 6) : formatDate(new Date(d.getFullYear(), d.getMonth() - back + 1, 0));
    const values = within(history, from, to);
    const value = by === 'week' && isByWeek(c) && values.length ? values.reduce((a, b) => a + b, 0) : rate(values, c);
    return { from, to, value };
  });
}

const FOUR_WEEKS = 28;

/** The last four weeks and the four before, up to yesterday. Null when half of the days are not known. */
export function lately(history: ReadonlyMap<string, number>, c: CheckIn, today: string): { now: number | null; before: number | null } {
  const ended = (back: number) => {
    const values = within(history, later(today, -back - FOUR_WEEKS), later(today, -back - 1));
    return values.length * 2 < FOUR_WEEKS ? null : rate(values, c);
  };
  return { now: ended(0), before: ended(FOUR_WEEKS) };
}

/** What it is on average on each day of the week, from Sunday. Null until there were enough of them. */
export function byWeekday(history: ReadonlyMap<string, number>): number[] | null {
  const days = Array.from({ length: 7 }, (): number[] => []);
  for (const [day, v] of history) days[parseDate(day).getDay()]!.push(v);
  return days.every((values) => values.length >= 4) ? days.map(average) : null;
}

/** From 1 to 5, for a color. The lowest and highest that are usual are the ends; what is rare does not stretch the scale. */
export function levels(history: ReadonlyMap<string, number>, kind: CheckKind): (v: number) => number {
  if (kind === 'faces') return toFace;
  const all = [...history.values()].sort((a, b) => a - b);
  const at = (part: number) => all[Math.round((all.length - 1) * part)] ?? 0;
  const low = kind === 'number' ? at(0.05) : 0;
  const high = Math.max(at(0.95), low);
  return (v) => (high === low ? (v > 0 ? 5 : 1) : 1 + Math.round(4 * Math.min(1, Math.max(0, (v - low) / (high - low)))));
}

export interface Contrast {
  /** What was done or not. */
  by: CheckIn;
  with: number;
  without: number;
}

const FEW = 10;
const average = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
const spread = (list: number[], mean: number) => list.reduce((a, b) => a + (b - mean) ** 2, 0) / (list.length - 1) / list.length;

/**
 * What makes the clearest difference to a check-in: its average on days with another one, and on days without. With
 * many things to compare, some always differ by chance; so it takes enough days, and a difference that is hard to miss.
 * Nothing makes a difference to the weather.
 */
export function clearest(days: readonly Day[], c: CheckIn, others: readonly CheckIn[], today: string): Contrast | null {
  if (isYesOrNo(c.kind) || isWeather(c)) return null;
  const history = historyOf(days, c, today);
  let best: Contrast | null = null;
  let most = 3; // times what chance would do
  for (const by of others) {
    if (by.key === c.key || !addsUp(by)) continue;
    const sides: [number[], number[]] = [[], []];
    for (const [day, v] of historyOf(days, by, today)) if (history.has(day)) sides[v > 0 ? 0 : 1].push(history.get(day)!);
    if (sides.some((s) => s.length < FEW)) continue;
    const [a, b] = sides.map(average) as [number, number];
    const clear = Math.abs(a - b) / (Math.sqrt(spread(sides[0], a) + spread(sides[1], b)) || 0.01);
    if (clear > most) [most, best] = [clear, { by, with: a, without: b }];
  }
  return best;
}
