import { DAY, describeDate, describeRepeat, formatDate, hasTime, joinDue, parseDate, REPEAT, splitDue } from './dates.ts';
import { ROOT } from './types.ts';

/** Compare words regardless of accents, capitals and curly quotes. */
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').toLowerCase();

/**
 * Inline markup. Bullets are stored as plain text with light markdown, so the
 * data stays readable without this app and merging works on ordinary words:
 *
 *   **bold** *italic* ~~strike~~ ==highlight== `code` [label](url)
 *   #tag #sleep:7.5 @person @2026-12-25 @2026-12-25 09:00 @2026-12-25 every week
 */
export type Style = 'b' | 'i' | 's' | 'hl' | 'code';

export interface Segment {
  text: string;
  styles: Style[];
  /** Markup characters, only shown while the bullet is being edited. */
  syntax?: true;
  tag?: string;
  mention?: string;
  /** "2026-12-25" or "2026-12-25 09:00". */
  date?: string;
  /** How the date repeats: "every week". */
  repeat?: string;
  href?: string;
}

const DATE = String.raw`@\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?(?![\d-])(?: ${REPEAT})?`;
const PATTERN = new RegExp(
  [
    '(?<code>`[^`]+`)',
    String.raw`(?<link>\[[^\[\]]+\]\([^\s()]*(?:\([^\s()]*\)[^\s()]*)*\))`,
    String.raw`(?<url>[hH][tT][tT][pP][sS]?://[^\s<>"]*[^\s<>".,;:!?'()\[\]*~=])`,
    String.raw`(?<open>\*\*(?=\S)|~~(?=\S)|==(?=[^\s=]))`,
    String.raw`(?<i>\*(?=[^\s*])(?:[^*]*[^\s*])?\*)`,
    `(?<![\\p{L}\\p{N}_@/&])(?<date>${DATE})`,
    String.raw`(?<![\p{L}\p{M}\p{N}_#/&])(?<tag>#[\p{L}\p{N}_][\p{L}\p{M}\p{N}_:-]*(?:(?<=:\d+)\.\d+)?)`,
    String.raw`(?<![\p{L}\p{N}_@/&.])(?<mention>@[\p{L}_][\p{L}\p{N}_:-]*)`,
  ].join('|'),
  'gu',
);

/**
 * The marks that can span other marks: what ends them, or the end of the line.
 * Looking for that separately keeps the work in proportion to the text. As one
 * expression, a long line full of unfinished marks would take minutes.
 */
const MARKS: Record<string, { style: Style; end: RegExp }> = {
  '**': { style: 'b', end: /(?<=\S)\*\*(?!\*)|[\n\r\u2028\u2029]/gu },
  '~~': { style: 's', end: /(?<=\S)~~|[\n\r\u2028\u2029]/gu },
  '==': { style: 'hl', end: /(?<=[^\s=])==|[\n\r\u2028\u2029]/gu },
};

/** Splits text into styled pieces whose `text` joined together is exactly the input. */
export function parseInline(text: string, styles: Style[] = [], href?: string): Segment[] {
  const out: Segment[] = [];
  const plain = (t: string) => {
    if (t) out.push(href === undefined ? { text: t, styles } : { text: t, styles, href });
  };
  const syntax = (t: string) => out.push({ text: t, styles, syntax: true });
  // Nobody writes this; it takes something like a line of thousands of asterisks.
  if (styles.length >= 12) {
    plain(text);
    return out;
  }
  let last = 0;
  let from = 0;
  /** Up to where each mark is known to have no end. */
  const unfinished: Record<string, number> = {};
  for (;;) {
    // Pieces inside this one use the same expression, so its place has to be set again.
    PATTERN.lastIndex = from;
    const m = PATTERN.exec(text);
    if (!m) break;
    const g = m.groups!;
    let all = m[0];
    if (g.open) {
      from = m.index + 1;
      if (from <= (unfinished[g.open] ?? 0)) continue;
      const { end } = MARKS[g.open]!;
      end.lastIndex = m.index + 2;
      const close = end.exec(text);
      if (close?.[0] !== g.open) {
        unfinished[g.open] = close?.index ?? text.length;
        continue;
      }
      all = text.slice(m.index, close.index + 2);
    }
    from = m.index + all.length;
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
    } else if (g.open) wrapped(g.open, MARKS[g.open]!.style);
    else if (g.i) wrapped('*', 'i');
    else if (href !== undefined) plain(all);
    else if (g.url) out.push({ text: all, styles, href: all });
    else if (g.date) {
      const { date, repeat } = splitDue(all.slice(1));
      out.push({ text: all, styles, date, ...(repeat ? { repeat } : {}) });
    }
    else if (g.tag) out.push({ text: all, styles, tag: all });
    else out.push({ text: all, styles, mention: all });
  }
  plain(text.slice(last));
  return out;
}

/** The text as it reads, without markup characters. */
export function plainText(text: string): string {
  if (!/[`[*~=]/.test(text)) return text;
  return parseInline(text).map((s) => (s.syntax ? '' : s.text)).join('');
}

/** The web addresses in a text, each once. */
export const addressesIn = (text: string): string[] =>
  (isAddress(text) ? [text] : /:\/\//.test(text) ? [...new Set(parseInline(text).flatMap((s) => (s.href && isAddress(s.href) ? [s.href] : [])))] : []);

/** The web address, when a text is nothing but that, or nothing but a link to it. */
export function addressOf(text: string): string | undefined {
  const all = addressesIn(text);
  return all[0] === text || (all.length === 1 && parseInline(text).every((s) => s.syntax || s.href)) ? all[0] : undefined;
}

/** Whether it is a web address and nothing else. */
export const isAddress = (text: string) => /^https?:\/\/\S+$/i.test(text) && URL.canParse(text);

export function tagsIn(text: string): string[] {
  if (!text.includes('#') && !text.includes('@')) return [];
  return parseInline(text).flatMap((s) => s.tag ?? s.mention ?? []);
}

export interface DateInText {
  /** "2026-12-25" or "2026-12-25 09:00". */
  date: string;
  repeat: string | null;
  /** Where it stands. */
  start: number;
  end: number;
}
export interface Due extends DateInText {
  field: 'text' | 'note';
}

/** Everything written like a date, also when there is no such day. */
export function datesWritten(text: string): DateInText[] {
  if (!text.includes('@')) return [];
  const out: DateInText[] = [];
  let start = 0;
  for (const s of parseInline(text)) {
    const end = start + s.text.length;
    if (s.date) out.push({ date: s.date, repeat: s.repeat ?? null, start, end });
    start = end;
  }
  return out;
}

/** Old words in History may include a reminder. A literal date shows the time without scheduling anything. */
export function quoteDates(text: string): string {
  const dates = datesWritten(text);
  if (!dates.length) return text;
  let out = '';
  let from = 0;
  for (const { start, end } of dates) {
    out += text.slice(from, start) + '`' + text.slice(start, end) + '`';
    from = end;
  }
  out += text.slice(from);
  // An unmatched backtick in the old words can pair with a new one. Escape the @ instead in that case.
  return datesWritten(out).length ? text.replace(/@(?=\d{4}-\d\d-\d\d)/g, '@@') : out;
}

/** Every link in a text and where it is written, with the marks around it. */
export function linksWritten(text: string): { href: string; start: number; end: number }[] {
  const out: { href: string; start: number; end: number }[] = [];
  let start = 0;
  let open: number | null = null;
  for (const s of parseInline(text)) {
    const end = start + s.text.length;
    if (s.syntax && s.text === '[') open = start;
    else if (s.syntax && open !== null && s.text.startsWith('](')) {
      out.push({ href: s.text.slice(2, -1), start: open, end });
      open = null;
    } else if (s.href !== undefined && open === null) out.push({ href: s.href, start, end });
    start = end;
  }
  return out;
}

export const datesIn = (text: string): string[] => datesWritten(text).map((d) => d.date).filter(isRealDate);

/** All dates in the text, and then those in the note. The first one is when it is due. */
export function duesIn(node: { text: string; note: string }): Due[] {
  return (['text', 'note'] as const).flatMap((field) => datesWritten(node[field]).filter((d) => isRealDate(d.date)).map((d) => ({ ...d, field })));
}
export const dueIn = (node: { text: string; note: string }): Due | null => duesIn(node)[0] ?? null;

/** The text with its date replaced, added, or (null) removed. `due` is what goes behind the @. */
export function withDue(node: { text: string; note: string }, due: string | null): { field: 'text' | 'note'; v: string } {
  const now = dueIn(node);
  const text = node[now?.field ?? 'text'];
  if (now && due !== null) return { field: now.field, v: `${text.slice(0, now.start)}@${due}${text.slice(now.end)}` };
  if (now) return { field: now.field, v: around(text, now).words };
  return { field: 'text', v: due === null ? text : `${text.trimEnd()} @${due}`.trimStart() };
}

/** The words of a text that was shown without its date, typed anew: the date stays where it was between them. `hidden` is that date, if it is known. */
export function withWords(text: string, shown: string, typed: string, hidden?: DateInText): string {
  if (shown.trim() === text.trim()) return typed;
  const all = datesWritten(text).filter((d) => isRealDate(d.date)).map((d) => around(text, d));
  // With several dates, it is the one that is missing in what was shown.
  const it = hidden ? around(text, hidden) : all.find((a) => a.words === shown.trim()) ?? all.find((a) => !typed.includes(a.date.trim()));
  if (!it) return typed;
  const { before, after, date } = it;
  const words = typed.trimEnd();
  const isBetween = (i: number) => i === 0 || i === words.length || /\s/.test(words.slice(i - 1, i + 1));
  const end = words.length - after.length;
  const at = !after ? words.length : words.endsWith(after) && isBetween(end) ? end : words.startsWith(before) && isBetween(before.length) ? before.length : words.length;
  const left = words.slice(0, at).trimEnd();
  // Next to a word it would be no date.
  const gap = left && (!before || (date.startsWith('@') && /\w$/.test(left))) ? ' ' : '';
  return `${left}${gap}${date}${words.slice(at).trimStart()}`.trim();
}

/** What is left of a text without one of its dates, and that date with the space around it. */
function around(text: string, { start, end }: DateInText) {
  const before = text.slice(0, start).trimEnd();
  const after = text.slice(end).trimStart();
  const date = text.slice(before.length, text.length - after.length);
  return { before, after, date, words: `${before}${date.includes('\n') ? '\n' : ' '}${after}`.trim() };
}

/** What can stand behind an @, for people: "Tomorrow 9:00 AM, every week". */
export function describeDue(due: string, now = new Date(), locale?: string): string {
  const { date, repeat } = splitDue(due);
  return describeDate(date, now, locale) + (repeat ? `, ${describeRepeat(repeat)}` : '');
}

/** As displayed, including link labels and dates, without formatting marks. */
export const inWords = (text: string) =>
  parseInline(text).map((s) => (s.syntax ? '' : s.date ? describeDue(joinDue(s.date, s.repeat ?? null)) : s.text)).join('');

/** The text of a bullet has no line breaks, unless it is code. */
export const oneLine = (text: string) => text.replace(/\s+/g, (space) => (space.includes('\n') ? ' ' : space));

/** The text without its dates and markup characters, for places that show the date separately. */
export const titleOf = (text: string) =>
  parseInline(text).map((s) => (s.syntax || s.date ? '' : s.text)).join('').replace(/\s+/g, ' ').trim();

function isRealDate(value: string): boolean {
  // Apart from the time: when the clocks change in spring, a day has an hour less, but 2:30 still is a time.
  const [day, time = '00:00'] = value.split(' ') as [string, string?];
  const [h, mi] = time.split(':').map(Number) as [number, number];
  const d = parseDate(day);
  return !Number.isNaN(d.getTime()) && formatDate(d) === day && h < 24 && mi < 60;
}

// ---- links to bullets and searches -----------------------------------------------

/** What an id is made of. The lists that Swanflowy makes itself have a hyphen in theirs: "idea-list". */
const ID = String.raw`[\w-]{1,64}`;
const WHOLE_ID = new RegExp(`^${ID}$`);
const LINK = new RegExp(`^#/(${ID})$`);
const LINKS = new RegExp(String.raw`\]\(#/(${ID})(?=[?)])`, 'g');
const SEARCH = new RegExp(String.raw`^#/(?:${ID})?\?q=[^&]+$`);

export const isId = (v: unknown): v is string => typeof v === 'string' && WHOLE_ID.test(v);

/** Where a link to a bullet leads, which is also the address of its page. */
export const nodeLink = (id: string) => `#/${id === ROOT ? '' : id}`;

/** The bullet that a link leads to; null when it leads somewhere else. */
export const linkedId = (href: string): string | null => href.match(LINK)?.[1] ?? null;

/** Where a link to a search leads: everywhere, or only in one bullet. Without a query it is a link to that bullet. */
export const searchLink = (query: string, inside = ROOT) => nodeLink(inside) + (query && `?${new URLSearchParams({ q: query })}`);

export const isSearch = (href: string) => SEARCH.test(href);

/** The search that a bullet stands for: its text is a link to one, and nothing else. */
export function searchOf(text: string): string | undefined {
  if (!text.includes('?q=')) return undefined;
  const [href, ...others] = new Set(parseInline(text.trim()).filter((s) => !s.syntax).map((s) => s.href));
  return href && isSearch(href) && !others.length ? href : undefined;
}

/** Points links in a text at the new ids of bullets that got one. */
export const relink = (text: string, renamed: ReadonlyMap<string, string>) =>
  text.replace(LINKS, (all, id: string) => (renamed.has(id) ? `](${nodeLink(renamed.get(id)!)}` : all));

/** A link as it is written in a bullet. */
export function link(label: string, href: string): string {
  const spaceless = href.replace(/\s/g, '%20');
  // The end of the address has to be found again.
  const address = /^[^()]*(\([^()]*\)[^()]*)*$/.test(spaceless) ? spaceless : spaceless.replace(/\(/g, '%28').replace(/\)/g, '%29');
  const name = label.replace(/[[\]]/g, '').trim();
  return `[${plainText(name).trim() ? name : 'link'}](${address})`;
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
  const times = new Set([...datesIn(node.text), ...datesIn(node.note)].filter(hasTime));
  if (!times.size) return [];
  return [...times].map((at) => ({ id: node.id, at, title: titleOf(node.text) || 'Reminder' }));
}

/** When a reminder rings. One that comes some minutes earlier says in `of` when it is for. */
export type Ring = Reminder & { of?: string };

/**
 * What rings when, the first one first, for who is also reminded some minutes `ahead`. When another date of the same bullet
 * is at the minute of an early one, that one counts. This goes by the clock on the wall, like the dates: an open window and
 * the server have to come to the same, or both of them ring.
 */
export function ringsOf(reminders: Reminder[], ahead: number): Ring[] {
  const before = (at: string) => new Date(Date.parse(`${at.replace(' ', 'T')}Z`) - ahead * 60_000).toISOString().slice(0, 16).replace('T', ' ');
  const early = ahead ? reminders.map((r) => ({ ...r, at: before(r.at), of: r.at })) : [];
  const all = new Map([...early, ...reminders].map((r: Ring) => [`${r.at} ${r.id}`, r]));
  return [...all].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, r]) => r);
}

/**
 * The reminders that a device has to know, the first one first. Android can show a reminder up to a week late
 * (Agenda.due) and needs its original time to tell a snooze from a completed task. A sleeping browser looks back a day.
 * However many have passed, they don't take the place of what is to come.
 */
export function remindersAround(all: Reminder[], now = new Date(), history = 7 * DAY): Reminder[] {
  const [from, to] = [now.getTime() - history, now.getTime()].map((t) => formatDate(new Date(t), true)) as [string, string];
  const sorted = all.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
  return [...sorted.filter((r) => r.at > from && r.at <= to).slice(-50), ...sorted.filter((r) => r.at > to).slice(0, 150)];
}
