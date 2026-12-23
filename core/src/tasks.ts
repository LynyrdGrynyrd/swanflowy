import { blankNode, insertTrees, restore, type Tree } from './commands.ts';
import { formatDate, parseDate, parseDue } from './dates.ts';
import { fromText } from './formats.ts';
import { orderBetween } from './order.ts';
import type { Outline } from './outline.ts';
import { dueIn, duesIn, parseInline, type Due } from './text.ts';
import { IDEAS, INBOX, ROOT, type Draft, type Kind, type Node, type Priority } from './types.ts';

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
const timeOf = (t: Task) => t.due?.date.slice(11) || '99';
/** Things at a set time first, in order; the rest by priority. */
const throughTheDay = (a: Task, b: Task) => (timeOf(a) < timeOf(b) ? -1 : timeOf(a) > timeOf(b) ? 1 : byUrgency(a, b));

// Nodes are immutable, so what we work out about one stays true for that object.
const dues = new WeakMap<Node, Due[]>();
function duesOf(node: Node): Due[] {
  let hit = dues.get(node);
  if (!hit) dues.set(node, (hit = duesIn(node)));
  return hit;
}

/**
 * Everything open that has a date, and every open to-do. With several dates it
 * is listed for each. Only to-dos can be overdue: other dates just pass.
 * To only count what is due, `o.walkMarked()` is enough to look at.
 */
export function agenda(o: Outline, now = new Date(), nodes: Iterable<Node> = o.walk()): Agenda {
  const today = formatDate(now).slice(0, 10);
  const out: Agenda = { overdue: [], today: [], later: [], undated: [] };
  const days = new Map<string, Task[]>();
  for (const node of nodes) {
    if (node.done !== null || node.mirrorOf) continue;
    const dues = duesOf(node);
    if (!dues.length && node.kind === 'todo' && node.text) out.undated.push({ node, due: null });
    const listed = new Set<string>();
    for (const [i, due] of dues.entries()) {
      const day = due.date.slice(0, 10);
      if (listed.has(day)) continue;
      const task = { node, due };
      if (day === today) out.today.push(task);
      else if (day > today) days.set(day, [...(days.get(day) ?? []), task]);
      else if (i === 0 && (node.kind === 'todo' || due.repeat)) out.overdue.push(task);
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

/** The text with its date replaced, added, or (null) removed. `due` is what goes behind the @. */
export function withDue(node: { text: string; note: string }, due: string | null): { field: 'text' | 'note'; v: string } {
  const now = dueIn(node);
  const text = node[now?.field ?? 'text'];
  if (now && due !== null) return { field: now.field, v: `${text.slice(0, now.start)}@${due}${text.slice(now.end)}` };
  if (now) return { field: now.field, v: `${text.slice(0, now.start).trimEnd()} ${text.slice(now.end).trimStart()}`.trim() };
  return { field: 'text', v: due === null ? text : `${text.trimEnd()} @${due}`.trimStart() };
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
  const old = ideas(o).filter((n) => now.getTime() - n.updated > 14 * 86_400_000).sort((a, b) => (a.id < b.id ? -1 : 1));
  const day = Math.floor(parseDate(formatDate(now)).getTime() / 86_400_000);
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
      if (!bare || (DOUBTFUL.test(bare) && !/^\d{1,2} ?[ap]m$/.test(bare) && !(phrase !== bare && /^sat|^sun|\/|th|st|nd|rd/.test(bare)))) continue;
      const due = parseDue(bare, now);
      if (due && !keep.some((k) => k.includes(phrase))) return { from, to: from + phrase.length, phrase, due };
    }
  }
  return null;
}

export type Capture = 'todo' | 'note' | 'idea';

/**
 * What is written in the quick box, as bullets. Every line of a to-do is its
 * own; a note or idea has its first line as the title and the rest inside it.
 */
export function captured(input: string, as: Capture, options: { now?: Date; keep?: readonly string[]; by?: string } = {}): Tree[] {
  const trees = fromText(input);
  const kind: Kind = as === 'todo' ? 'todo' : as === 'idea' ? 'idea' : 'bullet';
  const mark = (t: Tree) => {
    if (options.by) t.by = options.by;
    if (as === 'todo' && t.text) {
      const read = readTask(t.text, options.now, options.keep);
      t.text = read.text;
      if (read.priority) t.priority = read.priority;
    }
  };
  if (as === 'todo') {
    for (const t of trees) {
      if (!t.kind || t.kind === 'bullet') t.kind = kind;
      mark(t);
    }
    return trees;
  }
  const [first, ...rest] = trees;
  if (!first) return [];
  if (!first.kind || first.kind === 'bullet') first.kind = kind;
  first.children.push(...rest);
  mark(first);
  return [first];
}

/** Puts new bullets at the top of the inbox, or of the list of ideas, and makes that list when there is none. */
export function addTo(o: Outline, list: typeof INBOX | typeof IDEAS, trees: Tree[]): { drafts: Draft[]; ids: string[] } {
  const made = insertTrees(o, trees, list, null);
  return { drafts: [...openList(o, list), ...made.drafts], ids: made.ids };
}

/** What it takes for the inbox or the list of ideas to exist. */
export function openList(o: Outline, list: typeof INBOX | typeof IDEAS): Draft[] {
  if (o.get(list)) return o.isDeleted(list) ? restore(o, list) : [];
  const first = o.children(ROOT)[0];
  const order = orderBetween(null, first === undefined ? null : o.get(first)!.order);
  return [{ t: 'create', id: list, node: blankNode(list, ROOT, order, { text: list === INBOX ? 'Inbox' : 'Ideas' }) }];
}
