import { afterEach, describe, expect, it } from 'vitest';
import { appointmentsOn, withAppointments, type Appointment } from '../src/index.ts';

const zone = process.env.TZ;
afterEach(() => { process.env.TZ = zone; });
const one = (title: string, start: string, end = start): Appointment => {
  const at = (t: string) => (t.endsWith('Z') ? Date.parse(t) : t);
  return { calendar: 'c', title, start: at(start), end: at(end) };
};
const on = (day: string, ...all: Appointment[]) => appointmentsOn(all, day).map((a) => `${a.isAllDay ? '' : `${a.begins.getHours()}:${String(a.begins.getMinutes()).padStart(2, '0')} `}${a.title}`);

describe('the appointments of a day', () => {
  it('are in its order, first what takes all of it', () => {
    expect(on('2026-12-25', one('Dinner', '2026-12-25 19:00', '2026-12-25 21:30'), one('Nap', '2026-12-25 13:00'), one('Christmas', '2026-12-25', '2026-12-26'), one('Boxing Day', '2026-12-26', '2026-12-27'),
      one('Eve', '2026-12-24', '2026-12-25'), one('Late', '2026-12-24 22:00', '2026-12-25 00:00'), one('Trip', '2026-12-23 09:00', '2026-12-28 18:00'))).toEqual(['Trip', 'Christmas', '13:00 Nap', '19:00 Dinner']);
    expect(on('2026-12-25', one('Midnight', '2026-12-25 00:00'), one('Party', '2026-12-24 21:00', '2026-12-25 02:00'))).toEqual(['21:00 Party', '0:00 Midnight']);
  });

  it('are at the time where the device is', () => {
    const call = one('Call', '2026-12-25T02:00:00Z', '2026-12-25T03:00:00Z');
    const floating = one('Alarm', '2026-12-25 07:00');
    const allDay = one('Christmas', '2026-12-25', '2026-12-26');
    for (const [tz, eve, day] of [['America/New_York', ['21:00 Call'], ['Christmas', '7:00 Alarm']], ['Asia/Tokyo', [], ['Christmas', '7:00 Alarm', '11:00 Call']]] as const) {
      process.env.TZ = tz;
      expect(on('2026-12-24', call, floating, allDay), tz).toEqual(eve);
      expect(on('2026-12-25', call, floating, allDay), tz).toEqual(day);
    }
  });
});

describe('the days to come', () => {
  const now = new Date(2026, 11, 24, 13, 0);
  const days = (later: string[], ...all: Appointment[]) => withAppointments(later.map((day) => ({ day, tasks: [{} as never] })), all, now).map((d) => `${d.day}: ${[...d.tasks.map(() => 'to-do'), ...d.shown.map((a) => a.title)].join(', ')}`);
  it('are those with a to-do or an appointment, and something long is not there every day', () => {
    expect(days(['2026-12-28', '2027-06-01'], one('Today', '2026-12-24 15:00'), one('Lunch', '2026-12-30 12:00'), one('Vacation', '2026-12-26', '2027-01-04'), one('Far', '2027-03-01'))).toEqual([
      '2026-12-26: Vacation', '2026-12-28: to-do, Vacation', '2026-12-30: Vacation, Lunch', '2027-06-01: to-do',
    ]);
  });
  it('begin with tomorrow for what has begun already', () => {
    expect(days([], one('Vacation', '2026-12-20', '2026-12-27'))).toEqual(['2026-12-25: Vacation']);
    // The last day of it was today.
    expect(days([], one('Vacation', '2026-12-20', '2026-12-25'))).toEqual([]);
    expect(days([])).toEqual([]);
  });
});
