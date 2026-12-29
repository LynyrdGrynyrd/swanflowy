import { postpone, redate, toNext, workDate, type Tree } from './commands.ts';
import { addDays, DAY, dayOf, formatDate, joinDue, nextDue, splitDue } from './dates.ts';
import { isBlank } from './id.ts';
import { checkIns, readDay } from './journal.ts';
import { inList } from './lists.ts';
import type { Outline } from './outline.ts';
import { agenda, agendaDates, readTask } from './tasks.ts';
import { dueIn, withDue } from './text.ts';
import { INBOX, type Draft, type Node } from './types.ts';

/**
 * Taking leave of a day. The three for tomorrow are what has priority 1 on that day, whoever gave it and when. So nothing
 * is kept for them, what was put off counts, and in the morning they come first.
 */

const tomorrowOf = (now: Date) => formatDate(addDays(now, 1));

export interface Closing {
  /** What is open and would be late tomorrow. Something with a date that is not a to-do just passes. */
  left: Node[];
  /** What waits in the inbox without a day, the newest first. */
  inbox: Node[];
  /** What tomorrow can begin with: all that is for that day, the first ones on top, and some that could be. */
  tomorrow: Node[];
  /** Whether something can still be checked in, or answered. */
  journal: boolean;
}

/** What there is to go through at the end of a day. `gone` has what was let go just now: it does not come back in another place. */
export function toClose(o: Outline, now = new Date(), gone: ReadonlySet<string> = new Set()): Closing {
  const { overdue, today, undated } = agenda(o, addDays(now, 1));
  const free = undated.map((t) => t.node).filter((n) => !gone.has(n.id));
  const recent = free.filter((n) => !n.priority && now.getTime() - n.created < 7 * DAY).sort((a, b) => b.created - a.created);
  const planned = today.map((t) => t.node).sort((a, b) => Number(isFirst(b, now)) - Number(isFirst(a, now)));
  const { values } = readDay(o, formatDate(now));
  return {
    left: overdue.map((t) => t.node),
    inbox: inList(o, INBOX).map((id) => o.content(id)!).filter((n) => n.done === null && n.kind !== 'idea' && !isBlank(n) && !dueIn(n) && !gone.has(n.id)),
    // Eight are quick to choose from.
    tomorrow: [...planned, ...[...free.filter((n) => n.priority), ...recent].slice(0, Math.max(0, 8 - planned.length))],
    journal: checkIns(o).some((c) => !values.has(c.key)),
  };
}

/**
 * Whether it is time for that: from 5pm, when there is something to go through. Also on the weekend: the three for tomorrow
 * are for all of life, nobody told the app when they work, and Sunday evening is when Monday begins.
 */
export function isEvening(o: Outline, now = new Date()): boolean {
  if (now.getHours() < 17) return false;
  // What is late has a date, and is found without looking at everything.
  if (agenda(o, addDays(now, 1), o.walkMarked()).overdue.length) return true;
  const { inbox, tomorrow, journal } = toClose(o, now);
  // With one to three first ones the day was closed, whatever device that was on. What is there every day was not chosen.
  const chosen = tomorrow.filter((n) => isFirst(n, now) && !dueIn(n)!.repeat).length;
  return (chosen === 0 || chosen > 3) && (inbox.length > 0 || tomorrow.length > 0 || journal);
}

/** Takes the date away; everything else stays. What repeats would lose its rhythm with that, so it only skips this time. */
export function letGo(node: Node, now = new Date()): Draft[] {
  const due = dueIn(node);
  const next = due?.repeat && nextDue(due.date, due.repeat, now);
  return next ? toNext(node, next) : [redate(node, null)];
}

const isFor = (node: Node, day: string) => agendaDates(node).some((d) => dayOf(d.date) === day);

/** Whether it is one of the three for tomorrow. */
export const isFirst = (node: Node, now = new Date()) => node.priority === 1 && isFor(node, tomorrowOf(now));

export const putFirst = (node: Node, now = new Date()): Draft[] => [
  ...(isFor(node, tomorrowOf(now)) ? [] : [postpone(node, now)]),
  { t: 'set', id: node.id, f: 'priority', v: 1 },
];

/** As it was `before`, when that was a moment ago. Otherwise it stays on that day, and comes right after the first ones. */
export const takeBack = (node: Node, before?: Node): Draft[] => [
  ...(before && !workDate(before) ? [redate(node, null)] : []),
  { t: 'set', id: node.id, f: 'priority', v: before ? before.priority : 2 },
];

/** Something new to begin tomorrow with. A time in it is read, but a later day is what it is about: "slides for friday". */
export function newFirst(typed: string, now = new Date()): Tree {
  const tomorrow = tomorrowOf(now);
  const { text } = readTask(typed, now);
  const due = dueIn({ text, note: '' });
  const isLater = due !== null && dayOf(due.date) > tomorrow;
  // It is new, so it was not put off: what repeats counts from tomorrow.
  const to = due && !isLater ? joinDue(tomorrow, splitDue(due.date).time, due.repeat) : tomorrow;
  return { text: withDue({ text: isLater ? typed : text, note: '' }, to).v, kind: 'todo', priority: 1, children: [] };
}
