import { finishedOn, isDeadline, type Tree } from './commands.ts';
import { DAY, dayOf, formatDate, parseDate, parseDue, splitDue } from './dates.ts';
import { DASHES, fromText } from './formats.ts';
import type { Outline } from './outline.ts';
import { addressesIn, addressOf, dueIn, duesIn, isAddress, link, parseInline, type Due } from './text.ts';
import type { Node, Priority } from './types.ts';

// ---- what is due ------------------------------------------------------------------

export interface Task {
  node: Node;
  due: Due | null;
}

export interface AgendaDay {
  /** "2026-12-25" */
  day: string;
  tasks: Task[];
}

export interface Agenda {
  overdue: Task[];
  today: Task[];
  /** The days after today that have something, soonest first. */
  later: AgendaDay[];
  /** Open to-dos without a date. */
  undated: Task[];
}

const byUrgency = (a: Task, b: Task) => (a.node.priority ?? 4) - (b.node.priority ?? 4);
const timeOf = (t: Task) => (t.due && splitDue(t.due.date).time) || '99';
/** Things at a set time first, in order; the rest by priority. */
const throughTheDay = (a: Task, b: Task) => (timeOf(a) < timeOf(b) ? -1 : timeOf(a) > timeOf(b) ? 1 : byUrgency(a, b));

// Nodes are immutable, so what we work out about one stays true for that object.
const dues = new WeakMap<Node, Due[]>();
/** A deadline stands in for the work date only until one is chosen. */
export function agendaDates(node: Node): readonly Due[] {
  let hit = dues.get(node);
  if (!hit) dues.set(node, (hit = duesIn(node).filter((due, i) => !i || !isDeadline(node, due))));
  return hit;
}

/** Only a to-do and what repeats can be overdue, and only by the first date: other dates just pass. */
export function isOverdue(node: Node, today: string): boolean {
  const due = node.done === null ? agendaDates(node)[0] : undefined;
  return !!due && dayOf(due.date) < today && (node.kind === 'todo' || due.repeat !== null);
}

/**
 * Everything open that has a date, and every open to-do. With several dates it
 * is listed for each. To only count what is due, `o.walkMarked()` is enough to look at.
 */
export function agenda(o: Outline, now = new Date(), nodes: Iterable<Node> = o.walk()): Agenda {
  const today = formatDate(now);
  const out: Agenda = { overdue: [], today: [], later: [], undated: [] };
  const days = new Map<string, Task[]>();
  for (const node of nodes) {
    if (node.done !== null || node.mirrorOf) continue;
    const dues = agendaDates(node);
    if (!dues.length && node.kind === 'todo' && node.text) out.undated.push({ node, due: null });
    const listed = new Set<string>();
    for (const [i, due] of dues.entries()) {
      const day = dayOf(due.date);
      if (listed.has(day)) continue;
      const task = { node, due };
      if (day === today) out.today.push(task);
      else if (day > today) days.set(day, [...(days.get(day) ?? []), task]);
      else if (i === 0 && isOverdue(node, today)) out.overdue.push(task);
      else continue;
      listed.add(day);
    }
  }
  out.overdue.sort((a, b) => (a.due!.date < b.due!.date ? -1 : a.due!.date > b.due!.date ? 1 : byUrgency(a, b)));
  out.today.sort(throughTheDay);
  out.undated.sort(byUrgency);
  out.later = [...days].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, tasks]) => ({ day, tasks: tasks.sort(throughTheDay) }));
  return out;
}

/** The same without the to-dos that have no date, and a lot quicker: only what has a mark can be due. */
export const agendaOfDates = (o: Outline, now = new Date()): Agenda =>
  agenda(o, now, [...o.walkMarked()].filter((n) => n.done === null).sort((a, b) => o.compare(a.id, b.id)));

/** What was checked off today, the last one first. */
export function finishedToday(o: Outline, now = new Date()): Node[] {
  const out: Node[] = [];
  for (const n of o.walk()) if (finishedOn(n, now) && !n.mirrorOf && n.text) out.push(n);
  return out.sort((a, b) => finishedOn(b, now)! - finishedOn(a, now)!);
}

/** The first open to-do in a bullet, in the order of the outline. What is in something completed is over. */
export function nextStep(o: Outline, id: string): Node | undefined {
  for (const kid of o.children(id)) {
    const node = o.content(kid);
    if (!node || node.done !== null) continue;
    if (node.kind === 'todo' && node.text && !o.isDeleted(node.id)) return node;
    const inside = nextStep(o, kid);
    if (inside) return inside;
  }
  return undefined;
}

// ---- ideas -------------------------------------------------------------------------

/** Everything marked as an idea, most recently touched first. */
export function ideas(o: Outline): Node[] {
  const out: Node[] = [];
  for (const n of o.walk()) if (n.kind === 'idea' && n.done === null && !n.mirrorOf && n.text) out.push(n);
  return out.sort((a, b) => b.updated - a.updated);
}

/** One idea that has been left alone for a while; the same one all day. */
export function ideaToRevisit(o: Outline, now = new Date()): Node | null {
  const old = ideas(o).filter((n) => now.getTime() - n.updated > 14 * DAY).sort((a, b) => (a.id < b.id ? -1 : 1));
  const day = Math.floor(parseDate(formatDate(now)).getTime() / DAY);
  return old[day % old.length] ?? null;
}

// ---- writing something down quickly ----------------------------------------------------

export interface Found {
  /** What was typed, for example "tomorrow at 5pm" or "p1". */
  phrase: string;
  due?: string;
  priority?: Priority;
}

/** Longest phrase that is tried as a date, in words. */
const LONGEST = 9;
/** Dates in shorthand that is more often something else in a sentence: a name, a quantity, a fraction. */
const DOUBTFUL = /^(tom|tod|tmr|sat|sun|night|morning|afternoon|evening|noon|midnight)$|^\d+ ?[a-z]+$|^\d{1,2}[/:]\d{1,2}$|^(the )?\d+(st|nd|rd|th)$/;

/** "Cut the sugar by 1/2 cup". */
const FRACTION = /^by (1\/[2348]|2\/3|3\/4) (?!at )[a-z]/i;

/**
 * Finds a date and a priority in something typed or spoken: "call Ana friday
 * at 3pm p1". Phrases in `keep` are left alone; the user said they are words.
 */
export function readTask(input: string, now = new Date(), keep: readonly string[] = []): { text: string; priority: Priority | null; found: Found[] } {
  const found: Found[] = [];
  let priority: Priority | null = null;
  let text = input;
  const urgent = text.match(/(?:^|\s)(p([123])|!!([123]))(?=\s|$)/i);
  if (urgent && !keep.includes(urgent[1]!)) {
    priority = Number(urgent[2] ?? urgent[3]) as Priority;
    found.push({ phrase: urgent[1]!, priority });
    text = (text.slice(0, urgent.index) + text.slice(urgent.index! + urgent[0].length)).trim();
  }
  if (dueIn({ text, note: '' })) return { text, priority, found };
  // Only plain words can be a date; not part of a link, a tag or code.
  let start = 0;
  for (const s of parseInline(text)) {
    const hit = s.syntax || s.tag || s.mention || s.href !== undefined || s.styles.includes('code') ? null : findDue(s.text, now, keep);
    if (hit) {
      found.push({ phrase: hit.phrase, due: hit.due });
      const [from, to] = [start + hit.from, start + hit.to];
      const rest = text.slice(to).replace(/^[,:;]?\s+/, '');
      // "Tomorrow, call Bob" starts with what matters: "Call Bob @…".
      text = !text.slice(0, from).trim() && /^\p{L}/u.test(rest) ? `${rest[0]!.toUpperCase()}${rest.slice(1)} @${hit.due}` : `${text.slice(0, from)}@${hit.due}${text.slice(to)}`;
      break;
    }
    start += s.text.length;
  }
  return { text, priority, found };
}

function findDue(text: string, now: Date, keep: readonly string[]) {
  const words = [...text.matchAll(/\S+/g)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
  for (let i = 0; i < words.length; i++) {
    for (let n = Math.min(LONGEST, words.length - i); n > 0; n--) {
      const from = words[i]!.from;
      const phrase = text.slice(from, words[i + n - 1]!.to).replace(/(?<![ap]\.m)[.,;:!?)]+$/i, '');
      const bare = phrase.toLowerCase().replace(/^(?:due |by |on |due by |due on )/, '');
      if (!bare || FRACTION.test(text.slice(from)) || (DOUBTFUL.test(bare) && !/^\d{1,2} ?[ap]m$/.test(bare) && !(phrase !== bare && /^sat|^sun|\/|th|st|nd|rd/.test(bare)))) continue;
      const due = parseDue(bare, now);
      if (due && !keep.some((k) => k.includes(phrase))) return { from, to: from + phrase.length, phrase, due };
    }
  }
  return null;
}

export type Capture = 'todo' | 'note' | 'idea';

const IN_FRONT = new RegExp(`^(\\d+[.)]|[${DASHES}])\\s+`);
/** The addresses, when there is nothing else in it. Chrome shares several tabs as "1. https://…", one to a line. */
function onlyAddresses(input: string): string[] | null {
  const lines = input.split('\n').map((l) => l.trim().replace(IN_FRONT, '')).filter(Boolean);
  return lines.length && lines.every(isAddress) ? [...new Set(lines)] : null;
}

/** Whether what is shared is about web pages and nothing else: their addresses, or a title with an address. That is an idea to look into. */
export function isPages(input: string): boolean {
  const lines = input.trim().split('\n');
  return onlyAddresses(input) !== null || (lines.length <= 2 && isAddress(lines.at(-1)!.split(' ').at(-1)!));
}

/** Leaves out the pages that an open idea has already. `known` are those ideas. */
export function withoutSaved(o: Outline, trees: Tree[]): { fresh: Tree[]; known: string[] } {
  const saved = new Map(ideas(o).flatMap((n) => addressesIn(n.text).map((a): [string, string] => [a, n.id])));
  const known: string[] = [];
  const fresh = trees.filter(({ text = '', children }) => {
    // With words around it, it says something about the page.
    const id = children.length ? undefined : saved.get(addressOf(text) ?? '');
    if (id) known.push(id);
    return !id;
  });
  return { fresh, known };
}

/**
 * What is written in the quick box, as bullets. Every line of a to-do is its
 * own, and so is every address when there is nothing else; a note or idea has
 * its first line as the title and the rest inside it. A title with an address
 * below it, which is how other apps share a page, becomes a link.
 */
export function captured(input: string, as: Capture, { now, keep }: { now?: Date; keep?: readonly string[] } = {}): Tree[] {
  const addresses = onlyAddresses(input);
  const lines = addresses ? addresses.map((text): Tree => ({ text, children: [] })) : fromText(input);
  const [title, below] = lines;
  if (!addresses && title?.text && isAddress(below?.text ?? '') && !addressesIn(title.text).length) {
    title.text = link(title.text, below!.text!);
    title.children.push(...lines.splice(1, 1)[0]!.children);
  }
  const each = as === 'todo' || addresses !== null;
  const trees = each ? lines : lines.slice(0, 1);
  if (!each) trees[0]?.children.push(...lines.slice(1));
  for (const t of trees) {
    if (!t.kind || t.kind === 'bullet') t.kind = as === 'note' ? 'bullet' : as;
    if (as !== 'todo' || !t.text) continue;
    const { text, priority } = readTask(t.text, now, keep);
    t.text = text;
    if (priority) t.priority = priority;
  }
  return trees;
}
