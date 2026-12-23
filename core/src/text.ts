/**
 * Inline markup. Bullets are stored as plain text with light markdown, so the
 * data stays readable without this app and merging works on ordinary words:
 *
 *   **bold** *italic* ~~strike~~ ==highlight== `code` [label](url)
 *   #tag @person @2026-12-25 @2026-12-25 09:00
 */
export type Style = 'b' | 'i' | 's' | 'hl' | 'code';

export interface Segment {
  text: string;
  styles: Style[];
  /** Markup characters, only shown while the bullet is being edited. */
  syntax?: true;
  tag?: string;
  mention?: string;
  date?: string;
  href?: string;
}

const DATE = String.raw`@\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?(?![\d-])`;
const PATTERN = new RegExp(
  [
    '(?<code>`[^`]+`)',
    String.raw`(?<link>\[[^\[\]]+\]\([^\s()]*(?:\([^\s()]*\)[^\s()]*)*\))`,
    String.raw`(?<url>https?://[^\s<>"]*[^\s<>".,;:!?'()\[\]*~=])`,
    String.raw`(?<b>\*\*(?=\S)(?:.*?\S)??\*\*(?!\*))`,
    String.raw`(?<i>\*(?=[^\s*])(?:[^*]*[^\s*])?\*)`,
    String.raw`(?<s>~~(?=\S)(?:.*?\S)??~~)`,
    String.raw`(?<hl>==(?=[^\s=])(?:.*?[^\s=])??==)`,
    `(?<![\\p{L}\\p{N}_@/&])(?<date>${DATE})`,
    String.raw`(?<![\p{L}\p{N}_#/&])(?<tag>#[\p{L}\p{N}_][\p{L}\p{N}_:-]*)`,
    String.raw`(?<![\p{L}\p{N}_@/&.])(?<mention>@[\p{L}_][\p{L}\p{N}_:-]*)`,
  ].join('|'),
  'gu',
);

/** Splits text into styled pieces whose `text` joined together is exactly the input. */
export function parseInline(text: string, styles: Style[] = [], href?: string): Segment[] {
  const out: Segment[] = [];
  const plain = (t: string) => {
    if (t) out.push(href === undefined ? { text: t, styles } : { text: t, styles, href });
  };
  const syntax = (t: string) => out.push({ text: t, styles, syntax: true });
  let last = 0;
  for (const m of text.matchAll(PATTERN)) {
    const g = m.groups!;
    const all = m[0];
    plain(text.slice(last, m.index));
    last = m.index + all.length;
    const wrapped = (mark: string, style: Style) => {
      syntax(mark);
      out.push(...parseInline(all.slice(mark.length, -mark.length), [...styles, style], href));
      syntax(mark);
    };
    if (g.code) {
      syntax('`');
      out.push({ text: all.slice(1, -1), styles: [...styles, 'code'], ...(href === undefined ? {} : { href }) });
      syntax('`');
    } else if (g.link) {
      const split = all.indexOf('](');
      syntax('[');
      out.push(...parseInline(all.slice(1, split), styles, all.slice(split + 2, -1)));
      syntax(all.slice(split));
    } else if (g.b) wrapped('**', 'b');
    else if (g.i) wrapped('*', 'i');
    else if (g.s) wrapped('~~', 's');
    else if (g.hl) wrapped('==', 'hl');
    else if (href !== undefined) plain(all);
    else if (g.url) out.push({ text: all, styles, href: all });
    else if (g.date) out.push({ text: all, styles, date: all.slice(1) });
    else if (g.tag) out.push({ text: all, styles, tag: all });
    else out.push({ text: all, styles, mention: all });
  }
  plain(text.slice(last));
  return out;
}

/** The text as it reads, without markup characters. */
export function plainText(text: string): string {
  return parseInline(text).map((s) => (s.syntax ? '' : s.text)).join('');
}

export function tagsIn(text: string): string[] {
  if (!text.includes('#') && !text.includes('@')) return [];
  return parseInline(text).flatMap((s) => s.tag ?? s.mention ?? []);
}

export function datesIn(text: string): string[] {
  if (!text.includes('@')) return [];
  return parseInline(text).flatMap((s) => (s.date && isRealDate(s.date) ? s.date : []));
}

/** Link target for another bullet. */
export const nodeLink = (id: string) => `#/${id}`;

function isRealDate(value: string): boolean {
  const d = parseDate(value);
  return !Number.isNaN(d.getTime()) && formatDate(d, value.length > 10) === value;
}

// ---- dates ------------------------------------------------------------------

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

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june', 'july',
  'august', 'september', 'october', 'november', 'december',
];
const lookup = (names: string[], word: string) =>
  word.length >= 3 ? names.findIndex((n) => n === word || (word.length <= 4 && n.startsWith(word))) : -1;

/**
 * Understands "today", "tomorrow 5pm", "fri", "next tue 9:30", "in 3 days",
 * "2w", "dec 25", "25 dec 2027", "12/25" and "2026-12-25 14:00".
 */
export function parseWhen(input: string, now = new Date()): string | null {
  let s = input.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  let time: [number, number] | null = null;
  const takeTime = (re: RegExp, read: (m: RegExpMatchArray) => [number, number] | null) => {
    if (time) return;
    const m = s.match(re);
    const t = m && read(m);
    if (!m || !t || t[0] > 23 || t[1] > 59) return;
    time = t;
    s = (s.slice(0, m.index) + ' ' + s.slice(m.index! + m[0].length)).trim().replace(/\s+/g, ' ');
  };
  takeTime(/(?:^| )(?:at )?(\d{1,2})(?::(\d{2}))? ?(am|pm|a|p)\b/, (m) => {
    const h = Number(m[1]);
    return h < 1 || h > 12 ? null : [(h % 12) + (m[3]!.startsWith('p') ? 12 : 0), Number(m[2] ?? 0)];
  });
  takeTime(/(?:^| )(?:at )?(\d{1,2}):(\d{2})\b/, (m) => [Number(m[1]), Number(m[2])]);
  takeTime(/(?:^| )(?:at )?(noon|midnight)\b/, (m) => (m[1] === 'noon' ? [12, 0] : [0, 0]));

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const plus = (days: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
  const exact = (y: number, mo: number, d: number) => {
    const date = new Date(y, mo, d);
    return date.getMonth() === mo && date.getDate() === d ? date : null;
  };
  /** A date without a year means the next time it comes around. */
  const coming = (mo: number, d: number, y?: number) => {
    if (y !== undefined) return exact(y < 100 ? 2000 + y : y, mo, d);
    const date = exact(today.getFullYear(), mo, d);
    return date && date < today ? exact(today.getFullYear() + 1, mo, d) : date;
  };

  let day: Date | null = null;
  let m: RegExpMatchArray | null;
  if (!s) {
    if (!time) return null;
    // A bare time that has already passed means tomorrow.
    day = time[0] * 60 + time[1] <= now.getHours() * 60 + now.getMinutes() ? plus(1) : today;
  } else if (/^(today|tod)$/.test(s)) day = today;
  else if (/^(tomorrow|tom|tmr|tmrw)$/.test(s)) day = plus(1);
  else if (s === 'yesterday') day = plus(-1);
  else if (s === 'next week') day = plus(7 - ((today.getDay() + 6) % 7));
  else if (s === 'next month') day = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  else if ((m = s.match(/^(?:in )?(\d{1,3}) ?(d|days?|w|weeks?|mo|months?)$/))) {
    const n = Number(m[1]);
    if (m[2]!.startsWith('d')) day = plus(n);
    else if (m[2]!.startsWith('w')) day = plus(n * 7);
    else day = new Date(today.getFullYear(), today.getMonth() + n, today.getDate());
  } else if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) day = exact(+m[1]!, +m[2]! - 1, +m[3]!);
  else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/)))
    day = coming(+m[1]! - 1, +m[2]!, m[3] ? +m[3] : undefined);
  else if ((m = s.match(/^([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/)) && lookup(MONTHS, m[1]!) >= 0)
    day = coming(lookup(MONTHS, m[1]!), +m[2]!, m[3] ? +m[3] : undefined);
  else if ((m = s.match(/^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)\.?(?:,? (\d{4}))?$/)) && lookup(MONTHS, m[2]!) >= 0)
    day = coming(lookup(MONTHS, m[2]!), +m[1]!, m[3] ? +m[3] : undefined);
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

/** "Today", "Tomorrow 9:00 AM", "Fri, Dec 25", with the year only when it is not this one. */
export function describeDate(value: string, now = new Date(), locale?: string): string {
  const d = parseDate(value);
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(d) - startOf(now)) / 86_400_000);
  let label: string;
  if (days === 0) label = 'Today';
  else if (days === 1) label = 'Tomorrow';
  else if (days === -1) label = 'Yesterday';
  else {
    label = d.toLocaleDateString(locale, {
      weekday: 'short', month: 'short', day: 'numeric',
      ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
    });
  }
  return value.length > 10 ? `${label} ${d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}` : label;
}

// ---- reminders ----------------------------------------------------------------

export interface Reminder {
  id: string;
  /** Local wall-clock time, "2026-12-25 09:00". */
  at: string;
  title: string;
}

/** A date with a time of day is a reminder. */
export function remindersIn(node: { id: string; text: string; note: string }): Reminder[] {
  const times = new Set([...datesIn(node.text), ...datesIn(node.note)].filter((d) => d.length > 10));
  if (!times.size) return [];
  const title = parseInline(node.text)
    .map((s) => (s.syntax || s.date ? '' : s.text)).join('').replace(/\s+/g, ' ').trim();
  return [...times].map((at) => ({ id: node.id, at, title: title || 'Reminder' }));
}
