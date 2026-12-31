import { generateNKeysBetween } from 'fractional-indexing';
import { addDays, dayInWords, formatDate, joinDue, moveDeadline, moveDue, nextDue, parseDate, splitDue } from './dates.ts';
import { blankNode, isBlank, lineId, newId, replacementId } from './id.ts';
import { isMoments, listedChildren, momentDay } from './moments.ts';
import { MAX_ORDER, orderBetween, ordersBetween, tiedOrder } from './order.ts';
import type { Outline } from './outline.ts';
import { finish, STEP, type Steps } from './steps.ts';
import { dueIn, duesIn, fold, relink, remindersIn, titleOf, withDue, withWords, type Due, type Reminder } from './text.ts';
import { ROOT, type Draft, type Node } from './types.ts';

/** Which completed bullets to skip over: moves should follow what is on screen. */
export type Visible = (id: string) => boolean;
const everything: Visible = () => true;

export function create(parent: string, order: string, init: Partial<Node> = {}): { id: string; draft: Draft } {
  const id = newId();
  return { id, draft: { t: 'create', id, node: blankNode(id, parent, order, init) } };
}

const orderOf = (o: Outline, id: string | undefined) => (id === undefined ? null : o.get(id)!.order);

/** Sort key after `after` (first when null). Pass the edits for the action so a full gap can be opened. */
export function orderAfter(o: Outline, parent: string, after: string | null, repairs?: Draft[]): string {
  return ordersAt(o, parent, after, 1, undefined, repairs)[0]!;
}

/** Consecutive keys for `n` nodes placed after `after`, ignoring the nodes that are being moved. */
export function ordersAt(o: Outline, parent: string, after: string | null, n: number, moving?: ReadonlySet<string>, repairs?: Draft[]): string[] {
  const all = o.children(parent);
  const kids = moving ? all.filter((k) => !moving.has(k)) : all;
  const i = after === null ? -1 : kids.indexOf(after);
  const left = orderOf(o, kids[i]);
  const right = orderOf(o, kids[i + 1]);
  if (!n) return [];
  const fits = (key: string) => key.length <= MAX_ORDER;
  const tied = left !== null && left === right;
  if (!tied) {
    const orders = ordersBetween(left, right, n);
    if (orders.every(fits)) return orders;
  }
  // A caller asking only for a key cannot separate the neighbors. Keep the
  // tie and let ids decide rather than supplying an unsyncable position.
  if (!repairs) return Array<string>(n).fill((left ?? right)!);

  // Include rows about to move so Undo has a distinct place to put them back.
  const before = i < 0 ? -1 : all.indexOf(kids[i]!);
  const afterGap = i + 1 === kids.length ? all.length : all.indexOf(kids[i + 1]!);
  let start = Math.max(0, before);
  let end = Math.min(all.length, afterGap + 1);
  while (start && orderOf(o, all[start - 1]) === left) start--;
  while (end < all.length && orderOf(o, all[end]) === right) end++;

  // The id positions are close to the original key, leaving a concurrent
  // insertion after the group on its own side of the gap.
  const next = orderOf(o, all[end]);
  const zeros = left && next?.startsWith(left) ? next.slice(left.length).match(/^0*/)![0] : '';
  let keys = tied ? all.slice(start, end).map((id) => tiedOrder(left + zeros, id)) : [];
  const between = () => ordersBetween(keys[before - start] ?? null, keys[afterGap - start] ?? null, n);
  let orders = keys.length && keys.every(fits) && (!next || keys.at(-1)! < next) ? between() : [];
  if (!orders.length || !orders.every(fits)) {
    // A valid imported key can already use all 2,000 characters. Make room
    // between shorter neighbors before queuing anything the server will reject.
    while (start && o.get(all[start - 1]!)!.order.length > MAX_ORDER / 2) start--;
    while (end < all.length && o.get(all[end]!)!.order.length > MAX_ORDER / 2) end++;
    keys = generateNKeysBetween(orderOf(o, all[start - 1]), orderOf(o, all[end]), end - start);
    orders = between();
  }
  keys.forEach((order, j) => {
    const id = all[start + j]!;
    const node = o.get(id)!;
    if (order !== node.order) repairs.push({ t: 'move', id, parent, order, repair: { order: node.order, at: node.st.move ?? 0 } });
  });
  return orders;
}

/** Whether `ids` can be placed under `parent` without ending up inside themselves. */
export function canMove(o: Outline, ids: readonly string[], parent: string): boolean {
  return ids.every((id) => !o.isInside(parent, id) && !(o.get(id)?.mirrorOf && o.isInside(parent, o.get(id)!.mirrorOf!)));
}

/** What it takes for the children of a bullet to be seen. */
export const unfold = (o: Outline, id: string): Draft[] => (o.get(id)!.collapsed ? [{ t: 'set', id, f: 'collapsed', v: false }] : []);

/** Moves bullets under one that is on screen, or under its original, and shows them there. */
function moveUnder(o: Outline, ids: readonly string[], row: string, where: 'first' | 'last'): Draft[] {
  const target = o.contentId(row);
  // A mirror can outlive its original. Moving into Trash would revive the whole list on sync.
  if (target !== row && o.isDeleted(target)) return [];
  const drafts = moveTo(o, ids, target, where === 'first' ? null : (o.children(target).at(-1) ?? null));
  return drafts.length ? [...drafts, ...unfold(o, row)] : [];
}

export function moveTo(o: Outline, ids: readonly string[], parent: string, after: string | null): Draft[] {
  if (!canMove(o, ids, parent)) return [];
  const drafts: Draft[] = [];
  const orders = ordersAt(o, parent, after, ids.length, new Set(ids), drafts);
  ids.forEach((id, i) => drafts.push({ t: 'move', id, parent, order: orders[i]! }));
  return [...drafts, ...blanksFor(o, ids.filter((id) => o.get(id)?.parent !== parent))];
}

/** Make the bullets children of the bullet above them. */
export function indent(o: Outline, ids: readonly string[], visible: Visible = everything): Draft[] {
  const first = o.get(ids[0]!);
  if (!first) return [];
  const siblings = listedChildren(o, first.parent).filter((k) => visible(k) || k === first.id);
  const above = siblings[siblings.indexOf(first.id) - 1];
  return above === undefined ? [] : moveUnder(o, ids, above, 'last');
}

/**
 * Move the bullets out one level, to just after `parentRow`, the bullet they are shown under. What is shown below them there
 * goes into the last one, so that every line stays where it is.
 */
export function outdent(o: Outline, ids: readonly string[], parentRow: string, visible: Visible = everything): Draft[] {
  const parent = o.get(parentRow);
  const last = o.get(ids.at(-1)!);
  if (!parent || !last) return [];
  const drafts = moveTo(o, ids, parent.parent, parentRow);
  // Out of a mirror or into one, that would also happen at its original, far from here. In a board or a table they would become
  // columns or rows, and what is in one already stays there.
  const isApart = isLine(o, parentRow) || [last, parent, o.get(parent.parent)].some((n) => n && n.view !== 'list');
  if (!drafts.length || last.parent !== parentRow || last.mirrorOf || isApart) return drafts;
  const siblings = listedChildren(o, last.parent);
  const below = siblings.slice(siblings.indexOf(last.id) + 1).filter((k) => visible(k) && canMove(o, [k], last.id));
  return below.length ? [...drafts, ...moveUnder(o, below, last.id, 'last')] : drafts;
}

/**
 * Move a run of siblings one place up or down. At the end of their list they
 * hop to the neighbouring list of the bullet they are shown under.
 */
export function shift(
  o: Outline, ids: readonly string[], dir: -1 | 1, parentRow: string | null, visible: Visible = everything,
): Draft[] {
  const edge = o.get(dir < 0 ? ids[0]! : ids.at(-1)!);
  if (!edge) return [];
  const moving = new Set(ids);
  const siblings = listedChildren(o, edge.parent).filter((k) => moving.has(k) || visible(k));
  const next = siblings[siblings.indexOf(edge.id) + dir];
  if (next !== undefined) {
    // Moving across days would change the stored order without moving the moments on screen.
    if (isMoments(o, edge.parent) && o.get(edge.parent)?.view === 'list') {
      const day = momentDay(o.content(next) ?? o.get(next)!);
      if (ids.some((id) => momentDay(o.content(id) ?? o.get(id)!) !== day)) return [];
    }
    const all = o.children(edge.parent);
    return moveTo(o, ids, edge.parent, dir > 0 ? next : (all[all.indexOf(next) - 1] ?? null));
  }
  const holder = parentRow === null ? undefined : o.get(parentRow);
  if (!holder) return [];
  const uncles = listedChildren(o, holder.parent).filter((k) => visible(k) || k === holder.id);
  const uncle = uncles[uncles.indexOf(holder.id) + dir];
  return uncle === undefined ? [] : moveUnder(o, ids, uncle, dir > 0 ? 'first' : 'last');
}

/**
 * Delete bullets with everything under them. If something being deleted is
 * still mirrored elsewhere, the original moves to where that mirror was, so
 * the other place keeps its content. With `isSwap`, something else takes the place of a cell.
 */
export function remove(o: Outline, ids: readonly string[], isSwap = false): Draft[] {
  return isSwap ? removeAll(o, ids) : [...removeAll(o, ids), ...blanksFor(o, ids, ids)];
}

function removeAll(o: Outline, ids: readonly string[]): Draft[] {
  const drafts: Draft[] = [];
  const now = Date.now();
  const going = (id: string) => ids.some((top) => o.isInside(id, top));
  const rescued = new Set<string>();
  for (const id of ids) {
    for (const node of [o.get(id)!, ...o.walk(id)]) {
      if ([...rescued].some((r) => o.isInside(node.id, r))) continue;
      const heir = o.mirrorsOf(node.id).find((m) => !going(m));
      if (heir === undefined) continue;
      drafts.push(...takePlaceOf(o, node, heir, now));
      rescued.add(node.id);
    }
    if (!rescued.has(id)) drafts.push({ t: 'set', id, f: 'deleted', v: now });
  }
  return drafts;
}

// ---- tables ---------------------------------------------------------------------
// The bullets in a table are its rows. The text of a row is its first cell, and the bullets in it are the others, by their order.

export const blankCell = (): Tree => ({ text: '', children: [] });

/** Whether what is in this bullet are the cells of a row, here or where it is mirrored. */
const isLine = (o: Outline, id: string) => [id, ...o.mirrorsOf(id)].some((m) => o.get(o.get(m)?.parent ?? ROOT)?.view === 'table');

/** A blank cell in the place of each one that leaves its row, or those behind it would move into another column. Not in a row that is `going` itself. */
function blanksFor(o: Outline, ids: readonly string[], going: readonly string[] = []): Draft[] {
  return ids.flatMap((id) => {
    // One that is only just being made was in no row.
    const parent = o.get(id)?.parent;
    if (parent === undefined || !isLine(o, parent) || going.some((top) => o.isInside(parent, top))) return [];
    const cells = o.children(parent);
    const isLast = cells.slice(cells.indexOf(id) + 1).every((c) => ids.includes(c));
    if (isLast) return [];
    const drafts: Draft[] = [];
    const order = orderAfter(o, parent, id, drafts);
    // Devices clearing the same cell make the same blank. After Undo or Restore the old blank belongs to the earlier edit.
    const first = replacementId(parent, id);
    let blank = first;
    for (let n = 2; o.get(blank) || o.isPurged(blank); n++) blank = first + '_' + n;
    drafts.push({ t: 'create', id: blank, node: blankNode(blank, parent, order) });
    return drafts;
  });
}

/** The cell in this column of a row, where 0 is the row itself. If it is not there yet, it is made, with the blank ones before it. */
export function cellAt(o: Outline, line: string, column: number): { drafts: Draft[]; id: string } {
  const row = o.contentId(line);
  const cells = o.children(row);
  const id = column ? cells[column - 1] : line;
  if (id !== undefined) return { drafts: [], id };
  const { drafts, ids } = insertTrees(o, Array.from({ length: column - cells.length }, blankCell), row, cells.at(-1) ?? null);
  return { drafts, id: ids.at(-1)! };
}

/** The rows of a table by what they show, each once, without the table itself. */
const linesOf = (o: Outline, table: string) =>
  [...new Set(o.children(table).map((id) => o.contentId(id)))].filter((id) => !o.isInside(table, id));

/** A new column at this place, 1 or more. The cell in the header is always made: it says that the column is there. */
export function addColumn(o: Outline, table: string, column: number): Draft[] {
  return linesOf(o, table).flatMap((line, i) => {
    const cells = o.children(line);
    if (cells.length >= column) return insertTrees(o, [blankCell()], line, cells[column - 2] ?? null).drafts;
    return i ? [] : cellAt(o, line, column).drafts;
  });
}

/** The first column has the rows themselves, and stays. */
export const removeColumn = (o: Outline, table: string, column: number): Draft[] =>
  removeAll(o, linesOf(o, table).flatMap((line) => o.children(line)[column - 1] ?? []));

/** A column and the one after it change places. A row that has only the first of them gets a blank cell in front of it. */
export const swapColumns = (o: Outline, table: string, column: number): Draft[] =>
  linesOf(o, table).flatMap((line) => {
    const cells = o.children(line);
    const [cell, next] = cells.slice(column - 1);
    const before = cells[column - 2] ?? null;
    return next ? moveTo(o, [next], line, before) : cell ? insertTrees(o, [blankCell()], line, before).drafts : [];
  });

/** Puts a bullet where one of its mirrors is, so that it lives on there. */
function takePlaceOf(o: Outline, node: Node, mirror: string, now: number): Draft[] {
  const place = o.get(mirror)!;
  const drafts: Draft[] = [
    { t: 'set', id: mirror, f: 'deleted', v: now },
    { t: 'move', id: node.id, parent: place.parent, order: place.order },
  ];
  if (node.deleted !== null) drafts.push({ t: 'set', id: node.id, f: 'deleted', v: null });
  if (node.collapsed !== place.collapsed) drafts.push({ t: 'set', id: node.id, f: 'collapsed', v: place.collapsed });
  return drafts;
}

export function restore(o: Outline, id: string): Draft[] {
  const node = o.get(id);
  if (!node) return [];
  const back: Draft = { t: 'set', id, f: 'deleted', v: null };
  if (node.parent === ROOT || (o.get(node.parent) && !o.isDeleted(node.parent))) return [back];
  // It moves while it is deleted itself, also when only the list around it was. Undoing this would otherwise put a
  // bullet that is not deleted into a list that is, which looks like new work there and revives the list.
  const drafts: Draft[] = [];
  const order = orderAfter(o, ROOT, null, drafts);
  drafts.push({ t: 'move', id, parent: ROOT, order }, back);
  return node.deleted === null ? [{ t: 'set', id, f: 'deleted', v: Date.now() }, ...drafts] : drafts;
}

/**
 * Remove a deleted subtree for good. Bullets that had been deleted from it
 * earlier are separate entries in the trash, and stay there; those that still
 * show elsewhere through a mirror move there. Children go first; the server
 * refuses to orphan anything.
 */
export function purge(o: Outline, id: string): Draft[] {
  const drafts: Draft[] = o.deletedInside(id).map((x) => ({ t: 'move', id: x, parent: ROOT, order: o.get(x)!.order }));
  const all: string[] = [];
  const rescued: string[] = [];
  for (const node of [o.get(id)!, ...o.walk(id)]) {
    if (rescued.some((r) => o.isInside(node.id, r))) continue;
    const heir = o.mirrorsOf(node.id)[0];
    if (heir === undefined) all.push(node.id);
    else {
      drafts.push(...takePlaceOf(o, node, heir, Date.now()));
      rescued.push(node.id);
    }
  }
  return drafts.concat(all.reverse().map((x) => ({ t: 'purge', id: x })));
}

export function toggleDone(o: Outline, ids: readonly string[], now = new Date()): Draft[] {
  const targets = [...new Set(ids.map((id) => o.contentId(id)))];
  return setDone(o, targets, targets.some((id) => o.get(id)?.done === null), now);
}

/**
 * Completing something that repeats moves it to its next date, with everything inside open again, and adds a line to its
 * log. Reopening it on the same day puts it back on today. `at` is when it happens, if `now` is only what the clock on
 * the wall says there.
 */
export function setDone(o: Outline, ids: readonly string[], done: boolean, now = new Date(), at = now.getTime()): Draft[] {
  const again = new Map<string, Draft[]>();
  for (const id of ids) {
    const node = o.get(id);
    if (!node || node.done !== null) continue;
    const due = dueIn(node);
    if (!due?.repeat) continue;
    const next = done ? nextDue(due.date, due.repeat, now)
      : finishedOn(node, now) ? moveDue(joinDue(due.date, due.repeat), joinDue(formatDate(now), splitDue(due.date).time)) : null;
    if (!next) continue;
    const log = logOf(o, id);
    const inside = done ? [...o.walk(id)].filter((n) => n.done !== null && !(log && o.isInside(n.id, log))) : [];
    again.set(id, [
      ...toNext(node, next, !done), { t: 'set', id, f: 'lastDone', v: done ? at : null }, ...inside.map((n): Draft => ({ t: 'set', id: n.id, f: 'done', v: null })),
      ...(log ? writeLog(o, log, formatDate(now), done) : []),
    ]);
  }
  return ids.flatMap((id): Draft[] => {
    const node = o.get(id);
    if (!node || again.has(id)) return again.get(id) ?? [];
    // Completed together with something around it that repeats: it is open again, for the next time.
    if (done && [...again.keys()].some((outer) => o.isInside(id, outer))) return [];
    return (node.done !== null) === done ? [] : [{ t: 'set', id, f: 'done', v: done ? at : null }];
  });
}

/** The bullet with a name directly inside another one, or the original of a mirror there. */
export const insideNamed = (o: Outline, id: string, name: string): string | undefined =>
  o.children(id).map((k) => o.contentId(k)).find((k) => fold(titleOf(o.get(k)?.text ?? '').replace(/:$/, '')) === fold(name));

/** What repeats writes there when it was done. */
export const logOf = (o: Outline, id: string) => insideNamed(o, id, 'Log');

/**
 * Adds the line of a day to a log, with the newest on top: the question is mostly when it was done last. The date is only
 * words, or that line would be due itself. Taken back, the line stays when something was written behind the date.
 */
function writeLog(o: Outline, log: string, day: string, done: boolean): Draft[] {
  const id = lineId(log, day);
  const line = o.get(id);
  const text = dayInWords(day);
  if (!line) {
    const drafts: Draft[] = [];
    if (done) drafts.push({ t: 'create', id, node: blankNode(id, log, orderAfter(o, log, null, drafts), { text }) });
    return drafts;
  }
  if (done) return line.deleted === null ? [] : [{ t: 'set', id, f: 'deleted', v: null }];
  return isBlank({ ...line, text: line.text.replace(text, '') }) && !o.children(id).length ? remove(o, [id]) : [];
}

/** "Done" on the notification of a reminder, which can arrive much later: nothing, if the bullet has moved on since. */
export function finishReminder(o: Outline, { id, at }: Pick<Reminder, 'id' | 'at'>, now?: Date, time?: number): Draft[] {
  const node = o.get(id);
  return node && !o.isDeleted(id) && remindersIn(node).some((r) => r.at === at) ? setDone(o, [id], true, now, time) : [];
}

/** When it was finished, if that was on the same day as `now`. Something that repeats is open again by then. */
export function finishedOn(node: Node, now: Date): number | null {
  const at = Math.max(node.done ?? 0, node.lastDone ?? 0);
  return at && at >= new Date(now).setHours(0, 0, 0, 0) ? at : null;
}

type Words = Pick<Node, 'text' | 'note'>;

/** By when it has to be finished is a line of its own in the note, "Deadline @2026-12-25", without a time. */
export function isDeadline(node: Words, due: Due): boolean {
  return due.field === 'note' && !due.repeat && due.date.length === 10 &&
    /^ *(?:\n|$)/.test(node.note.slice(due.end)) && /(?:^|\n)Deadline $/.test(node.note.slice(0, due.start));
}

export const deadlineIn = ({ note }: Pick<Node, 'note'>): Due | undefined =>
  note.includes('Deadline @') ? duesIn({ text: '', note }).find((due) => isDeadline({ text: '', note }, due)) : undefined;

/** The note with another deadline, or (null) without one. */
export function withDeadline(note: string, day: string | null): string {
  const now = deadlineIn({ note });
  if (!now) return day ? `${note && `${note}\n`}Deadline @${day}` : note;
  if (day) return `${note.slice(0, now.start)}@${day}${note.slice(now.end)}`;
  // The line goes with one of the line breaks around it.
  const start = note.lastIndexOf('\n', now.start);
  const below = note.slice(now.end).replace(/^ *\n?/, '');
  return start < 0 ? below : note.slice(0, start) + (below && `\n${below}`);
}

/** New words for a note, with the deadline it had: below or above the same lines. With a date below it, it stays above that. */
export function keepDeadline(words: string, note: string): string {
  const deadline = deadlineIn({ note });
  if (!deadline || deadlineIn({ note: words })) return words;
  return putDeadline(words, note, deadline);
}

function putDeadline(words: string, note: string, deadline: Due) {
  const line = `Deadline @${deadline.date}`;
  const above = note.slice(0, deadline.start - 'Deadline '.length);
  const below = note.slice(deadline.end).replace(/^ *\n?/, '');
  if (below && `${words}\n`.startsWith(above)) return [above + line, words.slice(above.length)].filter(Boolean).join('\n');
  if (below && `\n${words}`.endsWith(`\n${below}`)) return `${words.slice(0, words.length - below.length)}${line}\n${below}`;
  const isAbove = words && !workDate({ text: '', note }) && dueIn({ text: '', note: below });
  return isAbove ? `${line}\n${words}` : [words, line].filter(Boolean).join('\n');
}

/** A note without its deadline, which is shown apart. Several of them are words like any others. */
export function bareNote(note: string): string {
  const rest = withDeadline(note, null);
  return deadlineIn({ note: rest }) ? note : rest;
}

/** A note that was shown without its deadline and the day to work on it, typed anew. */
export function withNote(node: Words, shown: string, typed: string): string {
  const [was, before, stripped] = [bareNote(node.note), bareNote(shown), bareNote(typed)];
  // Adding a date to the title doesn't reveal the date the sheet hid in the note.
  const due = was.trim() !== before.trim() ? workDate({ text: '', note: node.note }) : null;
  // Compare occurrences, since the same day can also be visible and the surrounding words and spaces can change.
  const count = (note: string) => duesIn({ text: '', note }).filter((d) => d.date === due?.date && d.repeat === due.repeat).length;
  const hidden = due && count(was) > count(before) ? due : null;
  const [original, visible, next] = [deadlineIn(node), deadlineIn({ note: shown }), deadlineIn({ note: typed })];
  // Erasing the time on another line can briefly make it identical to the hidden deadline. Keep both lines distinct.
  if (original && (visible?.date === original.date || (next?.date === original.date && shown.includes(`Deadline @${original.date}`))) &&
      withDeadline(node.note, null).trim() === shown.trim()) {
    return putDeadline(typed, node.note, original);
  }
  // Several deadline lines are edited as ordinary text, even when just one is left.
  const several = deadlineIn({ note: was }) || deadlineIn({ note: stripped });
  const plain = several ? typed : stripped;
  // One that was typed goes when it is taken out again.
  const deadline = several ? undefined : next ?? (visible ? undefined : original);
  const join = (words: string) => (deadline ? withDeadline(keepDeadline(words, node.note), deadline.date) : words);
  if (!hidden) return join(plain);
  // The day to work on it stays at the end of its line when others are written below.
  const date = `@${dueText(hidden)}`;
  const start = was.slice(0, hidden.start).trimEnd();
  const isBelow = plain.startsWith(start) && /^\s*\n\s*\S/.test(plain.slice(start.length)) && /^ *(\n|$)/.test(was.slice(hidden.end));
  const words = isBelow ? was.slice(0, hidden.start) + date + plain.slice(start.length) : withWords(was, before, plain, hidden);
  // Another date, or the word "Deadline", can get in front of it. Then it goes to the front, in a line of its own: a time
  // behind it would make a reminder of it.
  const isKept = dueText(workDate({ text: '', note: words })) === dueText(hidden) && (several || !deadlineIn({ note: words }));
  return join(isKept ? words : `${date}\n${plain}`);
}
const dueText = (due: Due | null) => due && joinDue(due.date, due.repeat);

/** The day to work on something can change without moving its deadline. */
export function workDate(node: Words) {
  const due = dueIn(node);
  return due && isDeadline(node, due) ? null : due;
}

// A deadline on its own stays in the note, even when the work date is cleared.
export function withWorkDate(node: Words, due: string | null) {
  return withDue(workDate(node) ? node : { text: node.text, note: '' }, due);
}

/** Gives a bullet another date; `due` is what goes behind the @. */
export function redate(node: Node, due: string | null): Extract<Draft, { t: 'text' }> {
  const { field, v } = withWorkDate(node, due);
  return { t: 'text', id: node.id, f: field, base: node[field], v };
}

/** To another time of what repeats, or `back` to the last one. Its deadline goes along. */
export function toNext(node: Node, next: string, back = false): Draft[] {
  const draft = redate(node, next);
  const [due, deadline] = [workDate(node), deadlineIn(node)];
  if (!due || !deadline) return [draft];
  const words = { note: node.note, [draft.f]: draft.v };
  const v = withDeadline(words.note, moveDeadline(deadline.date, joinDue(due.date, due.repeat), next, back));
  if (v === words.note) return [draft];
  return draft.f === 'note' ? [{ ...draft, v }] : [draft, { t: 'text', id: node.id, f: 'note', base: node.note, v }];
}

/** Move just the first date. Its time and the rule for the following dates stay with it. */
export function schedule(node: Node, day: string): Draft {
  const due = workDate(node);
  if (!due) return redate(node, day);
  return redate(node, moveDue(joinDue(due.date, due.repeat), joinDue(day, splitDue(due.date).time)));
}

/** To the day after the one it is for, or after today when that is past or there is none. Only this time, if it repeats. */
export function postpone(node: Node, now = new Date()): Draft {
  const due = workDate(node);
  const { day } = splitDue(due?.date ?? '');
  const today = formatDate(now);
  const next = formatDate(addDays(parseDate(day > today ? day : today), 1));
  return schedule(node, next);
}

/** Collapse or expand a bullet and everything under it. */
export function setCollapsedDeep(o: Outline, id: string, collapsed: boolean): Draft[] {
  const nodes = [...(id === ROOT ? [] : [o.get(id)!]), ...o.walk(o.contentId(id))];
  return nodes
    .filter((n) => n.collapsed !== collapsed && o.children(o.contentId(n.id)).length > 0)
    .map((n) => ({ t: 'set', id: n.id, f: 'collapsed', v: collapsed }));
}

export interface Tree extends Partial<Omit<Node, 'id' | 'parent' | 'order' | 'seq' | 'st' | 'purged'>> {
  children: Tree[];
  /** Id in the file this came from, so that mirrors and links between imported bullets keep working. */
  ref?: string;
  mirrorRef?: string;
}

/** Insert a tree of new bullets. Returns the ids of its top level. */
export function insertTrees(
  o: Outline, trees: Tree[], parent: string, after: string | null,
): { drafts: Draft[]; ids: string[] } {
  return finish(preparingTrees(o, trees, parent, after));
}

/** Build one edit in pieces, without changing the outline between pauses. */
export function* preparingTrees(
  o: Outline, trees: Tree[], parent: string, after: string | null, progress?: (prepared: number, total: number) => void,
): Steps<{ drafts: Draft[]; ids: string[] }> {
  const drafts: Draft[] = [];
  // One time for all, or lists by time would show them in another order.
  const now = Date.now();
  // A link or mirror can point ahead to a bullet anywhere else in the file.
  const renamed = new Map<string, string>();
  const lists = [trees];
  let total = 0;
  for (const list of lists) {
    for (const t of list) {
      if (t.ref && !renamed.has(t.ref)) renamed.set(t.ref, newId());
      if (t.children.length) lists.push(t.children);
      if (++total % STEP === 0) yield;
    }
  }

  // Walk in file order. Make one key at a time even when all the bullets are siblings.
  const roots: Node[] = [];
  const used = new Set<string>();
  const siblings = (list: Tree[], under: string) => ({ items: list.values(), under, previous: null as string | null });
  const stack = [siblings(trees, parent)];
  while (stack.length) {
    const group = stack.at(-1)!;
    const next = group.items.next();
    if (next.done) {
      stack.pop();
      continue;
    }
    // A tree too deep to display or export could leave Home unusable even after a restart.
    // Allow the top bullet (the file name for an import) and 200 levels below it.
    if (stack.length > 201) throw new Error('This outline is nested too deeply. Split it into parts with at most 200 levels each.');
    const { children, ref, mirrorRef, ...init } = next.value;
    // A repeated reference still names the first bullet. Keep every occurrence as its own bullet.
    const id = ref && !used.has(ref) ? renamed.get(ref)! : newId();
    if (ref) used.add(ref);
    const source = mirrorRef && renamed.get(mirrorRef);
    const order = stack.length === 1 ? '' : orderBetween(group.previous, null);
    group.previous = order;
    const node = blankNode(id, group.under, order, { created: now, updated: now, ...init });
    if (stack.length === 1) roots.push(node);
    if (renamed.size) {
      node.text = relink(node.text, renamed);
      node.note = relink(node.note, renamed);
    }
    if (source) Object.assign(node, { mirrorOf: source, text: '', note: '' });
    drafts.push({ t: 'create', id, node });
    if (children.length) stack.push(siblings(children, id));
    if (drafts.length % STEP === 0 && drafts.length < total) {
      progress?.(drafts.length, total);
      yield;
    }
  }
  progress?.(total, total);
  // A sync may have changed the neighbours while we were preparing the import.
  const repairs: Draft[] = [];
  const orders = ordersAt(o, parent, after, roots.length, undefined, repairs);
  roots.forEach((node, i) => { node.order = orders[i]!; });
  return { drafts: repairs.length ? repairs.concat(drafts) : drafts, ids: roots.map((node) => node.id) };
}

/**
 * What was cut `at` that time goes to another place. They are the same bullets, so links and mirrors still lead to them. One that lives
 * on where a mirror of it was (see `remove`) comes back too. Null when that can't be: one was brought back already, would go into
 * itself, or is `edited` in the same step.
 */
export function bringBack(o: Outline, trees: Tree[], parent: string, after: string | null, at: number, edited?: string): { drafts: Draft[]; ids: string[] } | null {
  const drafts: Draft[] = [];
  const trash = o.trash(true);
  /** With an order it comes from somewhere else, and without one it is in its place already. */
  const bring = ({ ref, children }: Tree, to: string, order: string | null): boolean => {
    const id = ref!;
    const node = o.get(id);
    if (!node || o.contentId(id) === edited) return false;
    if (order) {
      const left = node.deleted ? node : !o.isDeleted(id) && trash.find((n) => n.mirrorOf === id && n.parent === node.parent && n.order === node.order);
      if (!left || left.deleted !== at || !canMove(o, [id], parent)) return false;
      // It moves while it is still deleted, see `restore`.
      drafts.push({ t: 'move', id, parent: to, order }, { t: 'set', id: left.id, f: 'deleted', v: null });
    }
    const own = children.map((child) => o.get(child.ref!)).map((n) => (n?.parent === id ? n.order : null));
    let last: string | null = null;
    return children.every((child, i) => {
      const next = own.slice(i).find(Boolean) ?? null;
      if (last && next && last >= next) return false;
      last = own[i] ?? orderBetween(last, next);
      return bring(child, id, own[i] ? null : last);
    });
  };
  const orders = ordersAt(o, parent, after, trees.length, undefined, drafts);
  const ids = trees.map((tree, i) => {
    if (tree.ref) return bring(tree, parent, orders[i]!) ? tree.ref : null;
    const { children: _, ...init } = tree;
    const { id, draft } = create(parent, orders[i]!, init);
    drafts.push(draft);
    return id;
  });
  return ids.includes(null) ? null : { drafts, ids: ids as string[] };
}

/** Copy of a bullet with everything under it, ready for insertTrees. */
export function toTree(o: Outline, id: string): Tree {
  const { id: _i, parent: _p, order: _o, seq: _s, st: _st, ...rest } = o.get(id)!;
  return { ...rest, files: rest.files.map((f) => ({ ...f, id: newId() })), children: o.children(id).map((k) => toTree(o, k)) };
}

export function mirror(o: Outline, id: string, parent: string, after: string | null): { drafts: Draft[]; id: string } {
  const drafts: Draft[] = [];
  const made = create(parent, orderAfter(o, parent, after, drafts), { mirrorOf: o.contentId(id), collapsed: true });
  return { drafts: [...drafts, made.draft], id: made.id };
}
