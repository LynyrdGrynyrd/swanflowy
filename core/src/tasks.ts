import { deadlineIn, finishedOn, isDeadline, withDeadline, workDate, type Tree } from './commands.ts';
import { addDays, DAY, dayOf, formatDate, parseDate, parseDue, splitDue } from './dates.ts';
import { DASHES, fromText } from './formats.ts';
import { isBlank, planOf } from './id.ts';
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
    if (!dues.length && node.kind === 'todo' && !isBlank(node)) out.undated.push({ node, due: null });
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

/** On the owner's Today and To-dos pages, writing a to-do in today's journal
 * is enough. It never gets a date in the outline or becomes overdue tomorrow. */
export function withJournal(o: Outline, listed: Agenda, now = new Date()): Agenda {
  const day = formatDate(now);
  if (o.isDeleted(day)) return listed;
  // The sidebar counts only marked bullets. Undated to-dos need no mark.
  const plan = planOf(day);
  const added = new Set<Node>();
  for (const n of o.walk(day)) {
    if (n.kind === 'todo' && n.done === null && !n.mirrorOf && !isBlank(n) && !agendaDates(n).length && !o.isInside(n.id, plan)) added.add(n);
  }
  if (!added.size) return listed;
  const today = [...listed.today, ...[...added].map((node) => ({ node, due: null }))].sort(throughTheDay);
  return { ...listed, today, undated: listed.undated.filter(({ node }) => !added.has(node)) };
}

/** Shown on Today from so many days before. */
const DAYS_BEFORE = 3;

/** Open to-dos that have to be finished soon, and are not in the agenda of today: for another day, or without one. */
export function nearDeadlines(o: Outline, { overdue, today }: Agenda, now = new Date()): (Task & { deadline: string })[] {
  const listed = new Set([...overdue, ...today].map((t) => t.node));
  const until = formatDate(addDays(now, DAYS_BEFORE));
  const near = [...o.walkMarked()].flatMap((node) => {
    const deadline = node.kind === 'todo' && node.done === null && !node.mirrorOf && !listed.has(node) ? deadlineIn(node)?.date : undefined;
    return deadline && deadline <= until ? [{ node, due: workDate(node), deadline }] : [];
  });
  return near.sort((a, b) => (a.deadline < b.deadline ? -1 : a.deadline > b.deadline ? 1 : byUrgency(a, b) || o.compare(a.node.id, b.node.id)));
}

/** What was checked off today, the last one first. */
export function finishedToday(o: Outline, now = new Date()): Node[] {
  const out: Node[] = [];
  const end = addDays(now, 1).getTime();
  for (const n of o.walk()) {
    const at = finishedOn(n, now);
    if (at && at < end && !n.mirrorOf && n.text) out.push(n);
  }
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
  deadline?: string;
}

/** Longest phrase that is tried as a date, in words. */
const LONGEST = 9;
/** Dates in shorthand that is more often something else in a sentence: a name, a quantity, a fraction. */
const DOUBTFUL = /^(tom|tod|tmr|sat|sun|night|morning|afternoon|evening|noon|midnight)$|^\d+ ?[a-z]+$|^\d{1,2}[/:]\d{1,2}$|^(the )?\d+(st|nd|rd|th)$/;

/** "Cut the sugar by 1/2 cup". */
const FRACTION = /^by (1\/[2348]|2\/3|3\/4) (?!at )[a-z]/i;

/** Only plain words can be a date; not part of a link, a tag or code. */
function* plainWords(text: string) {
  let start = 0;
  for (const s of parseInline(text)) {
    if (!s.syntax && !s.tag && !s.mention && s.href === undefined && !s.styles.includes('code')) yield { words: s.text, start };
    start += s.text.length;
  }
}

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
  for (const { words, start } of plainWords(text)) {
    const hit = findDue(words, now, keep);
    if (!hit) continue;
    found.push({ phrase: hit.phrase, due: hit.due });
    const [from, to] = [start + hit.from, start + hit.to];
    const rest = text.slice(to).replace(/^[,:;]?\s+/, '');
    // "Tomorrow, call Bob" starts with what matters: "Call Bob @…".
    text = !text.slice(0, from).trim() && /^\p{L}/u.test(rest) ? `${capital(rest)} @${hit.due}` : `${text.slice(0, from)}@${hit.due}${text.slice(to)}`;
    break;
  }
  return { text, priority, found };
}

const capital = (text: string) => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;
const TRAILING = /(?<![ap]\.m)[.,;:!?)]+$/i;

/** The same for a to-do of the owner, which can also say by when it has to be finished: "pay the taxes friday deadline apr 15". */
export function readTodo(input: string, now = new Date(), keep: readonly string[] = []): ReturnType<typeof readTask> & { deadline: string | null } {
  const hit = findDeadline(input, now, keep);
  const { text, priority, found } = readTask(hit?.text ?? input, now, keep);
  return { text, priority, deadline: hit?.day ?? null, found: hit ? [...found, { phrase: hit.phrase, deadline: hit.day }] : found };
}

function findDeadline(input: string, now: Date, keep: readonly string[]) {
  for (const { words, start } of plainWords(input)) {
    // Not "ask about the deadline friday", which is about one.
    for (const m of words.matchAll(/(?<![\p{L}\p{N}_-]|\b(?:the|a|an|this|that|my|our|your|their|new|next|no) +)deadline(?::? +|: *)(?:(?:is|by|on) +)*/giu)) {
      const after = words.slice(m.index + m[0].length);
      const ends = [...after.matchAll(/\S+/g)].slice(0, LONGEST).map((w) => w.index + w[0].length).reverse();
      const day = ends.map((end) => after.slice(0, end).replace(TRAILING, '')).map((said) => ({ said, due: parseDue(said.toLowerCase(), now) })).find((it) => it.due);
      const phrase = m[0] + (day?.said ?? '');
      // It is a day: with a time or a repeat it is a reminder.
      if (!day?.due || day.due.length > 10 || keep.some((k) => isIn(k, words, m.index, m.index + phrase.length))) continue;
      const text = without(input, start + m.index, start + m.index + phrase.length);
      if (text) return { text, phrase, day: day.due };
    }
  }
  return null;
}

/** The text without a phrase, and without the brackets, the comma or the dash that belonged to it. "-5°C", ".env" and "A-" keep theirs. */
function without(text: string, from: number, to: number): string {
  let [before, after] = [text.slice(0, from).trimEnd(), text.slice(to).trimStart()];
  if (before.endsWith('(') && after.startsWith(')')) [before, after] = [before.slice(0, -1).trimEnd(), after.slice(1).trimStart()];
  if (!before || /[.!?,;:(]$| [–—-]$/.test(before)) after = after.replace(/^(?:[\s,;:]|[.–—-](?=\s|$))+/, '');
  if (!after || after.startsWith(')')) before = before.replace(/(?:[\s,;:]|(?<=\s)[–—-])+$/, '');
  if (!before) return capital(after);
  return `${before}${!after || before.endsWith('(') || /^[.,;:!?)]/.test(after) ? '' : ' '}${after}`;
}

/** Whether it is a part of these words where they stand: with "deadline next friday" left as text, another "friday" is still a date. */
function isIn(words: string, text: string, from: number, to: number): boolean {
  const [all, some] = [text.toLowerCase(), words.toLowerCase()];
  for (let at = all.indexOf(some); at >= 0; at = all.indexOf(some, at + 1)) if (at <= from && to <= at + some.length) return true;
  return false;
}

function findDue(text: string, now: Date, keep: readonly string[]) {
  const words = [...text.matchAll(/\S+/g)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
  for (let i = 0; i < words.length; i++) {
    for (let n = Math.min(LONGEST, words.length - i); n > 0; n--) {
      const from = words[i]!.from;
      const phrase = text.slice(from, words[i + n - 1]!.to).replace(TRAILING, '');
      const bare = phrase.toLowerCase().replace(/^(?:due |by |on |due by |due on )/, '');
      if (!bare || FRACTION.test(text.slice(from)) || (DOUBTFUL.test(bare) && !/^\d{1,2} ?[ap]m$/.test(bare) && !(phrase !== bare && /^sat|^sun|\/|th|st|nd|rd/.test(bare)))) continue;
      const due = parseDue(bare, now);
      if (due && !keep.some((k) => isIn(k, text, from, from + phrase.length))) return { from, to: from + phrase.length, phrase, due };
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
    // A date inside a link label stops being a date. Leave it and the words after it outside the link.
    const date = dueIn({ text: title.text, note: '' });
    const label = date ? title.text.slice(0, date.start).trimEnd() : title.text;
    if (label) {
      title.text = link(label, below!.text!) + title.text.slice(label.length);
      title.children.push(...lines.splice(1, 1)[0]!.children);
    }
  }
  const each = as === 'todo' || addresses !== null;
  const trees = each ? lines : lines.slice(0, 1);
  if (!each) trees[0]?.children.push(...lines.slice(1));
  for (const t of trees) {
    if (!t.kind || t.kind === 'bullet') t.kind = as === 'note' ? 'bullet' : as;
    if (as !== 'todo' || !t.text) continue;
    const { text, priority, deadline } = readTodo(t.text, now, keep);
    t.text = text;
    if (priority) t.priority = priority;
    if (deadline) t.note = withDeadline(t.note ?? '', deadline);
  }
  return trees;
}
