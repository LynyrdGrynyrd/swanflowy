import { addDays, formatDate, isDay, parseDate } from './dates.ts';
import { isBlank } from './id.ts';
import { openList } from './lists.ts';
import type { Outline } from './outline.ts';
import { fold } from './search.ts';
import { titleOf } from './text.ts';
import { CHECK_INS, JOURNAL, type Draft, type Node } from './types.ts';

/**
 * The journal is a list with one bullet per day. What was checked in stands in the note of that bullet as tags,
 * "#mood:4 #coffee:2 #walk", and what was written that day is inside it. What can be checked in is a list of bullets
 * too, each with a line in its note such as "#coffee count, at most 3 a day".
 */

// ---- what can be checked in -------------------------------------------------------

/** Five faces, yes or no, something to count, or a number to fill in. */
export const CHECK_KINDS = ['faces', 'yes', 'count', 'number'] as const;
export type CheckKind = (typeof CHECK_KINDS)[number];

export interface Goal {
  most: boolean;
  n: number;
  per: 'day' | 'week';
}

export interface CheckIn {
  /** Its bullet. */
  id: string;
  /** The tag that it has on a day. It stays the same when the name changes. */
  key: string;
  name: string;
  kind: CheckKind;
  /** What a number is in, such as "h". */
  unit: string;
  goal: Goal | null;
}

const KEY = String.raw`[\p{L}\p{N}_][\p{L}\p{N}_-]*`;

const TAG = new RegExp(`#(${KEY})`, 'u');

export function readCheckIn(node: Pick<Node, 'id' | 'text' | 'note'>): CheckIn {
  const name = titleOf(node.text);
  const note = node.note.replace(TAG, '');
  const goal = note.match(/\bat (most|least) (\d+(?:\.\d+)?) a (day|week)\b/);
  const [, kind = 'yes', unit = ''] = note.match(/\b(faces|yes|count|number)\b(?: in ([^,]+))?/) ?? [];
  return {
    id: node.id, name, key: fold(node.note.match(TAG)?.[1] ?? keyFor(name)), kind: kind as CheckKind, unit: unit.trim(),
    goal: goal && kind !== 'faces' ? { most: goal[1] === 'most', n: Number(goal[2]), per: goal[3] as Goal['per'] } : null,
  };
}

export const describeGoal = ({ most, n, per }: Goal) => `at ${most ? 'most' : 'least'} ${n} a ${per}`;

/** The note of the bullet for a check-in; `readCheckIn` understands it. */
export const noteOf = ({ key, kind, unit, goal }: Omit<CheckIn, 'id' | 'name'>) =>
  [`#${key} ${kind === 'yes' ? 'yes or no' : kind}${unit ? ` in ${unit.replace(/,/g, ' ')}` : ''}`, goal && describeGoal(goal)].filter(Boolean).join(', ');

/** What there is to check in. Two with the same tag, made on two devices, are one. */
export function checkIns(o: Outline): CheckIn[] {
  const all = new Map<string, CheckIn>();
  for (const id of o.children(CHECK_INS)) {
    const node = o.content(id);
    if (!node || node.done !== null || !titleOf(node.text)) continue;
    const c = readCheckIn(node);
    if (!all.has(c.key)) all.set(c.key, c);
  }
  return [...all.values()];
}

const keyFor = (name: string) => fold(name).replace(/[^\p{L}\p{N}_]+/gu, '-').replace(/^-+|-+$/g, '') || 'check';

/** A tag for a new check-in that no other one has. One that was deleted gets its days back when it is made again. */
export function newKey(o: Outline, name: string): string {
  const taken = new Set(checkIns(o).map((c) => c.key));
  const base = keyFor(name);
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}-${n}`;
  return key;
}

// ---- days -------------------------------------------------------------------------

const VALUES = new RegExp(String.raw`(?<![\p{L}\p{N}_#/&])#(${KEY})(?::(\d+(?:\.\d+)?))?(?![\p{L}\p{N}_:-])`, 'gu');

// Nodes are immutable, so what we work out about one stays true for that object.
const read = new WeakMap<Node, ReadonlyMap<string, number>>();

/** What was checked in on a day: a number for each tag, 1 when there is none. Of a tag that is there twice, the higher one. */
export function valuesOf(day: Node): ReadonlyMap<string, number> {
  let hit = read.get(day);
  if (!hit) {
    const values = new Map<string, number>();
    for (const [, key, v = '1'] of day.note.matchAll(VALUES)) values.set(fold(key!), Math.max(values.get(fold(key!)) ?? 0, Number(v)));
    read.set(day, (hit = values));
  }
  return hit;
}

export const checkedOn = (o: Outline, day: string, c: CheckIn): number | null => {
  const node = o.get(day);
  return node && !o.isDeleted(day) ? (valuesOf(node).get(c.key) ?? null) : null;
};

/** How a check-in stands in the note of a day. Nothing for a "no": that is a day without the tag. */
export const tagOf = ({ key, kind }: Pick<CheckIn, 'key' | 'kind'>, value: number): string =>
  kind === 'yes' ? (value ? `#${key}` : '') : `#${key}:${Math.round(Math.max(0, value) * 100) / 100}`;

/** Checks something in, or takes it back with null. */
export function checkIn(o: Outline, day: string, { key, kind }: Pick<CheckIn, 'key' | 'kind'>, value: number | null): Draft[] {
  const note = o.get(day)?.note ?? '';
  const tag = value === null ? '' : tagOf({ key, kind }, value);
  let isThere = false;
  const rest = note.replace(VALUES, (all, k: string) => {
    if (fold(k) !== key) return all;
    const next = isThere ? '' : tag;
    isThere = true;
    return next;
  });
  const v = (isThere ? rest : `${note} ${tag}`).replace(/ {2,}/g, ' ').trim();
  const isGone = o.isDeleted(day); // or was never there
  if (isGone ? !tag : v === note) return [];
  // A day in the trash comes back with what it had, which can be just what is checked in now.
  return [...openList(o, day), ...(v === note ? [] : [{ t: 'text', id: day, f: 'note', base: note, v } as const])];
}

/** Whether a note has nothing but these check-ins. */
export const isOnlyCheckIns = (note: string, all: readonly CheckIn[]) =>
  note.replace(VALUES, (tag, k: string) => (all.some((c) => c.key === fold(k)) ? '' : tag)).trim() === '';

/** A number that was typed: "7.5", "7,5" or "7:30". Null when there is nothing, undefined when it is something else. */
export function readNumber(typed: string): number | null | undefined {
  const text = typed.trim().replace(',', '.');
  if (!text) return null;
  const [, hours, minutes] = text.match(/^(\d+):([0-5]\d)$/) ?? [];
  if (hours) return Math.round((Number(hours) + Number(minutes) / 60) * 100) / 100;
  return /^\d*\.?\d+$|^\d+\.$/.test(text) ? Math.round(Number(text) * 100) / 100 : undefined;
}

export interface Day {
  /** "2026-12-25" */
  day: string;
  values: ReadonlyMap<string, number>;
  /** What was written that day. */
  written: Node[];
}

const NOTHING: ReadonlyMap<string, number> = new Map();
export function readDay(o: Outline, day: string): Day {
  const node = o.get(day);
  if (!node || o.isDeleted(day)) return { day, values: NOTHING, written: [] };
  return { day, values: valuesOf(node), written: o.children(day).map((id) => o.content(id)).filter((n): n is Node => n !== undefined && !isBlank(n)) };
}

/** The days that have something, the newest first. */
export const journal = (o: Outline): Day[] =>
  o.children(JOURNAL).filter(isDay).sort().reverse().map((day) => readDay(o, day)).filter((d) => d.values.size > 0 || d.written.length > 0);

// ---- looking back -------------------------------------------------------------------

/**
 * What one check-in was on each day it is known, the newest first. On a day in the past that has something else, not
 * checking "yes" means no, and not counting means none, from the first day that it was used.
 */
export function historyOf(days: readonly Day[], { key, kind }: CheckIn, today: string): Map<string, number> {
  const out = new Map<string, number>();
  const first = days.findLast((d) => d.values.has(key))?.day;
  for (const { day, values } of days) {
    const v = values.get(key);
    if (v !== undefined) out.set(day, kind === 'yes' ? Math.min(v, 1) : v);
    else if ((kind === 'yes' || kind === 'count') && first && day > first && day < today) out.set(day, 0);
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

/** In how many of the last 30 days, or 12 weeks, the goal was kept. One that is still going on, or began halfway, does not count. */
export function keptIn(history: ReadonlyMap<string, number>, goal: Goal, today: string, firstDay: number): { kept: number; of: number } {
  const current = goal.per === 'day' ? today : weekOf(today, firstDay);
  const first = [...history.keys()].at(-1) ?? today;
  const sums = new Map<string, number>();
  for (const [day, v] of history) {
    const at = goal.per === 'day' ? day : weekOf(day, firstDay);
    if (at < current && at >= first) sums.set(at, (sums.get(at) ?? 0) + v);
  }
  const last = [...sums.values()].slice(0, goal.per === 'day' ? 30 : 12);
  return { kept: last.filter((n) => isKept(goal, n)).length, of: last.length };
}

/** From 1 to 5, for a color. The lowest and highest that are usual are the ends; what is rare does not stretch the scale. */
export function levels(history: ReadonlyMap<string, number>, kind: CheckKind): (v: number) => number {
  if (kind === 'faces') return (v) => Math.min(5, Math.max(1, Math.round(v)));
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
 */
export function clearest(days: readonly Day[], c: CheckIn, others: readonly CheckIn[], today: string): Contrast | null {
  if (c.kind === 'yes') return null;
  const history = historyOf(days, c, today);
  let best: Contrast | null = null;
  let most = 3; // times what chance would do
  for (const by of others) {
    if (by.key === c.key || (by.kind !== 'yes' && by.kind !== 'count')) continue;
    const sides: [number[], number[]] = [[], []];
    for (const [day, v] of historyOf(days, by, today)) if (history.has(day)) sides[v > 0 ? 0 : 1].push(history.get(day)!);
    if (sides.some((s) => s.length < FEW)) continue;
    const [a, b] = sides.map(average) as [number, number];
    const clear = Math.abs(a - b) / (Math.sqrt(spread(sides[0], a) + spread(sides[1], b)) || 0.01);
    if (clear > most) [most, best] = [clear, { by, with: a, without: b }];
  }
  return best;
}
