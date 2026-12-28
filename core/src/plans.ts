import type { Appointment } from './answers.ts';
import { canMove, create, insideNamed, insertTrees, orderAfter } from './commands.ts';
import { dayInWords, formatDate, parseDate } from './dates.ts';
import { blankNode, isBlank, planOf } from './id.ts';
import { isWithin, NEVER, openList } from './lists.ts';
import { ordersBetween } from './order.ts';
import type { Outline } from './outline.ts';
import { dueIn, link, linkedId, linksWritten, nodeLink, titleOf } from './text.ts';
import type { Draft, Node } from './types.ts';

// ---- the week ----------------------------------------------------------------------

/** A page with *This week* in it is a page for plans. They are ordinary bullets, so it can have any name, and anything else on it. */
export const thisWeekIn = (o: Outline, page: string) => insideNamed(o, page, 'This week');

/** An open to-do stays, with all that is in it. */
const isOpen = (o: Outline, id: string) => {
  const node = o.content(id);
  return node?.kind === 'todo' && node.done === null && !!node.text;
};
/** Whether nothing in it is still to be done. */
const isOver = (o: Outline, id: string): boolean => o.content(id)?.done !== null || (!isOpen(o, id) && o.children(id).every((kid) => isOver(o, kid)));
/** Whether there is something to put away: all of it, or a part. An empty line is a place to write. */
const hasOver = (o: Outline, id: string): boolean => {
  if (isOver(o, id)) return !isBlank(o.content(id) ?? o.get(id)!) || o.children(id).length > 0;
  return !isOpen(o, id) && o.children(id).some((kid) => hasOver(o, kid));
};

/** Moves what is over into a new bullet. Something with an open to-do in it stays, and what is over in it goes under the same name. */
function putAway(o: Outline, from: string, to: string): Draft[] {
  const kids = o.children(from).filter((id) => hasOver(o, id));
  const orders = ordersBetween(null, null, kids.length);
  return kids.flatMap((id, i): Draft[] => {
    if (isOver(o, id)) return [{ t: 'move', id, parent: to, order: orders[i]! }];
    const { kind, text } = o.get(id)!;
    const again = create(to, orders[i]!, { kind, text: titleOf(text) });
    return [again.draft, ...putAway(o, id, again.id)];
  });
}

/** Puts the week that was planned on a page into *Earlier*, folded and above the ones before it. Nothing, when there is nothing to put away. */
export function nextWeek(o: Outline, page: string, now = new Date()): Draft[] {
  const week = thisWeekIn(o, page);
  if (!week || !o.children(week).some((id) => hasOver(o, id))) return [];
  const drafts: Draft[] = [];
  let earlier = insideNamed(o, page, 'Earlier');
  if (!earlier) {
    const made = insertTrees(o, [{ text: 'Earlier', kind: 'h2', children: [] }], page, o.children(page).at(-1)!);
    drafts.push(...made.drafts);
    earlier = made.ids[0]!;
  } else if (!canMove(o, [week, ...o.children(week)], earlier)) return [];
  const until = create(earlier, orderAfter(o, earlier, null, drafts), { text: `Until ${dayInWords(formatDate(now))}`, collapsed: true });
  drafts.push(until.draft, ...putAway(o, week, until.id));
  // There is always a place to write.
  if (o.children(week).every((id) => isOver(o, id) && hasOver(o, id))) drafts.push(create(week, orderAfter(o, week, null, drafts)).draft);
  return drafts;
}

/** What this week is for: what is open there. The page for plans has a star, or a to-do for when to plan. */
export function planOfWeek(o: Outline): Node[] {
  const pages = new Set([...o.walkMarked()].flatMap((n) => [n.id, n.parent]));
  const [week] = [...pages].flatMap((id) => thisWeekIn(o, id) ?? []).filter((id) => !o.isDeleted(id)).sort((a, b) => o.compare(a, b));
  return week ? o.children(week).map((id) => o.content(id)).filter((n): n is Node => n?.done === null && !isBlank(n)) : [];
}

// ---- the day -----------------------------------------------------------------------

/** What it takes for a day to have a plan, with a line to write on. One that was deleted comes back. */
export function makePlan(o: Outline, day: string): Draft[] {
  const id = planOf(day);
  const drafts = openList(o, day);
  const old = o.get(id);
  const order = orderAfter(o, day, null, drafts);
  if (!old) drafts.push({ t: 'create', id, node: blankNode(id, day, order, { text: 'Plan' }) });
  else if (o.isDeleted(id)) drafts.push({ t: 'move', id, parent: day, order }, { t: 'set', id, f: 'deleted', v: null });
  if (!o.children(id).length) drafts.push(create(id, orderAfter(o, id, null)).draft);
  return drafts;
}

const NOON = 12 * 60;
/** In minutes since the day began. One that goes on after midnight ends on the next day. */
interface Block { from: number; to: number; title: string }

/** What a time can mean. Without am or pm, "9" may be in the evening too, but "09" and "13" are what they are. */
function timesOf(hour: string, minutes = '0', half?: string): number[] {
  const h = Number(hour);
  const at = h * 60 + Number(minutes);
  if (half) return h < 1 || h > 12 ? [] : [(at % NOON) + (half.toLowerCase() === 'p' ? NOON : 0)];
  if (at > 2 * NOON) return [];
  return h > 12 || hour.startsWith('0') ? [at] : [at, at + NOON];
}

const TIME = String.raw`(\d{1,2})(?:[:.]([0-5]\d))?(?: ?([ap])(?:m\b|\.m\.))?`;
const RANGE = String.raw`^${TIME}\s*(?:[-–—]|to\b|until\b)\s*${TIME}:?`;
const BLOCK = new RegExp(RANGE + String.raw`\s+(\S.*)$`, 'i');
const RANGE_ONLY = new RegExp(RANGE + '$', 'i');

/** Reads "9-10:30 Report". */
export function readBlock(text: string): Block | null {
  const [, hour, minutes, half, untilHour, untilMinutes, untilHalf, title] = titleOf(text).match(BLOCK) ?? [];
  if (!title) return null;
  const starts = timesOf(hour!, minutes, half);
  const ends = timesOf(untilHour!, untilMinutes, untilHalf);
  // From 1 to 6 is in the afternoon, as in a date. And "8-9pm" is one hour, not thirteen.
  if (untilHalf || (starts[0]! >= 60 && starts[0]! < 7 * 60)) starts.reverse();
  for (const from of starts) {
    const to = ends.find((end) => end > from) ?? ends.map((end) => end + 2 * NOON).find((end) => end - from <= NOON);
    if (to) return { from, to, title };
  }
  return null;
}

/** A time range on its own, as typed when setting aside time for a to-do. */
export function timeRange(text: string) {
  const range = text.trim();
  return RANGE_ONLY.test(range) ? readBlock(range + ' _') : null;
}

// The arrow distinguishes the shortcut from links already written in plans.
export const blockText = (range: string, node: Node) => range.trim() + ' ' + link('→ ' + (titleOf(node.text) || 'To-do'), nodeLink(node.id));

/** Other links in a plan are just words. */
export function blockLink(text: string) {
  const [link] = linksWritten(text);
  if (!link || link.end !== text.length || !text.startsWith('[→ ', link.start)) return null;
  const id = linkedId(link.href);
  const range = text.slice(0, link.start).trim();
  return id && timeRange(range) ? { id, range } : null;
}

/** Use the same local clock for the preview and the appointment, including across midnight. */
export function blockTime(day: string, minutes: number): string {
  const date = parseDate(day);
  date.setMinutes(minutes);
  return formatDate(date, true);
}

/** The blocks in the plan of a day, to stand between its appointments. What was crossed out does not count. */
export function blocksOn(o: Outline, day: string): (Appointment & { task?: string })[] {
  const plan = planOf(day);
  if (!o.get(plan) || o.isDeleted(plan)) return [];
  const read = (id: string): (Appointment & { task?: string })[] => o.children(id).flatMap((kid) => {
    const node = o.content(kid);
    if (!node || node.done !== null) return [];
    const block = readBlock(node.text);
    const inside = read(kid);
    if (!block) return inside;
    const when = { calendar: plan, start: blockTime(day, block.from), end: blockTime(day, block.to) };
    const link = blockLink(node.text);
    const task = link && o.get(link.id);
    if (link) {
      // Finishing a repeating to-do moves it to another day. The plan itself is still a record.
      if (task?.kind !== 'todo' || task.done !== null || o.isDeleted(task.id) || isWithin(o, task.id, NEVER) || dueIn(task)?.date.slice(0, 10) !== day) return inside;
      return [{ ...when, task: task.id, title: titleOf(task.text) || 'To-do' }, ...inside];
    }
    return [{ ...when, title: block.title }, ...inside];
  });
  return read(plan);
}
