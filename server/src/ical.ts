import { DAY, type Appointment } from '@swanflowy/core';
import { WINDOWS_ZONES } from './windows-zones.ts';

/** Reads calendars (iCalendar, RFC 5545), and works out what is in them on some days. */

/** What the clocks say somewhere, as milliseconds that are counted as if they were in UTC, to the moment when they say it. */
type Zone = (clock: number) => number;
const UTC: Zone = (clock) => clock;

interface Time {
  clock: number;
  /** Null for a day, and for a time that is the same wherever you are. */
  zone: Zone | null;
  isDay: boolean;
}

interface Rule {
  unit: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  every: number;
  /** How many times in all; 0 when it does not say. */
  count: number;
  until: Time | null;
  months: Set<number>;
  /** Negative ones count from the end, also in the next two. */
  monthDays: Set<number>;
  /** "MO", or "2MO" and "-1MO" for the second and the last one. */
  weekdays: Set<string>;
  positions: Set<number>;
  weekStart: number;
}

export interface Event {
  /** What it is called in every copy of the calendar. */
  uid: string;
  title: string;
  place: string;
  start: Time;
  end: Time | null;
  /** In milliseconds, when it has no end. */
  lasts: number;
  rule: Rule | null;
  /** Other times at which it takes place too, or does not after all. */
  more: Time[];
  not: Time[];
  /** Single ones that are different, which are events of their own; and where all are different from there on. */
  changes: Change[];
}
interface Change { from: Time; event: Event; isGone: boolean; andLater: boolean }

/** A calendar can be made to keep the server busy for hours: this many days are looked at, and then it is enough. */
const MOST_DAYS = 3_000_000;
const TITLE = 300;

// ---- what is written there ------------------------------------------------------------

interface Line { head: string; value: string }
interface Part { kind: string; lines: Partial<Record<string, Line[]>>; parts: Part[] }

const USED = /^(BEGIN|END|UID|SUMMARY|LOCATION|STATUS|ATTENDEE|DTSTART|DTEND|DURATION|RRULE|RDATE|EXDATE|RECURRENCE-ID|TZID|TZOFFSETFROM|TZOFFSETTO)[;:]/i;

/** Splits "DTSTART;TZID=Europe/Paris:20261225T090000". There can be a colon between quotes. */
function split(line: string): Line {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ':' && !quoted) return { head: line.slice(0, i), value: line.slice(i + 1).trim() };
  }
  return { head: line, value: '' };
}

/** All events of a calendar. Those that its `owner`, a mail address, has declined count as canceled. */
export function readCalendar(file: Buffer, owner = ''): Event[] {
  // Long lines are folded between any two bytes, also those of one letter. So they are put together before they are read as UTF-8.
  const text = file.toString('latin1').replace(/\r?\n[ \t]/g, '');
  if (!/^\W*BEGIN:VCALENDAR\s/i.test(text.slice(0, 100)) || !/END:VCALENDAR\s*$/i.test(text.slice(-1000))) throw new Error('This is not a whole calendar');
  const events: Part[] = [];
  const described = new Map<string, Part>();
  const open: Part[] = [];
  for (const line of text.split(/\r?\n/)) {
    const name = line.match(USED)?.[1]?.toUpperCase();
    if (!name) continue;
    const { head, value } = split(line);
    if (name === 'BEGIN') {
      open.push({ kind: value.toUpperCase(), lines: {}, parts: [] });
      continue;
    }
    const part = open.at(-1);
    if (!part) continue;
    if (name !== 'END') (part.lines[name] ??= []).push({ head, value });
    else if (part.kind === value.toUpperCase()) {
      open.pop();
      if (part.kind === 'VEVENT') events.push(part);
      else if (part.kind === 'VTIMEZONE') described.set(part.lines.TZID?.[0]?.value ?? '', part);
      else open.at(-1)?.parts.push(part);
    }
  }

  const spend = limit();
  const zones = new Map<string, Zone | null>();
  const zoneOf = ({ head }: Line): Zone | null => {
    const name = head.match(/;TZID=("[^"]*"|[^;]*)/i)?.[1]?.replaceAll('"', '');
    if (!name) return null;
    let zone = zones.get(name);
    if (zone === undefined) {
      // To find out about a zone takes as long as looking at many days.
      spend(1000);
      zones.set(name, zone = zoneNamed(WINDOWS_ZONES.get(name.replace(' Standard Time', '')) ?? name) ?? zoneFrom(described.get(name), spend));
    }
    return zone;
  };
  const times = (lines: Line[] = [], otherwise: Zone | null = null) =>
    lines.flatMap((line) => line.value.split(',').flatMap((v) => readTime(v.split('/', 1)[0]!, zoneOf(line) ?? otherwise) ?? []));

  const changes = new Map<string, Change[]>();
  return events.flatMap(({ lines }) => {
    const [start] = times(lines.DTSTART);
    if (!start) return [];
    const uid = lines.UID?.[0]?.value;
    const known = (uid && changes.get(uid)) || [];
    if (uid) changes.set(uid, known);
    const [from] = times(lines['RECURRENCE-ID'], start.zone);
    const isGone = /^CANCELLED$/i.test(lines.STATUS?.[0]?.value ?? '')
      || (owner !== '' && lines.ATTENDEE?.some((a) => /;PARTSTAT=DECLINED/i.test(a.head) && a.value.toLowerCase() === `mailto:${owner.toLowerCase()}`)) === true;
    const event: Event = {
      uid: words(lines.UID), title: words(lines.SUMMARY), place: words(lines.LOCATION), start, end: times(lines.DTEND, start.zone)[0] ?? null, lasts: readDuration(lines.DURATION?.[0]?.value),
      rule: from ? null : readRule(lines.RRULE?.[0]?.value, start), more: from ? [] : times(lines.RDATE, start.zone), not: times(lines.EXDATE, start.zone), changes: from ? [] : known,
    };
    if (from) known.push({ from, event, isGone, andLater: /;RANGE=THISANDFUTURE/i.test(lines['RECURRENCE-ID']![0]!.head) });
    return isGone ? [] : [event];
  });
}

/** On one line, and as a text of its own: as a part of the file, all of that would stay in memory with it. */
const words = (lines: Line[] = []) =>
  Buffer.from((lines[0]?.value ?? '').slice(0, 4 * TITLE), 'latin1').toString().replace(/\\(.)/gs, (_, c: string) => (/n/i.test(c) ? ' ' : c)).replace(/\s+/g, ' ').trim().slice(0, TITLE);

function readTime(written: string, zone: Zone | null): Time | null {
  const m = written.trim().match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/i);
  if (!m) return null;
  const [y, mo, d, h = 0, mi = 0, s = 0] = m.slice(1, 7).map((n) => Number(n ?? 0)) as [number, number, number, number?, number?, number?];
  const day = Date.UTC(y, mo - 1, d);
  if (new Date(day).getUTCMonth() !== mo - 1) return null;
  const isDay = m[4] === undefined;
  return { clock: day + ((h * 60 + mi) * 60 + s) * 1000, zone: isDay ? null : m[7] ? UTC : zone, isDay };
}

/** "P1DT2H" in milliseconds. */
function readDuration(written = ''): number {
  const m = written.match(/^\+?P(?:(\d{1,5})W)?(?:(\d{1,5})D)?(?:T(?:(\d{1,7})H)?(?:(\d{1,7})M)?(?:(\d{1,7})S)?)?$/i);
  const [w, d, h, mi, s] = (m?.slice(1) ?? []).map((n) => Number(n ?? 0));
  return m ? (w! * 7 + d!) * DAY + ((h! * 60 + mi!) * 60 + s!) * 1000 : 0;
}

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** Null when there is none. One that says something no calendar app does, such as the number of a week, does not repeat it. */
function readRule(written: string | undefined, start: Time): Rule | null {
  const said = new Map(written?.toUpperCase().split(';').map((part) => part.trim().split('=', 2) as [string, string]));
  const unit = said.get('FREQ') as Rule['unit'];
  if (!/^(DAILY|WEEKLY|MONTHLY|YEARLY)$/.test(unit) || said.has('BYWEEKNO') || said.has('BYYEARDAY')) return null;
  const list = (name: string) => said.get(name)?.split(',') ?? [];
  const numbers = (name: string) => new Set(list(name).map(Number).filter(Boolean));
  const rule: Rule = {
    unit, every: Math.max(1, Math.trunc(Number(said.get('INTERVAL'))) || 1), count: Math.max(0, Math.trunc(Number(said.get('COUNT'))) || 0),
    until: readTime(said.get('UNTIL') ?? '', start.zone), months: numbers('BYMONTH'), monthDays: numbers('BYMONTHDAY'), positions: numbers('BYSETPOS'),
    weekdays: new Set(list('BYDAY').flatMap((day) => {
      const [, nth, name] = day.trim().match(/^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/) ?? [];
      return name ? `${/^[MY]/.test(unit) ? Number(nth ?? 0) || '' : ''}${name}` : [];
    })),
    weekStart: Math.max(0, WEEKDAYS.indexOf(said.get('WKST') ?? 'MO')),
  };
  // What it leaves open is as it was the first time.
  const first = new Date(start.clock);
  if (!rule.weekdays.size && !rule.monthDays.size) {
    if (unit === 'WEEKLY') rule.weekdays.add(WEEKDAYS[first.getUTCDay()]!);
    if (unit === 'YEARLY' && !rule.months.size) rule.months.add(first.getUTCMonth() + 1);
    if (unit === 'MONTHLY' || unit === 'YEARLY') rule.monthDays.add(first.getUTCDate());
  }
  return rule;
}

// ---- when the clocks say something -------------------------------------------------------

/** `ahead` is by how much the clocks are ahead of UTC at a moment. */
const zoneBy = (ahead: (at: number) => number): Zone => (clock) => {
  const [before, after] = [ahead(clock - DAY), ahead(clock + DAY)];
  const at = clock - before;
  // An hour that comes twice in fall is the first one, and one that is left out in spring goes on from before.
  return before === after || ahead(at) === before || ahead(clock - after) !== after ? at : clock - after;
};

const momentOf = ({ clock, zone }: Time) => (zone ? zone(clock) : clock);

function zoneNamed(name: string): Zone | null {
  try {
    const clocks = new Intl.DateTimeFormat('en-US', {
      timeZone: name, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    return zoneBy((at) => {
      const [mo, d, y, h, mi, s] = clocks.format(at).match(/\d+/g)!.map(Number) as [number, number, number, number, number, number];
      return Date.UTC(y, mo - 1, d, h, mi, s) - Math.floor(at / 1000) * 1000;
    });
  } catch {
    return null;
  }
}

/** A zone with a name of its own, as the calendar describes it: since when the clocks are ahead by how much, and when that repeats. */
function zoneFrom(described: Part | undefined, spend: Spend): Zone | null {
  const changes = described?.parts.flatMap(({ lines }) => {
    const [from, to] = [lines.TZOFFSETFROM, lines.TZOFFSETTO].map((l) => {
      const [, sign, h, mi, s = 0] = l?.[0]?.value.match(/^([+-])(\d\d)(\d\d)(\d\d)?$/) ?? [];
      return (sign === '-' ? -1000 : 1000) * ((Number(h) * 60 + Number(mi)) * 60 + Number(s));
    }) as [number, number];
    const start = readTime(lines.DTSTART?.[0]?.value ?? '', (clock) => clock - from);
    if (!start || Number.isNaN(from + to)) return [];
    const more = lines.RDATE?.flatMap((l) => l.value.split(',').flatMap((v) => readTime(v, null)?.clock ?? [])) ?? [];
    return [...repeats(start, readRule(lines.RRULE?.[0]?.value, start), 0, Date.UTC(2100, 0), spend), ...more].map((clock) => ({ at: clock - from, from, to }));
  }).sort((a, b) => a.at - b.at);
  return changes?.length ? zoneBy((at) => changes.findLast((c) => c.at <= at)?.to ?? changes[0]!.from) : null;
}

// ---- when something takes place ----------------------------------------------------------

/** Counts what it takes, one for each day that is looked at. */
type Spend = (n?: number) => void;
function limit(): Spend {
  let left = MOST_DAYS;
  return (n = 1) => {
    if ((left -= n) < 0) throw new Error('There is too much in this calendar');
  };
}

const dayOf = (clock: number) => Math.floor(clock / DAY);

/** What the clocks say each time: at the start, and then whenever the rule says so. Before `from`, some can be missing. */
function* repeats(start: Time, rule: Rule | null, from: number, to: number, spend: Spend): Generator<number> {
  yield start.clock;
  if (!rule) return;
  const { unit, every, until, months, monthDays, weekdays, positions } = rule;
  const day0 = dayOf(start.clock);
  const first = new Date(start.clock);
  const [year, month] = [first.getUTCFullYear(), first.getUTCMonth()];
  const week = day0 - ((first.getUTCDay() - rule.weekStart + 7) % 7);
  /** The first day of the nth day, week, month or year after the one it starts in. */
  const begin = {
    DAILY: (n: number) => day0 + n, WEEKLY: (n: number) => week + 7 * n,
    MONTHLY: (n: number) => Date.UTC(year, month + n) / DAY, YEARLY: (n: number) => Date.UTC(year + n, 0) / DAY,
  }[unit];
  const isOver = (clock: number) => until !== null
    && (until.isDay || start.isDay ? dayOf(clock) > dayOf(until.clock) : momentOf({ ...start, clock }) > momentOf(until));

  let left = rule.count ? rule.count - 1 : Infinity;
  // Only when they are counted does it have to begin at the beginning.
  const longest = { DAILY: 1, WEEKLY: 7, MONTHLY: 31, YEARLY: 366 }[unit] * every;
  for (let n = rule.count ? 0 : Math.max(0, Math.floor((dayOf(from) - day0) / longest)) * every; begin(n) * DAY < to; n += every) {
    const next = begin(n + 1);
    const days: number[] = [];
    for (let day = begin(n); day < next; day++) {
      spend();
      const at = new Date(day * DAY);
      const [y, m, d] = [at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()];
      const nextMonth = Date.UTC(y, m + 1) / DAY;
      if (months.size && !months.has(m + 1)) {
        day = nextMonth - 1;
        continue;
      }
      const fromEnd = nextMonth - day;
      if (monthDays.size && !monthDays.has(d) && !monthDays.has(-fromEnd)) continue;
      // The second Monday of the year, unless it says in which months.
      const [nth, last] = unit === 'YEARLY' && !months.size ? [day - begin(n) + 1, next - day] : [d, fromEnd];
      const name = WEEKDAYS[at.getUTCDay()]!;
      if (!weekdays.size || weekdays.has(name) || weekdays.has(Math.ceil(nth / 7) + name) || weekdays.has(-Math.ceil(last / 7) + name)) days.push(day);
    }
    for (const [i, day] of days.entries()) {
      const clock = day * DAY + (start.clock - day0 * DAY);
      if (clock <= start.clock || (positions.size && !positions.has(i + 1) && !positions.has(i - days.length))) continue;
      if (left-- <= 0 || isOver(clock)) return;
      yield clock;
    }
  }
}

/** How long it lasts. A day at least when it has no time. */
function lengthOf({ start, end, lasts }: Event): number {
  const length = Math.max(0, end ? momentOf(end) - momentOf(start) : lasts);
  return start.isDay ? Math.max(1, Math.round(length / DAY)) * DAY : length;
}

/** The same without asking what the clocks say, and rather more than that. */
const roughly = ({ start, end, lasts }: Event) => 2 * DAY + Math.max(0, end ? end.clock - start.clock : lasts);

/** What is on from one day to another, both included. With some around it: the device that asks can be in any time zone. */
export function appointmentsIn(events: Event[], from: string, to: string): Omit<Appointment, 'calendar'>[] {
  const [first, last] = [Date.parse(from) - DAY, Date.parse(to) + 2 * DAY];
  const spend = limit();
  const found: Omit<Appointment, 'calendar'>[] = [];
  const add = (event: Event, at: number) => {
    const end = at + lengthOf(event);
    if (at >= last || end < first) return;
    const write = (time: number) => (event.start.zone ? time : new Date(time).toISOString().slice(0, event.start.isDay ? 10 : 16).replace('T', ' '));
    found.push({ title: event.title, ...(event.place ? { place: event.place } : {}), start: write(at), end: write(end) });
  };
  for (const event of events) {
    const { start, rule, more, not, changes } = event;
    const later = changes.filter((c) => c.andLater).sort((a, b) => momentOf(a.from) - momentOf(b.from));
    /** By how much it can be longer or at another time than the rule says. */
    const reach = Math.max(roughly(event), ...later.map((c) => roughly(c.event) + Math.abs(c.event.start.clock - c.from.clock)));
    const isNear = ({ clock }: Time) => {
      if (clock <= first - reach || clock >= last + reach) return false;
      // What the clocks say in a zone takes far longer to find out than what day it is.
      spend(100);
      return true;
    };
    // Written as a day, it is about that day, whatever the time.
    const key = (t: Time) => (t.isDay || start.isDay ? dayOf(t.clock) : momentOf(t));
    const others = new Set([...not, ...changes.map((c) => c.from)].filter(isNear).map(key));
    const all = [...repeats(start, rule, first - reach, last + reach, spend)].map((clock): Time => ({ ...start, clock }));
    for (const time of [...all, ...more].filter(isNear)) {
      const at = momentOf(time);
      if (others.has(at) || others.has(dayOf(time.clock))) continue;
      others.add(key(time));
      const change = later.findLast((c) => momentOf(c.from) <= at);
      if (!change) add(event, at);
      else if (!change.isGone) add(change.event, at + momentOf(change.event.start) - momentOf(change.from));
    }
  }
  return found;
}
