const pad = (n: number) => String(n).padStart(2, '0');

/** "2026-12-25" or "2026-12-25 09:00", in local time. */
export function formatDate(d: Date, withTime = false): string {
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return withTime ? `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}` : day;
}

export function parseDate(value: string): Date {
  const [y, mo, d, h = 0, mi = 0] = value.split(/[- :]/).map(Number);
  return new Date(y!, mo! - 1, d!, h, mi);
}

/** In milliseconds. */
export const DAY = 86_400_000;
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** The day of "2026-12-25 09:00". */
export const dayOf = (date: string) => date.slice(0, 10);
export const hasTime = (date: string) => date.length > 10;
/** Whether it is a day, which is also the id of the bullet for that day in the journal. */
export const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && formatDate(parseDate(v)) === v;

/**
 * What stands behind an @ in a text, in its parts: "2026-12-25 09:00 every week". The date is the day, and the time
 * when there is one.
 */
export function splitDue(due: string): { date: string; day: string; time: string; repeat: string | null } {
  const [, date = due, day = due, time = '', repeat = null] = due.match(/^(([\d-]+)(?: ([\d:]+))?)(?: (every.*))?$/) ?? [];
  return { date, day, time, repeat };
}

/** Puts it together again; parts that are missing are left out. */
export const joinDue = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' ');

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june', 'july',
  'august', 'september', 'october', 'november', 'december',
];
/** Numbers as people say them. */
export const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const toDigits = (_: string, before: string, n: string) => `${before} ${NUMBERS.indexOf(n) + 1}`;
const lookup = (names: string[], word: string) =>
  word.length >= 3 ? names.findIndex((n) => n === word || (word.length <= 4 && n.startsWith(word))) : -1;

let dayFirst = false;
/** The app says how its owner writes dates. For agents the month always comes first. */
export function setDayFirst(is: boolean) {
  dayFirst = is;
}

/**
 * Understands "today", "tomorrow 5pm", "fri", "next tue 9:30", "in 3 days",
 * "2w", "dec 25", "25 dec 2027", "12/25", "2026-12-25 14:00" and "tonight".
 * Of "12/25" and "25/12" only one can be a date, so both are read; "5/6" is in May, or in June where the day comes first.
 */
export function parseWhen(input: string, now = new Date()): string | null {
  let s = input.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  // As programs write it: "2026-12-25T09:00:00". With a time zone, it is what the clock says here at that moment. Without the T, "09:00-10:00" is from when to when.
  const [, on = '', at, zone] = s.match(/^(\d{4}-\d{2}-\d{2})[t ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?((?<=t\S+)(?:z|[+-]\d{2}:?\d{2}))?$/) ?? [];
  if (zone && isDay(on)) {
    const moment = new Date(`${on}T${at}${zone.toUpperCase()}`);
    return Number.isNaN(moment.getTime()) ? null : formatDate(moment, true);
  }
  if (on) s = `${on} ${at}`;
  // "today @ 3pm"
  s = s.replace(/(^| )@ ?(?=\d|noon|midnight)/, '$1at ').replace(new RegExp(`^(in) (${NUMBERS.join('|')})\\b`), toDigits);
  let time: [number, number] | null = null;
  const takeTime = (re: RegExp, read: (m: RegExpMatchArray) => [number, number] | null) => {
    if (time) return;
    const m = s.match(re);
    const t = m && read(m);
    if (!m || !t || t[0] > 23 || t[1] > 59) return;
    time = t;
    s = (s.slice(0, m.index).replace(/,$/, '') + ' ' + s.slice(m.index! + m[0].length)).trim().replace(/\s+/g, ' ');
  };
  takeTime(/(?:^| )(?:at )?(\d{1,2})(?::(\d{2}))? ?([ap]\.m\.|am|pm|a|p)(?![a-z])/, (m) => {
    const h = Number(m[1]);
    return h < 1 || h > 12 ? null : [(h % 12) + (m[3]!.startsWith('p') ? 12 : 0), Number(m[2] ?? 0)];
  });
  takeTime(/(?:^| )(?:at )?(\d{1,2}):(\d{2})\b/, (m) => [Number(m[1]), Number(m[2])]);
  takeTime(/(?:^| )(?:at )?(noon|midnight)\b/, (m) => (m[1] === 'noon' ? [12, 0] : [0, 0]));
  takeTime(/(?:^| )at (\d{1,2})(?: o'?clock)?(?![\d:/.-])/, (m) => {
    // "at 5" is in the afternoon, "at 9" in the morning.
    const h = Number(m[1]);
    return [h >= 1 && h <= 6 ? h + 12 : h, 0];
  });
  // Once the evening has begun, "tonight" is just today.
  s = s.replace(/\btonight\b/, time || now.getHours() >= 19 ? 'today' : 'today evening').replace(/\bthis (?=morning|afternoon|evening)/, 'today ');
  takeTime(/(?:^| )(?:in the |at )?(morning|afternoon|evening|night)\b/, (m) => [{ morning: 9, afternoon: 15, evening: 19, night: 21 }[m[1]!]!, 0]);

  const wait = s.match(/^in (\d{1,3}|an?|half an) (hours?|hrs?|minutes?|mins?)$/);
  if (wait) {
    const n = wait[1] === 'half an' ? 0.5 : Number(wait[1]) || 1;
    return formatDate(new Date(now.getTime() + n * (wait[2]!.startsWith('h') ? 3_600_000 : 60_000)), true);
  }
  s = s.replace(/^in an? /, 'in 1 ').replace(/^(?:on|by) /, '');
  // The weekday in "Mon, Jan 4" says nothing more, and neither do the small words in "the 5th of June".
  const weekday = s.match(/^([a-z]+),? (?=(?:the )?\d{1,2}(?:st|nd|rd|th)\b|\d{1,2} (?!day|week|month|year)[a-z]{3}|[a-z]{3,}\.? \d|\d{4}-|\d{1,2}\/)/);
  if (weekday && lookup(DAYS, weekday[1]!) >= 0) s = s.slice(weekday[0].length);
  s = s.replace(/^(?:the )?(\d{1,2}(?:st|nd|rd|th)?) (?:of )?(?=[a-z]{3})/, '$1 ');

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const plus = (days: number) => addDays(today, days);
  const exact = (y: number, mo: number, d: number) => {
    const date = new Date(y, mo, d);
    return date.getMonth() === mo && date.getDate() === d ? date : null;
  };
  /** A date without a year means the next time it comes around; for February 29 that can take eight years. */
  const coming = (mo: number, d: number, y?: number) => {
    if (y !== undefined) return exact(y < 100 ? 2000 + y : y, mo, d);
    for (let i = 0; i <= 8; i++) {
      const date = exact(today.getFullYear() + i, mo, d);
      if (date && date >= today) return date;
    }
    return null;
  };
  /** The same for a day of the month: the next one that has it. */
  const comingDay = (d: number) => {
    for (let i = 0; i <= 2; i++) {
      const date = new Date(today.getFullYear(), today.getMonth() + i, d);
      if (date.getDate() === d && date >= today) return date;
    }
    return null;
  };

  let day: Date | null = null;
  let m: RegExpMatchArray | null;
  if (!s) {
    if (!time) return null;
    // A bare time that has already passed means tomorrow.
    day = time[0] * 60 + time[1] <= now.getHours() * 60 + now.getMinutes() ? plus(1) : today;
  } else if (/^(today|tod)$/.test(s)) day = today;
  else if (/^(tomorrow|tom|tmr|tmrw)$/.test(s)) day = plus(1);
  else if (/^(the )?day after tomorrow$/.test(s)) day = plus(2);
  else if (s === 'yesterday') day = plus(-1);
  else if (s === 'this weekend') day = today.getDay() === 0 ? today : plus(6 - today.getDay());
  else if (s === 'next week') day = plus(7 - ((today.getDay() + 6) % 7));
  else if (s === 'next month') day = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  else if ((m = s.match(/^(?:at )?(?:the )?end of (?:the |this )?(month|year)$/)))
    day = new Date(today.getFullYear(), m[1] === 'year' ? 12 : today.getMonth() + 1, 0);
  else if ((m = s.match(/^(?:in )?(\d{1,3}) ?(d|days?|w|weeks?|mo|months?|y|years?)$/))) {
    const n = Number(m[1]);
    if (m[2]!.startsWith('d')) day = plus(n);
    else if (m[2]!.startsWith('w')) day = plus(n * 7);
    else day = addMonths(today, m[2]!.startsWith('y') ? 12 * n : n);
  } else if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) day = exact(+m[1]!, +m[2]! - 1, +m[3]!);
  else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/))) {
    const [a, b] = [+m[1]!, +m[2]!];
    day = coming(...((dayFirst ? b <= 12 : a > 12) ? [b - 1, a] as const : [a - 1, b] as const), m[3] ? +m[3] : undefined);
  }
  else if ((m = s.match(/^([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/)) && lookup(MONTHS, m[1]!) >= 0)
    day = coming(lookup(MONTHS, m[1]!), +m[2]!, m[3] ? +m[3] : undefined);
  else if ((m = s.match(/^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)\.?(?:,? (\d{4}))?$/)) && lookup(MONTHS, m[2]!) >= 0)
    day = coming(lookup(MONTHS, m[2]!), +m[1]!, m[3] ? +m[3] : undefined);
  else if ((m = s.match(/^(?:the )?(\d{1,2})(?:st|nd|rd|th)$/)))
    day = comingDay(+m[1]!);
  else if ((m = s.match(/^(next |this )?([a-z]+)$/)) && lookup(DAYS, m[2]!) >= 0) {
    const ahead = (lookup(DAYS, m[2]!) - today.getDay() + 7) % 7 || 7;
    // "next fri" is the one in next week, counting weeks from Monday.
    const daysLeftThisWeek = 7 - (today.getDay() || 7);
    day = plus(m[1] === 'next ' && ahead <= daysLeftThisWeek ? ahead + 7 : ahead);
  }
  if (!day) return null;
  if (!time) return formatDate(day);
  const [h, mi] = time as [number, number];
  return formatDate(new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, mi), true);
}

const DAY_FORM = { weekday: 'short', month: 'short', day: 'numeric' } as const;
const FORMS = { day: DAY_FORM, year: { ...DAY_FORM, year: 'numeric' }, time: { hour: 'numeric', minute: '2-digit' } } as const;
const made = new Map<string, Intl.DateTimeFormat>();
/** Kept, because making one takes longer than all the rest. It works in UTC: otherwise it would stay in the time zone that it was made in. */
function inWords(d: Date, form: keyof typeof FORMS, locale = ''): string {
  const key = form + locale;
  if (!made.has(key)) made.set(key, new Intl.DateTimeFormat(locale || undefined, { ...FORMS[form], timeZone: 'UTC' }));
  return made.get(key)!.format(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()));
}

/** "Today", "Tomorrow 9:00 AM", "Fri, Dec 25", with the year only when it is not this one. */
export function describeDate(value: string, now = new Date(), locale?: string): string {
  const d = parseDate(value);
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(d) - startOf(now)) / DAY);
  let label: string;
  if (days === 0) label = 'Today';
  else if (days === 1) label = 'Tomorrow';
  else if (days === -1) label = 'Yesterday';
  else label = inWords(d, d.getFullYear() === now.getFullYear() ? 'day' : 'year', locale);
  return hasTime(value) ? `${label} ${describeTime(value, locale)}` : label;
}

/** The same in the middle of a sentence: "today", but "Fri, Dec 25". */
export const dateInside = (value: string, now?: Date, locale?: string) =>
  describeDate(value, now, locale).replace(/^(Today|Tomorrow|Yesterday)\b/, (day) => day.toLowerCase());

export const deadlineInWords = (day: string, now?: Date) => `Deadline ${dateInside(day, now)}`;

/** For a text: "Fri, Dec 25, 2026", also on that day. These are only words. With an @ it would be due then. */
export const dayInWords = (day: string) => describeDate(day, new Date(0), 'en-US');

/** "9:00 AM", or nothing for a day without a time. */
export const describeTime = (value: string, locale?: string) =>
  hasTime(value) ? inWords(parseDate(value), 'time', locale) : '';

/** "Dec 25, 2026, 9:00 AM", for when something happened. */
export const describeMoment = (at: number, withTime = true) =>
  new Date(at).toLocaleString(undefined, { dateStyle: 'medium', ...(withTime ? { timeStyle: 'short' } : {}) });

// ---- repeating dates -----------------------------------------------------------

/**
 * A date can be followed by how it repeats: "@2026-12-25 09:00 every 2 weeks".
 * It is part of the text, like the date itself, so it survives copying,
 * exporting and merging. "every!" counts from the day it was completed.
 *
 * "every 3 months from 2027-01-31" remembers the day it counts from. It is
 * written when the date alone would lose it: in a month that is too short for
 * the 31st, or when one time was moved to another day.
 */
const DAY_NAME = '(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*';
const FROM = ' from \\d{4}-\\d{2}-\\d{2}';
export const REPEAT = `every!? (?:(?:\\d{1,3} )?(?:day|weekday|week|month|year)s?(?:${FROM})?|(?:\\d{1,2}(?:st|nd|rd|th)|last) (?:day|${DAY_NAME})|\\d{1,2}(?:st|nd|rd|th)|${DAY_NAME}(?:, ?${DAY_NAME})*)(?![\\p{L}\\p{N}])`;

type Unit = 'day' | 'weekday' | 'week' | 'month' | 'year';
type Counting = { every: number; unit: Unit; from?: string };
type Rule =
  | Counting
  | { weekdays: number[] }
  /** Day of the month; 0 is the last. */
  | { dayOfMonth: number }
  /** For example the third Friday; 0 is the last. */
  | { nth: number; weekday: number };

const weekdayOf = (word: string) => DAYS.findIndex((d) => d.startsWith(word.slice(0, 3)));
const nthOf = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;

function readRule(repeat: string): { fromDone: boolean; rule: Rule } | null {
  const m = repeat.match(/^every(!?) (.+)$/);
  if (!m) return null;
  const fromDone = m[1] === '!';
  const s = m[2]!;
  let x: RegExpMatchArray | null;
  if ((x = s.match(/^(?:(\d+) )?(day|weekday|week|month|year)s?(?: from ([\d-]+))?$/))) {
    const every = Number(x[1] ?? 1);
    const from = x[3] && formatDate(parseDate(x[3])) === x[3] ? { from: x[3] } : {};
    return every ? { fromDone, rule: { every, unit: x[2] as Unit, ...from } } : null;
  }
  if ((x = s.match(/^(\d+)(?:st|nd|rd|th) day$/))) return +x[1]! ? { fromDone, rule: { every: +x[1]!, unit: 'day' } } : null;
  if ((x = s.match(/^(\d+)(?:st|nd|rd|th)$/))) return +x[1]! >= 1 && +x[1]! <= 31 ? { fromDone, rule: { dayOfMonth: +x[1]! } } : null;
  if (s === 'last day') return { fromDone, rule: { dayOfMonth: 0 } };
  if ((x = s.match(/^(?:(\d)(?:st|nd|rd|th)|last) ([a-z]+)$/)) && Number(x[1] ?? 1) >= 1 && Number(x[1] ?? 1) <= 5) {
    return { fromDone, rule: { nth: Number(x[1] ?? 0), weekday: weekdayOf(x[2]!) } };
  }
  const weekdays = s.split(/, ?/).map(weekdayOf);
  return weekdays.includes(-1) ? null : { fromDone, rule: { weekdays } };
}

/** The same day some months later, or the last day of a month that is too short for it. */
const addMonths = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), monthLength(d.getFullYear(), d.getMonth() + n)));
const monthLength = (y: number, m: number) => new Date(y, m + 1, 0).getDate();

/** Whether a rule that names its days includes this one. Rules that only count, like "every 3 days", fit any day. */
function fits(rule: Rule, d: Date): boolean {
  if ('weekdays' in rule) return rule.weekdays.includes(d.getDay());
  const last = monthLength(d.getFullYear(), d.getMonth());
  if ('dayOfMonth' in rule) return d.getDate() === (rule.dayOfMonth === 0 ? last : Math.min(rule.dayOfMonth, last));
  if ('nth' in rule) {
    if (d.getDay() !== rule.weekday) return false;
    // Not every month has a fifth Friday; then it is the last one.
    const inLastWeek = d.getDate() + 7 > last;
    return rule.nth === 0 || rule.nth === 5 ? inLastWeek : Math.ceil(d.getDate() / 7) === rule.nth;
  }
  return rule.unit !== 'weekday' || (d.getDay() !== 0 && d.getDay() !== 6);
}

/** The nth day of a rule that counts, before or after the one it starts from. */
function nthDay({ every, unit }: Counting, start: Date, n: number): Date {
  if (unit === 'month' || unit === 'year') return addMonths(start, n * every * (unit === 'year' ? 12 : 1));
  return addDays(start, n * every * (unit === 'week' ? 7 : 1));
}

/** The first one after a day. */
function nextDay(rule: Counting, start: Date, after: Date): Date {
  let n = 1;
  while (nthDay(rule, start, n) <= after) n++;
  while (nthDay(rule, start, n - 1) > after) n--;
  return nthDay(rule, start, n);
}

/** Puts the rule behind a date, with the day it counts from if that would be another one without it. */
function repeatAt(repeat: string, day: Date, start: Date): string {
  const rule = readRule(repeat)!.rule as Counting;
  const bare = repeat.replace(new RegExp(FROM), '');
  const sameDay = !/month|year/.test(rule.unit) || day.getDate() === start.getDate();
  const isOne = sameDay && nextDay(rule, start, addDays(day, -1)).getTime() === day.getTime();
  return isOne ? bare : `${bare} from ${formatDate(start)}`;
}

/** What comes behind the @ once something that repeats is done. Occurrences that were missed are skipped. */
export function nextDue(date: string, repeat: string, now = new Date()): string | null {
  const read = readRule(repeat);
  if (!read) return null;
  const { rule, fromDone } = read;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const { day, time } = splitDue(date);
  const due = parseDate(day);
  const after = fromDone || due < today ? today : due;
  let next = after;
  if ('unit' in rule && rule.unit !== 'weekday') {
    const start = fromDone ? today : rule.from ? parseDate(rule.from) : due;
    next = nextDay(rule, start, after);
    if (!fromDone) repeat = repeatAt(repeat, next, start);
  } else {
    let left = 'every' in rule ? rule.every : 1;
    while (left > 0) {
      next = addDays(next, 1);
      if (fits(rule, next)) left--;
    }
  }
  return joinDue(formatDate(next), time, repeat);
}

/** Moves a date to another one. If it repeats, only this time moves: the rent that is paid on the 4th once is due on the 1st again. */
export function moveDue(due: string, to: string): string {
  const { day, repeat } = splitDue(due);
  const read = repeat ? readRule(repeat) : null;
  if (!repeat || !read || read.fromDone || !('unit' in read.rule) || read.rule.unit === 'weekday') return joinDue(to, repeat);
  return joinDue(to, repeatAt(repeat, parseDate(dayOf(to)), parseDate(read.rule.from ?? day)));
}

/**
 * The deadline of what repeats, when that goes to its next time, or `back` to the one before. It stays as far behind its
 * time, also when the work was moved: "rent on the 1st, by the 5th" is that every month. One that is not over by the next
 * time stays, such as "every day" with a deadline on Friday.
 * shortcut: the note does not say what it was before. From the 31st it goes to the 28th in February and stays there. Going
 * back, it is one time too early if the next time was still within the deadline, and without fixed times it is as far behind
 * today as it was behind its day. Undo is exact.
 */
export function moveDeadline(deadline: string, due: string, to: string, back = false): string {
  const { day, repeat } = splitDue(due);
  const next = splitDue(to).day;
  const read = repeat ? readRule(repeat) : null;
  if (!read || (!back && next <= deadline)) return deadline;
  const { rule } = read;
  // Counted from when it was done, or in weekdays, there are no fixed times.
  const isFree = read.fromDone || ('unit' in rule && rule.unit === 'weekday' && rule.every > 1);
  const counts = 'unit' in rule && rule.unit !== 'weekday' ? rule : null;
  const start = parseDate(counts?.from ?? day);
  /** The last time that is not after this day. */
  const lastBy = (d: Date) => {
    if (!counts) {
      while (!fits(rule, d)) d = addDays(d, -1);
      return d;
    }
    let n = 0;
    while (nthDay(counts, start, n) > d) n--;
    while (nthDay(counts, start, n + 1) <= d) n++;
    return nthDay(counts, start, n);
  };
  const old = parseDate(deadline);
  const from = isFree ? parseDate(day) : lastBy(back ? parseDate(day) : old);
  const time = isFree || !back ? parseDate(next) : lastBy(addDays(from, -1));
  const isMonthly = !isFree && ((counts && /month|year/.test(counts.unit)) || ('dayOfMonth' in rule && rule.dayOfMonth > 0));
  const moved = formatDate(isMonthly
    ? addMonths(old, 12 * (time.getFullYear() - from.getFullYear()) + time.getMonth() - from.getMonth())
    : addDays(old, Math.round((time.getTime() - from.getTime()) / DAY)));
  if (back) return moved < day ? moved : deadline;
  // In a short month it could end up before the work.
  return moved < next ? next : moved;
}

const ORDINALS: Record<string, string> = { first: '1st', second: '2nd', third: '3rd', fourth: '4th', fifth: '5th' };

/**
 * Like parseWhen, but also understands repeating dates: "every day 9am",
 * "every other fri", "every 3 months from jan 5", "weekly", "every last day".
 * Returns what goes behind the @ in a text.
 */
export function parseDue(input: string, now = new Date()): string | null {
  let s = input.trim().toLowerCase().replace(/^@/, '').replace(/\s+/g, ' ');
  s = s.replace(/\b(?:each|ev)\b/g, 'every').replace(new RegExp(`\\b(every!?) (${NUMBERS.join('|')})\\b`), toDigits);
  if (!/\b(every|daily|weekly|biweekly|monthly|yearly|annually)\b/.test(s)) return parseWhen(s, now);
  s = s.replace(/\b(first|second|third|fourth|fifth)\b/g, (w) => ORDINALS[w]!)
    .replace(/\b(\d{1,2}(?:st|nd|rd|th)|last day|(?:\d(?:st|nd|rd|th)|last) [a-z]+day)(?: day)? of the month\b/, '$1').replace(/\bbiweekly\b/, 'every 2 weeks');
  s = s.replace(/\b(?:every |on )?(?:the )?(\d{1,2}(?:st|nd|rd|th)|last day|(?:\d(?:st|nd|rd|th)|last) [a-z]+day) of every month\b/, 'every $1')
    .replace(/\bevery(!?) month on (?:the )?(\d{1,2}(?:st|nd|rd|th)|last day)\b/, 'every$1 $2');
  s = s.replace(/\b(daily|weekly|monthly|yearly|annually)\b/, (w) => `every ${{ daily: 'day', weekly: 'week', monthly: 'month' }[w] ?? 'year'}`)
    .replace(/\bevery(!?) quarter\b/, 'every$1 3 months').replace(/\bevery(!?) weekend\b/, 'every$1 sat')
    .replace(/\bevery(!?) (morning|afternoon|evening|night)\b/, 'every$1 day $2').replace(/\bevery(!?) other (day|week|month|year)\b/, 'every$1 2 $2s')
    .replace(/,? and /g, ', ').replace(/\bworkday/, 'weekday');
  // "every other friday" is a Friday, and then every second week.
  const other = s.match(new RegExp(`\\bevery(!?) other (${DAY_NAME})\\b`));
  if (other) s = s.replace(other[0], `${other[2]!.slice(0, 3)} every${other[1]} 2 weeks`);
  // "every jan 15" is that date, and then every year.
  const yearly = s.match(/\bevery(!?) ((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}(?:st|nd|rd|th)?|\d{1,2}(?:st|nd|rd|th)? (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)\b/);
  if (yearly && parseWhen(yearly[2]!, now)) s = s.replace(yearly[0], `${yearly[2]} every${yearly[1]} year`);

  // Written by a person, "every 3 months from 2027-01-05" is when it starts.
  const isStored = /^[\d-]+(?: [\d:]+)? every/.test(s);
  const m = s.match(new RegExp(`(?:^|\\s)(${isStored ? REPEAT : REPEAT.replace(`(?:${FROM})?`, '')})`, 'u'));
  if (!m) return parseWhen(s, now);
  const read = readRule(m[1]!);
  if (!read) return null;
  let { rule } = read;
  const rest = `${s.slice(0, m.index)} ${s.slice(m.index! + m[0].length)}`.replace(/(?:^|\s)(?:starting|from|on)(?=\s|$)/, ' ').trim().replace(/\s+/g, ' ');
  const first = rest ? parseWhen(rest, now) : formatDate(now);
  if (!first) return null;
  const start = splitDue(first);
  let day = parseDate(start.day);
  while (!fits(rule, day)) day = addDays(day, 1);
  // "every month" from the 31st would slide to the 28th for good after one February.
  if ('unit' in rule && rule.unit === 'month' && rule.every === 1) {
    const on = Number((rule.from ?? formatDate(day)).slice(8));
    if (on > 28) rule = { dayOfMonth: on };
  }
  return joinDue(formatDate(day), start.time, `every${read.fromDone ? '!' : ''}`, writeRule(rule));
}

function writeRule(rule: Rule): string {
  if ('unit' in rule) return `${rule.every === 1 ? rule.unit : `${rule.every} ${rule.unit}s`}${rule.from ? ` from ${rule.from}` : ''}`;
  if ('weekdays' in rule) return [...new Set(rule.weekdays)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DAYS[d]!.slice(0, 3)).join(', ');
  if ('dayOfMonth' in rule) return rule.dayOfMonth === 0 ? 'last day' : nthOf(rule.dayOfMonth);
  return `${rule.nth === 0 ? 'last' : nthOf(rule.nth)} ${DAYS[rule.weekday]!.slice(0, 3)}`;
}

const capital = (word: string) => word[0]!.toUpperCase() + word.slice(1);

/** "every! 2 weeks" as people would say it. */
export function describeRepeat(repeat: string): string {
  if (repeat.startsWith('every! ')) return `${repeat.slice(7)} after it is done`.replace(/^(?!\d)/, 'a ');
  const rule = readRule(repeat)?.rule;
  if (!rule || !('unit' in rule) || !rule.from) return repeat;
  const from = parseDate(rule.from);
  const on = { month: `the ${nthOf(from.getDate())}`, week: capital(DAYS[from.getDay()]!), year: `${capital(MONTHS[from.getMonth()]!)} ${from.getDate()}`, day: '', weekday: '' }[rule.unit];
  return repeat.replace(/ from .*/, on && ` on ${on}`);
}
