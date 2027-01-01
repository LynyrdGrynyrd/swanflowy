import type { Appointment } from './answers.ts';
import { addDays, formatDate, parseDate } from './dates.ts';
import type { AgendaDay } from './tasks.ts';

/** How far ahead the To-dos page includes calendar appointments. */
export const DAYS_AHEAD = 28;

/** The calendar with the birthdays of the owner's contacts. */
export const BIRTHDAYS = 'birthdays';
/** Stands for the main calendar at Google, as long as only the server knows of an event that was just added there. */
export const JUST_ADDED = 'just-added';

/** An appointment as it is on one day, where this device is. */
export interface Shown extends Appointment {
  /** Present only for a linked time block in the local plan. */
  task?: string;
  begins: Date;
  ends: Date;
  /** It takes all of this day, so that there is nothing to say about the time. */
  isAllDay: boolean;
}

const dateOf = (at: number | string) => (typeof at === 'number' ? new Date(at) : parseDate(at));

/** What is on some day, in the order of the day; first what takes all of it. */
export function appointmentsOn(all: readonly Appointment[], day: string): Shown[] {
  const from = parseDate(day);
  const to = addDays(from, 1);
  return all.map((a) => ({ ...a, begins: dateOf(a.start), ends: dateOf(a.end) }))
    // One without a length is on that day too.
    .filter(({ begins, ends }) => begins < to && (ends > from || begins >= from))
    .map((a) => ({ ...a, isAllDay: a.begins <= from && a.ends >= to }))
    .sort((a, b) => Number(b.isAllDay) - Number(a.isAllDay) || a.begins.getTime() - b.begins.getTime() || a.title.localeCompare(b.title));
}

/**
 * The days after today that have a to-do or an appointment. Two weeks of vacation are there on the first day, and on
 * those that have something else too, so that the page is not fourteen times the same.
 */
export function withAppointments(later: readonly AgendaDay[], all: readonly Appointment[], now = new Date()): (AgendaDay & { shown: Shown[] })[] {
  const [tomorrow, last] = [1, DAYS_AHEAD].map((n) => formatDate(addDays(now, n))) as [string, string];
  const tasks = new Map(later.map((d) => [d.day, d.tasks]));
  const first = all.map((a) => formatDate(dateOf(a.start))).map((day) => (day < tomorrow ? tomorrow : day)).filter((day) => day <= last);
  return [...new Set([...tasks.keys(), ...first])].sort()
    .map((day) => ({ day, tasks: tasks.get(day) ?? [], shown: appointmentsOn(all, day) })).filter((d) => d.tasks.length || d.shown.length);
}
