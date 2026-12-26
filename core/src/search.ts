import { addDays, DAY, dayOf, formatDate, hasTime, parseWhen, splitDue } from './dates.ts';
import type { Outline } from './outline.ts';
import { keysUnder } from './rows.ts';
import { isOverdue } from './tasks.ts';
import { datesIn, dueIn, plainText, tagsIn } from './text.ts';
import type { Node } from './types.ts';

interface Indexed {
  text: string;
  tags: string[];
  dates: string[];
}
// Nodes are immutable, so what we work out about one stays true for that object.
const cache = new WeakMap<Node, Indexed>();

export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function indexed(node: Node): Indexed {
  let hit = cache.get(node);
  if (!hit) {
    const both = node.note ? `${node.text}\n${node.note}` : node.text;
    hit = {
      text: fold(`${plainText(node.text)}\n${plainText(node.note)}\n${node.files.map((f) => f.name).join('\n')}`),
      tags: tagsIn(both).map(fold),
      dates: datesIn(both),
    };
    cache.set(node, hit);
  }
  return hit;
}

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
  is: 'todo, idea, open, done, starred, repeating or board', priority: '1, 2, 3, any or none', has: 'note, file, image, date, reminder, tag or link',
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
      if (v === 'board') return (n) => n.view === 'board';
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
      if (/^dates?$/.test(v)) return (_, ix) => ix.dates.length > 0;
      if (/^reminders?$/.test(v)) return (_, ix) => ix.dates.some(hasTime);
      if (/^tags?$/.test(v)) return (_, ix) => ix.tags.length > 0;
      if (/^links?$/.test(v)) return (n) => /https?:\/\/|\]\(/.test(n.text + n.note);
      return null;
    case 'date': {
      if (v === 'overdue') return (n) => isOverdue(n, today);
      if (v === 'week') {
        const end = formatDate(addDays(now, 7));
        return (_, ix) => ix.dates.some((d) => d >= today && dayOf(d) < end);
      }
      const day = dayIn(value, now);
      return day ? (_, ix) => ix.dates.some((d) => d.startsWith(day)) : null;
    }
    case 'before':
    case 'after': {
      const day = dayIn(value, now);
      if (!day) return null;
      return (_, ix) => ix.dates.some((d) => (name === 'before' ? dayOf(d) < day : dayOf(d) > day));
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
  const tokens = [...input.matchAll(/(-?)(?:"([^"]*)"?|(\S+))/g)];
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
      test = (_, ix) => ix.tags.some((t) => t === tag || t.startsWith(typing ? tag : `${tag}:`));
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
  const has = (part: Part, node: Node, ix: Indexed) => part.some((t) => t.test(node, ix));
  return {
    parts,
    words,
    wantsDone,
    unread,
    testInside: (node, missing) => {
      const ix = indexed(node);
      return missing.every((part) => has(part, node, ix))
        && (missing.length === parts.length || parts.some((part) => has(part.filter((t) => !t.minus), node, ix)));
    },
    missingInside: (node, missing) => {
      const ix = indexed(node);
      return missing.filter((part) => !has(part.filter((t) => t.word), node, ix));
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

/**
 * Work on every bullet that can be interrupted: it pauses often, so that a very large outline does not hold up typing.
 * `finish` does it in one go.
 */
export type Steps<T> = Generator<void, T>;
/** How many bullets are looked at between pauses. */
const STEP = 100;

export function finish<T>(steps: Steps<T>): T {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

export const search = (o: Outline, rootCid: string, query: Query, showDone: boolean): SearchResult => finish(searching(o, rootCid, query, showDone));

export function* searching(o: Outline, rootCid: string, query: Query, showDone: boolean): Steps<SearchResult> {
  const shown = new Set<string>();
  // Content reached through several mirrors is listed once. If it did not match in one place, it may in another, where less is missing.
  const seen = new Map<string, number>([[rootCid, 0]]);
  let n = 0;
  let hits = 0;
  const visit = function* (cid: string, under: string, missing: Part[]): Steps<boolean> {
    let any = false;
    // A copy, because edits can come in during a pause.
    for (const id of [...o.children(cid)]) {
      const own = o.contentId(id);
      const node = o.get(own);
      if (!node || (seen.get(own) ?? Infinity) <= missing.length) continue;
      if (node.done !== null && !showDone && !query.wantsDone) continue;
      if (++n % STEP === 0) yield;
      const key = under + id;
      const hit = query.testInside(node, missing);
      if (hit) hits++;
      seen.set(own, hit ? 0 : missing.length);
      const below = o.children(own).length > 0 && (yield* visit(own, keysUnder({ key, id, cid: own }), query.missingInside(node, missing)));
      if (hit || below) {
        shown.add(key);
        any = true;
      }
    }
    return any;
  };
  // The opened bullet and those above it are not in the results, but say what these are about.
  const above = [...o.ancestors(rootCid), o.get(rootCid)].filter((node) => node !== undefined);
  yield* visit(rootCid, '', above.reduce((missing, node) => query.missingInside(node, missing), query.parts));
  return { shown, expanded: new Set(), keep: new Set(), hits };
}

/** Reads every bullet once, so that the first letter of a search does not have to wait for it. */
export function* indexing(o: Outline): Steps<void> {
  let n = 0;
  for (const node of [...o.walk()]) {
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
export function* respelling(o: Outline, input: string): Steps<string | null> {
  const unknown = new Set([...input.matchAll(/(?<!\S)[\p{L}\p{N}]{4,}(?!\S)/gu)].map((m) => fold(m[0])));
  const words = new Map<string, number>();
  let n = 0;
  for (const node of [...o.walk()]) {
    const { text } = indexed(node);
    for (const word of unknown) if (text.includes(word)) unknown.delete(word);
    for (const word of text.match(/[\p{L}\p{N}]{3,}/gu) ?? []) words.set(word, (words.get(word) ?? 0) + 1);
    if (++n % STEP === 0) yield;
  }
  const better = new Map<string, string>();
  for (const typed of unknown) {
    const most = typed.length < 8 ? 1 : 2;
    let best = most + 1;
    for (const [word, count] of words) {
      if (word[0] !== typed[0] || word.length < typed.length - most) continue;
      // Someone may still be typing, so the start of a longer word will do. Of two that are as good, the more common one.
      const off = Math.min(mistakes(typed, word), mistakes(typed, word.slice(0, typed.length)) + 0.5);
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
  const words = fold(input).split(/\s+/).filter(Boolean);
  const starts = words.map((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}`, 'u'));
  const scored: { node: Node; score: number }[] = [];
  for (const node of o.walk()) {
    if (node.mirrorOf || !node.text) continue;
    let score = node.updated / 1e14 - (node.done !== null ? 2 : 0) + (node.starred !== null ? 1 : 0);
    if (words.length) {
      const { text } = indexed(node);
      const title = text.slice(0, text.indexOf('\n'));
      if (!words.every((w) => title.includes(w))) continue;
      if (title === words.join(' ')) score += 8;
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
