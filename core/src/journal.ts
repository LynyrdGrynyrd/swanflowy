import { isDay } from './dates.ts';
import { isBlank, isPlan } from './id.ts';
import { openList } from './lists.ts';
import type { Outline } from './outline.ts';
import { fold, titleOf } from './text.ts';
import { CHECK_INS, JOURNAL, type Draft, type Node } from './types.ts';

/**
 * The journal is a list with one bullet per day. What was checked in stands in the note of that bullet as tags,
 * "#mood:4 #coffee:2 #walk", and what was written that day is inside it. What can be checked in is a list of bullets
 * too, each with a line in its note such as "#coffee count, at most 3 a day". The answer to a question, "#thanks words:
 * What was good today?", is a bullet of that day with the tag "#thanks" in its note.
 */

// ---- what can be checked in -------------------------------------------------------

/** Five faces, yes or no, something to count, a number to fill in, or a question that is answered in words. */
const CHECK_KINDS = ['faces', 'yes', 'count', 'number', 'words'] as const;
export type CheckKind = (typeof CHECK_KINDS)[number];

/** Whether it is only known that it was done, or not. A question is one of those: it was answered. */
export const isYesOrNo = (kind: CheckKind) => kind === 'yes' || kind === 'words';

/** The one of the five faces, from 1 to 5, that is closest to a number. An average is between two of them. */
export const toFace = (value: number) => Math.min(5, Math.max(1, Math.round(value)));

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
  /** What is asked, for one that is answered in words. */
  question: string;
  goal: Goal | null;
}

const KEY = String.raw`[\p{L}\p{N}_][\p{L}\p{N}_-]*`;

const TAG = new RegExp(`#(${KEY})`, 'u');

export function readCheckIn(node: Pick<Node, 'id' | 'text' | 'note'>): CheckIn {
  const name = titleOf(node.text);
  // Whatever the question says, it is not about the kind or the goal.
  const [all, note = all, question = ''] = node.note.replace(TAG, '').match(/^([^:]*\bwords\b[^:]*):([^]*)$|^[^]*$/)!;
  const goal = note.match(/\bat (most|least) (\d+(?:\.\d+)?) a (day|week)\b/);
  const [, kind = 'yes', unit = ''] = note.match(/\b(faces|yes|count|number|words)\b(?: in ([^,]+))?/) ?? [];
  return {
    id: node.id, name, key: fold(node.note.match(TAG)?.[1] ?? keyFor(name)), kind: kind as CheckKind, unit: unit.trim(), question: question.trim(),
    goal: goal && kind !== 'faces' ? { most: goal[1] === 'most', n: Number(goal[2]), per: goal[3] as Goal['per'] } : null,
  };
}

/** Whether what is checked in adds up, so that a day without it has none. How someone slept or felt is not known then. */
export const addsUp = ({ kind, goal }: Pick<CheckIn, 'kind' | 'goal'>) => kind !== 'faces' && (kind !== 'number' || goal?.per === 'week');

export const describeGoal = ({ most, n, per }: Goal) => `at ${most ? 'most' : 'least'} ${n} a ${per}`;

/** The note of the bullet for a check-in; `readCheckIn` understands it. */
export const noteOf = ({ key, kind, unit, goal, question }: Omit<CheckIn, 'id' | 'name'>) =>
  [`#${key} ${kind === 'yes' ? 'yes or no' : kind}${unit ? ` in ${unit.replace(/,/g, ' ')}` : ''}`, goal && describeGoal(goal)].filter(Boolean).join(', ')
  + (kind === 'words' && question ? `: ${question}` : '');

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

/** The bullets of what the server checks in by itself have an id that begins like this. */
export const WEATHER = 'weather-';
export const isWeather = ({ id }: Pick<CheckIn, 'id'>) => id.startsWith(WEATHER);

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
  isYesOrNo(kind) ? (value ? `#${key}` : '') : `#${key}:${Math.round(Math.max(0, value) * 100) / 100}`;

/** A note with this tag in the place of the one for that check-in, or else at the end. */
function withTag(note: string, key: string, tag: string): string {
  let isThere = false;
  const rest = note.replace(VALUES, (all, k: string) => {
    if (fold(k) !== key) return all;
    const next = isThere ? '' : tag;
    isThere = true;
    return next;
  });
  return (isThere ? rest : `${note} ${tag}`).replace(/ {2,}/g, ' ').trim();
}

/** Checks something in, or takes it back with null. */
export function checkIn(o: Outline, day: string, { key, kind }: Pick<CheckIn, 'key' | 'kind'>, value: number | null): Draft[] {
  const note = o.get(day)?.note ?? '';
  const tag = value === null ? '' : tagOf({ key, kind }, value);
  const v = withTag(note, key, tag);
  const isGone = o.isDeleted(day); // or was never there
  if (isGone ? !tag : v === note) return [];
  // A day in the trash comes back with what it had, which can be just what is checked in now.
  return [...openList(o, day), ...(v === note ? [] : [{ t: 'text', id: day, f: 'note', base: note, v } as const])];
}

/**
 * For undoing what was checked in some time ago. Texts that both changed are merged, and of two numbers the higher one
 * stays, so a day with another check-in since then would keep the number that is to go. This takes back each check-in that
 * the edit is about by itself, unless it was changed again. Any other edit stays as it is.
 */
export function undoCheckIns(o: Outline, d: Draft): Draft {
  const note = o.get(d.id)?.note ?? '';
  if (d.t !== 'text' || d.f !== 'note' || !isDay(d.id) || d.base === note) return d;
  const [from, to, now] = [d.base, d.v, note].map((n) => new Map([...n.matchAll(VALUES)].map(([tag, key]) => [fold(key!), tag])));
  const written = (n: string) => n.replace(VALUES, '').replace(/\s+/g, ' ').trim();
  if (written(d.base) !== written(d.v)) return d;
  let v = note;
  for (const key of new Set([...from!.keys(), ...to!.keys()])) {
    if (from!.get(key) !== to!.get(key) && now!.get(key) === from!.get(key)) v = withTag(v, key, to!.get(key) ?? '');
  }
  return { ...d, base: note, v };
}

/** What a note says apart from these check-ins. */
export const besides = (note: string, all: readonly CheckIn[]) =>
  note.replace(VALUES, (tag, k: string) => (all.some((c) => c.key === fold(k)) ? '' : tag)).trim();

export const isOnlyCheckIns = (note: string, all: readonly CheckIn[]) => besides(note, all) === '';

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
/** What is asked every day. */
export const questions = (o: Outline) => checkIns(o).filter((c) => c.kind === 'words');
export function readDay(o: Outline, day: string, asked = questions(o)): Day {
  const node = o.get(day);
  if (!node || o.isDeleted(day)) return { day, values: NOTHING, written: [] };
  // What was planned is not what happened.
  const written = o.children(day).map((id) => o.content(id)).filter((n): n is Node => n !== undefined && !isBlank(n) && !isPlan(n.id));
  const answered = asked.filter((c) => written.some((n) => isAnswer(n, c)));
  return { day, values: answered.length ? new Map([...valuesOf(node), ...answered.map((c) => [c.key, 1] as const)]) : valuesOf(node), written };
}

/** Whether a bullet of a day answers this question. */
export const isAnswer = (node: Node, { key }: Pick<CheckIn, 'key'>) => valuesOf(node).has(key);

export const hasSomething = (d: Day) => d.values.size > 0 || d.written.length > 0;

/** The days that have something, the newest first. */
export function journal(o: Outline): Day[] {
  const asked = questions(o);
  return o.children(JOURNAL).filter(isDay).sort().reverse().map((day) => readDay(o, day, asked)).filter(hasSomething);
}
