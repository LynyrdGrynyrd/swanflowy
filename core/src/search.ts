import { addDays, DAY, dayOf, formatDate, hasTime, parseWhen, splitDue } from './dates.ts';
import type { Outline } from './outline.ts';
import { keysUnder } from './rows.ts';
import { finish, STEP, type Steps } from './steps.ts';
import { isOverdue } from './tasks.ts';
import { datesIn, dueIn, fold, plainText, tagsIn } from './text.ts';
import type { Node } from './types.ts';

export { finish, type Steps };

interface Indexed {
  text: string;
  tags?: string[];
  dates?: string[];
}
// Nodes are immutable, so what we work out about one stays true for that object.
const cache = new WeakMap<Node, Indexed>();

function indexed(node: Node): Indexed {
  let hit = cache.get(node);
  if (!hit) {
    const files = node.files.length ? node.files.map((f) => f.name).join('\n') : '';
    hit = { text: fold(`${plainText(node.text)}\n${plainText(node.note)}\n${files}`) };
    cache.set(node, hit);
  }
  return hit;
}

function indexedTitle(node: Node) {
  const { text } = indexed(node);
  return text.slice(0, text.indexOf('\n'));
}

// A lookup by name doesn't need to parse the markup for dates or tags.
const both = (n: Node) => n.note ? `${n.text}\n${n.note}` : n.text;
const tags = (n: Node, ix: Indexed) => ix.tags ??= tagsIn(both(n)).map(fold);
const dates = (n: Node, ix: Indexed) => ix.dates ??= datesIn(both(n));

type Test = (node: Node, ix: Indexed) => boolean;
/** What is completed can be hidden. Who asks for it with this gets it all the same. */
const isDone: Test = (n) => n.done !== null;

/** One of the things that are asked for: any of its terms will do. */
type Part = { test: Test; /** A word or a tag, and not something like is:todo. */ word: boolean; minus: boolean }[];

export interface Query {
  parts: Part[];
  /** For a bullet inside others, which have all but the `missing` parts; with all `parts` it has to have them itself. One part or more has to be its own. */
  testInside: (node: Node, missing: Part[]) => boolean;
  /** What is still missing for the bullets inside this one: what a list is about is also true for what is in it. */
  missingInside: (node: Node, missing: Part[]) => Part[];
  /** Plain words to highlight. */
  words: string[];
  /** Asks about completed bullets explicitly, so they should be shown. */
  wantsDone: boolean;
  /** What looks like a filter and is none, such as is:foo. It is looked for as a word. */
  unread: string[];
}

/** The day in "next_week" or "2026-12-25". */
const dayIn = (value: string, now: Date) => splitDue(parseWhen(value.replaceAll('_', ' '), now) ?? '').day;

const A_DAY = 'a day such as 2026-12-25 or next_friday';
const AN_AGE = 'an age such as 24h, 7d or 2w; -created:2w is what is older';
/** What each filter takes, for those who get one wrong. */
export const FILTERS: Record<string, string> = {
  is: 'todo, idea, open, done, starred, repeating, board or table', priority: '1, 2, 3, any or none', has: 'note, file, image, date, reminder, tag or link',
  date: `today, overdue, week or ${A_DAY}`, before: A_DAY, after: A_DAY, changed: AN_AGE, created: AN_AGE, by: 'agent or a name',
};

function operator(name: string, value: string, now: Date): Test | null {
  const v = fold(value);
  const today = formatDate(now);
  switch (name) {
    case 'is':
      if (/^(done|complete|completed)$/.test(v)) return isDone;
      if (/^(open|incomplete|active)$/.test(v)) return (n) => n.done === null;
      if (/^(todo|task)s?$/.test(v)) return (n) => n.kind === 'todo';
      if (/^ideas?$/.test(v)) return (n) => n.kind === 'idea';
      if (/^(repeating|recurring)$/.test(v)) return (n) => dueIn(n)?.repeat != null;
      if (/^(starred|star)$/.test(v)) return (n) => n.starred !== null;
      if (v === 'board' || v === 'table') return (n) => n.view === v;
      return null;
    case 'priority':
    case 'p': {
      if (/^[123]$/.test(v)) return (n) => n.priority === Number(v);
      return v === 'any' ? (n) => !!n.priority : v === 'none' ? (n) => !n.priority : null;
    }
    case 'by':
      return (n) => n.by !== undefined && (v === 'agent' || v === 'agents' || fold(n.by).includes(v));
    case 'has':
      if (v === 'note') return (n) => n.note !== '';
      if (/^(files?|images?|attachments?)$/.test(v))
        return (n) => n.files.some((f) => !v.startsWith('image') || f.type.startsWith('image/'));
      if (/^dates?$/.test(v)) return (n, ix) => dates(n, ix).length > 0;
      if (/^reminders?$/.test(v)) return (n, ix) => dates(n, ix).some(hasTime);
      if (/^tags?$/.test(v)) return (n, ix) => tags(n, ix).length > 0;
      if (/^links?$/.test(v)) return (n) => /https?:\/\/|\]\(/.test(n.text + n.note);
      return null;
    case 'date': {
      if (v === 'overdue') return (n) => isOverdue(n, today);
      if (v === 'week') {
        const end = formatDate(addDays(now, 7));
        return (n, ix) => dates(n, ix).some((d) => d >= today && dayOf(d) < end);
      }
      const day = dayIn(value, now);
      return day ? (n, ix) => dates(n, ix).some((d) => d.startsWith(day)) : null;
    }
    case 'before':
    case 'after': {
      const day = dayIn(value, now);
      if (!day) return null;
      return (n, ix) => dates(n, ix).some((d) => (name === 'before' ? dayOf(d) < day : dayOf(d) > day));
    }
    case 'changed':
    case 'created': {
      const m = v.match(/^(\d+)(h|d|w|m)?$/);
      if (!m) return null;
      const unit = { h: DAY / 24, d: DAY, w: 7 * DAY, m: 30 * DAY }[m[2] ?? 'd']!;
      const since = now.getTime() - Number(m[1]) * unit;
      return (n) => (name === 'changed' ? n.updated : n.created) >= since;
    }
    default:
      return null;
  }
}

/**
 * Words are combined with AND; `OR` (or `|`) joins the terms on either side;
 * `-` excludes; quotes keep a phrase together. Operators: is: has: date:
 * before: after: changed: created: priority: by:. Returns null for a blank query.
 */
export function parseQuery(input: string, now = new Date()): Query | null {
  const words: string[] = [];
  const parts: Part[] = [];
  const unread: string[] = [];
  let wantsDone = false;
  let joinNext = false;
  const tokens = [...input.matchAll(/(-?)(?:["“”]([^"“”]*)["“”]?|(\S+))/g)];
  tokens.forEach((m, i) => {
    const [, minus, phrase, bare = ''] = m;
    if (phrase === undefined && (bare === 'OR' || bare === '|')) {
      joinNext = parts.length > 0;
      return;
    }
    const raw = phrase ?? bare;
    if (!raw) return;
    const op = phrase === undefined ? bare.toLowerCase().match(/^([a-z]+):(.+)$/) : null;
    let test = op && operator(op[1]!, op[2]!, now);
    if (test === isDone && !minus) wantsDone = true;
    if (op && !test && !op[2]!.startsWith('//')) unread.push(bare);
    const word = !test;
    if (!test && phrase === undefined && /^[#@]./.test(bare)) {
      const tag = fold(bare);
      // The tag being typed right now matches as a prefix; a finished one only itself and its sub-tags.
      const typing = i === tokens.length - 1 && !/\s$/.test(input);
      test = (n, ix) => tags(n, ix).some((t) => t === tag || t.startsWith(typing ? tag : `${tag}:`));
      if (!minus) words.push(tag);
    }
    if (!test) {
      const text = fold(raw);
      test = (_, ix) => ix.text.includes(text);
      if (!minus) words.push(text);
    }
    const term = { test: minus ? (n: Node, ix: Indexed) => !test(n, ix) : test, word: word && !minus, minus: !!minus };
    if (joinNext) parts.at(-1)!.push(term);
    else parts.push([term]);
    joinNext = false;
  });
  if (!parts.length) return null;
  // Don't build a new list of terms for each bullet.
  const positive = parts.map((part) => part.filter((t) => !t.minus));
  const has = (part: Part, node: Node, ix: Indexed) => {
    for (const term of part) if (term.test(node, ix)) return true;
    return false;
  };
  return {
    parts,
    words,
    wantsDone,
    unread,
    testInside: (node, missing) => {
      const ix = indexed(node);
      for (const part of missing) if (!has(part, node, ix)) return false;
      return missing.length === parts.length || positive.some((part) => has(part, node, ix));
    },
    missingInside: (node, missing) => {
      const ix = indexed(node);
      return missing.filter((part) => !part.some((t) => t.word && t.test(node, ix)));
    },
  };
}

export interface SearchResult {
  /** Row keys to show: matches and the bullets leading to them. */
  shown: Set<string>;
  /** Rows the user opened to look inside a match. */
  expanded: Set<string>;
  /** Bullets created or edited since searching; they stay even if they no longer match. */
  keep: Set<string>;
  /** How many bullets match, without those that only lead to them. */
  hits: number;
}

export const search = (o: Outline, rootCid: string, query: Query, showDone: boolean): SearchResult => finish(searching(o, rootCid, query, showDone));

// Reuse the resolved children between keystrokes. A mirror has its own row id but shows the original's contents.
interface Child { id: string; node: Node; hasChildren: boolean }
interface TreeIndex { version: number; children: Map<string, Child[]> }
const trees = new WeakMap<Outline, TreeIndex>();

function* readChildren(o: Outline, index: TreeIndex, cid: string) {
  const list: Child[] = [];
  // A copy, because edits can come in during a pause. Only a complete list can be reused.
  for (const id of [...o.children(cid)]) {
    const node = o.content(id);
    if (!node) continue;
    const child = { id, node, hasChildren: o.children(node.id).length > 0 };
    list.push(child);
    yield child;
  }
  if (list.length && o.searchVersion === index.version) index.children.set(cid, list);
}

export function* searching(o: Outline, rootCid: string, query: Query, showDone: boolean): Steps<SearchResult> {
  for (;;) {
    let index = trees.get(o);
    if (index?.version !== o.searchVersion) trees.set(o, (index = { version: o.searchVersion, children: new Map() }));
    const steps = matching(o, index, rootCid, query, showDone);
    // An edit during a pause can change a word inherited by a whole branch.
    while (index.version === o.searchVersion) {
      const step = steps.next();
      if (step.done) return step.value;
      yield;
    }
  }
}

function* matching(o: Outline, index: TreeIndex, rootCid: string, query: Query, showDone: boolean): Steps<SearchResult> {
  const shown = new Set<string>();
  const matched = new Set<string>();
  interface Route { missing: Part[]; blocked?: Set<string> }
  const seen = new Map<string, Route[]>();
  const path = new Map<string, Route>();
  // A loop rules out this particular way back to an ancestor. A different path to the
  // same list might allow it, so remember that limitation on every list below the ancestor.
  const blockedBy = (ancestor: string) => {
    let below = false;
    for (const [id, route] of path) {
      if (below) (route.blocked ??= new Set()).add(ancestor);
      if (id === ancestor) below = true;
    }
  };
  let n = 0;
  const visit = function* (cid: string, under: string, missing: Part[]): Steps<boolean> {
    // An earlier route must have supplied exactly the same terms. With “Paris OR -hotel”,
    // inheriting Paris can even exclude a child that would match -hotel on its own.
    const previous = seen.get(cid);
    const same = previous?.find((r) => r.missing.length === missing.length &&
      r.missing.every((part, i) => part === missing[i]) && (!r.blocked || [...r.blocked].every((id) => path.has(id))));
    if (same) {
      same.blocked?.forEach(blockedBy);
      return false;
    }
    const route = { missing };
    if (previous) previous.push(route);
    else seen.set(cid, [route]);
    path.set(cid, route);
    let any = false;
    for (const { id, node, hasChildren } of index.children.get(cid) ?? readChildren(o, index, cid)) {
      if (++n % STEP === 0) yield;
      const own = node.id;
      if (path.has(own)) {
        blockedBy(own);
        continue;
      }
      if (node.done !== null && !showDone && !query.wantsDone) continue;
      const key = under + id;
      const hit = !matched.has(own) && query.testInside(node, missing);
      if (hit) matched.add(own);
      const below = hasChildren && (yield* visit(own, keysUnder({ key, id, cid: own }), query.missingInside(node, missing)));
      if (hit || below) {
        shown.add(key);
        any = true;
      }
    }
    path.delete(cid);
    return any;
  };
  // The opened bullet and those above it are not in the results, but say what these are about.
  const above = [...o.ancestors(rootCid), o.get(rootCid)].filter((node) => node !== undefined);
  yield* visit(rootCid, '', above.reduce((missing, node) => query.missingInside(node, missing), query.parts));
  return { shown, expanded: new Set(), keep: new Set(), hits: matched.size };
}

// Looking up another letter or checking spelling can use the same order. Each filtered outline has its own list.
const lists = new WeakMap<Outline, { version: number; nodes: Node[] }>();
function inOrder(o: Outline): Iterable<Node> {
  const saved = lists.get(o);
  return saved?.version === o.version ? saved.nodes : collect(o);
}

function* collect(o: Outline) {
  const { version } = o;
  const nodes: Node[] = [];
  for (const node of o.walk()) {
    nodes.push(node);
    yield node;
  }
  // A canceled or interrupted walk is never reused.
  if (o.version === version) lists.set(o, { version, nodes });
}

/** Reads every bullet once, so that the first letter of a search does not have to wait for it. */
export function* indexing(o: Outline): Steps<void> {
  let n = 0;
  for (const node of inOrder(o)) {
    indexed(node);
    if (++n % STEP === 0) yield;
  }
}

/** How many letters are wrong, missing, too many or swapped. */
function mistakes(a: string, b: string): number {
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + Number(a[i - 1] !== b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, before[j - 2]! + 1);
    }
    before = last;
    last = row;
  }
  return last[b.length]!;
}

/**
 * For a search that finds nothing: the same one, with each word that is nowhere in the outline replaced by the one that
 * looks most like it. Null when that does not help. The first letter has to be right, and short words all of them.
 */
export function* respelling(o: Outline, input: string, linkFrom?: string): Steps<string | null> {
  const unknown = new Set([...input.matchAll(/(?<!\S)[\p{L}\p{N}]{4,}(?!\S)/gu)].map((m) => fold(m[0])));
  if (!unknown.size) return null;
  const initials = new Set([...unknown].map((word) => word[0]!));
  const only = initials.size === 1 ? [...initials][0] : undefined;
  const words = new Map<string, number>();
  let n = 0;
  for (const node of inOrder(o)) {
    if (++n % STEP === 0) yield;
    // A [[ link can only find other titles. A typo in a note, filename or the link itself is no match.
    if (linkFrom && (node.id === linkFrom || node.mirrorOf || !node.text)) continue;
    const text = linkFrom ? indexedTitle(node) : indexed(node).text;
    // A correction always starts with the same letter. Most lines may have no such word.
    if (only && !text.includes(only)) continue;
    for (const word of unknown) if (text.includes(word)) unknown.delete(word);
    if (!unknown.size) return null;
    for (const word of text.match(/[\p{L}\p{N}]{3,}/gu) ?? []) {
      if (initials.has(word[0]!)) words.set(word, (words.get(word) ?? 0) + 1);
    }
  }
  const better = new Map<string, string>();
  for (const typed of unknown) {
    const most = typed.length < 8 ? 1 : 2;
    let best = most + 1;
    for (const [word, count] of words) {
      if (++n % STEP === 0) yield;
      if (word[0] !== typed[0] || word.length < typed.length - most) continue;
      // Someone may still be typing, so the start of a longer word will do. Of two that are as good, the more common one.
      const whole = word.length > typed.length + most ? Infinity : mistakes(typed, word);
      const off = word.length <= typed.length ? whole : Math.min(whole, mistakes(typed, word.slice(0, typed.length)) + 0.5);
      if (off >= most + 1 || off - count / 1e6 >= best) continue;
      best = off - count / 1e6;
      better.set(typed, word);
    }
    if (!better.has(typed)) return null;
    yield;
  }
  return better.size ? input.replace(/(?<!\S)[\p{L}\p{N}]{4,}(?!\S)/gu, (word) => better.get(fold(word)) ?? word) : null;
}

/** Whether these words, folded, are somewhere in its text or note. */
export const says = (node: Node, words: string) => indexed(node).text.includes(words);

/** Best matches for a jump-to box: name starts with it, then a word does, then anywhere. */
export function findBullets(o: Outline, input: string, limit = 40, accept: (n: Node) => boolean = () => true): Node[] {
  return finish(findingBullets(o, input, limit, accept));
}

/** A picker can give the keyboard a turn and cancel the old lookup when another letter arrives. */
export function* findingBullets(o: Outline, input: string, limit: number, accept: (n: Node) => boolean): Steps<Node[]> {
  const words = fold(input).split(/\s+/).filter(Boolean);
  const phrase = words.join(' ');
  const starts = words.map((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}`, 'u'));
  const scored: { node: Node; score: number }[] = [];
  let n = 0;
  for (const node of inOrder(o)) {
    if (++n % STEP === 0) yield;
    if (node.mirrorOf || !node.text) continue;
    let score = node.updated / 1e14 - (node.done !== null ? 2 : 0) + (node.starred !== null ? 1 : 0);
    if (words.length) {
      const title = indexedTitle(node);
      if (!words.every((w) => title.includes(w))) continue;
      if (title === phrase) score += 8;
      if (title.startsWith(words[0]!)) score += 4;
      else if (starts.some((start) => start.test(title))) score += 2;
      score -= title.length / 1000;
    }
    if (o.children(node.id).length) score += 0.5;
    scored.push({ node, score });
  }
  // Asked last, and only until there are enough: it looks at everything around a bullet.
  const best: Node[] = [];
  for (const { node } of scored.sort((a, b) => b.score - a.score)) {
    if (best.length === limit) break;
    if (accept(node)) best.push(node);
  }
  return best;
}
