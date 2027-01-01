import { flushSync } from 'react-dom';
import {
  addColumn, blankCell, bringBack, canMove, cellAt, childKey, create, datesWritten, describeDate, dueIn, hiddenFrom, indent, insertTrees, isBlank, isWithin, moveTo, NOTES, oneLine, orderAfter, outdent, remove, removeColumn, restore, ROOT, shift, swapColumns,
  toggleDone, toList, toText, toTree, unfold, type Draft, type FileRef, type Kind, type Priority, type Row, type TableRow, type TextField, type Tree, type ViewMode,
} from '@swanflowy/core';
import { openBullet, reveal } from '../address.ts';
import { outline } from '../data/engine.ts';
import { chooseFiles, storeFile } from '../data/files.ts';
import { caretNow, focusLater, isCard, isTitle, linger, live, outermost, placeOf, run, visible, widthOf, type FocusTarget, type Place } from '../screen.ts';
import { fail, redraw, say, toast, ui, UNSELECTED } from '../ui.ts';
import { unfolded } from './motion.ts';
import { nameOf } from './names.ts';
import { beyond } from './spot.ts';

const nodeOf = (row: Row) => outline.get(row.cid)!;
const newRowFocus = (id: string, near: Row | null) => ({ id, key: near ? childKey(near, id) : id, at: 0 });
/** A mirror whose original is in the trash shows it, but must not be edited. */
export const isBroken = (row: Row) => row.id !== row.cid && outline.isDeleted(row.cid);

/** The real parent and position of a row; for the page title, the inside of the opened bullet. */
const parentId = (row: Row) => outline.get(row.id)!.parent;

const lastVisible = (cid: string) => outline.children(cid).filter(visible()).at(-1);

export function addChild(row: Row | null, cid: string, where: 'first' | 'last', before: Draft[] = []) {
  const after = where === 'first' ? null : (outline.children(cid).at(-1) ?? null);
  const drafts = [...before];
  const made = create(cid, orderAfter(outline, cid, after, drafts));
  drafts.push(made.draft);
  if (row && !isTitle(row)) drafts.push(...unfold(outline, row.id));
  run(drafts, newRowFocus(made.id, row && isTitle(row) ? null : row));
}

/** Enter: split the bullet at the caret, or start a new one. `text` is what is left of it when some was selected. */
export function enter(row: Row, offset: number, text: string) {
  const node = nodeOf(row);
  const becomes = (v: string): Draft[] => (v === node.text ? [] : [{ t: 'text', id: row.cid, f: 'text', base: node.text, v }]);
  if (isTitle(row)) {
    const rows = live.layout.tables.get('');
    return rows?.length ? goToCell(rows, 0, 0) : addChild(row, row.cid, 'first', becomes(text));
  }

  if (node.kind === 'code' && !(offset === text.length && text.endsWith('\n'))) {
    // Code can have several lines; an empty last line ends it.
    run(becomes(`${text.slice(0, offset)}\n${text.slice(offset)}`), { id: row.id, key: row.key, at: offset + 1 });
    return;
  }
  const place = placeOf(row);
  if (place) return enterBelow(place);
  const isEmpty = isBlank(node) && row.id === row.cid && !row.hasChildren;
  if (isEmpty && node.kind !== 'bullet') {
    run([{ t: 'set', id: row.cid, f: 'kind', v: 'bullet' }]);
    return;
  }
  if (isEmpty && row.parent?.view === 'list' && !isCard(row) && lastVisible(parentId(row)) === row.id) return void outdentRows([row]);

  const kind: Kind = node.kind === 'todo' ? 'todo' : 'bullet';
  // A numbered list goes on with the next number, until there is nothing behind one.
  // shortcut: the numbers are plain text, so those below stay as they are. Count them when drawing if that is missed.
  const [number, n] = (node.kind === kind && text.match(/^(\d{1,3})\. /)) || ['', ''];
  if (number && !text.slice(number.length).trim()) return void run(becomes(''), { id: row.id, key: row.key, at: 0 });
  const parent = parentId(row);
  const repairs: Draft[] = [];
  if (offset === 0 && text) {
    const siblings = outline.children(parent);
    const made = create(parent, orderAfter(outline, parent, siblings[siblings.indexOf(row.id) - 1] ?? null, repairs), { kind });
    run([...becomes(text), ...repairs, made.draft], { id: row.id, key: row.key, at: 0 });
    return;
  }
  const isCode = node.kind === 'code';
  const rest = isCode ? '' : text.slice(offset);
  const inside = row.open && row.view === 'list' && !isCard(row);
  const next = !inside && number && offset >= number.length ? `${Number(n) + 1}. ` : '';
  const made = inside
    ? create(row.cid, orderAfter(outline, row.cid, null, repairs), { text: rest, kind })
    : create(parent, orderAfter(outline, parent, row.id, repairs), { text: next + rest, kind });
  run([...becomes(isCode ? text.slice(0, offset).replace(/\n$/, '') : text.slice(0, offset)), ...repairs, made.draft], { ...newRowFocus(made.id, inside ? row : row.parent), at: next.length });
}

/** Backspace at the start: join with the bullet above. Returns false when that would lose something. With `forward` it is Delete at the end of that one. */
export function joinUp(row: Row, above: Row | undefined, forward = false): boolean {
  const node = nodeOf(row);
  if (isTitle(row)) return false;
  if (!forward && node.kind !== 'bullet' && !isBroken(row)) {
    const plain: Draft[] = [{ t: 'set', id: row.cid, f: 'kind', v: 'bullet' }];
    // Without its box it would only look crossed out.
    if (node.kind === 'todo' && node.done !== null) plain.push({ t: 'set', id: row.cid, f: 'done', v: null });
    return run(plain, { id: row.id, key: row.key, at: 0 });
  }
  const place = placeOf(row);
  if (place) return isBlank(node) && leaveCell(row, place, above);
  const bare = isBlank(node) && !outline.children(row.cid).length;
  if (bare || row.id !== row.cid) {
    if (row.id !== row.cid && node.text) return false; // a mirror is removed through the menu, not by accident
    if (!above) return false;
    return run(remove(outline, [row.id]), { id: above.id, key: above.key, at: 'end' });
  }
  if (!above || isTitle(above) || above.id !== above.cid || placeOf(above)) return false;
  if (outline.mirrorsOf(row.cid).length) return false; // it would be empty in the other places
  const target = nodeOf(above);
  const isSibling = parentId(above) === parentId(row);
  if (isCard(row) && !isSibling) return false; // the title of a column is not part of its cards
  if (isBlank(target) && isSibling && !outline.children(above.cid).length) {
    return run(remove(outline, [above.id]), { id: row.id, key: row.key, at: 0 });
  }
  const kids = outline.children(row.cid);
  if (kids.length && !(isSibling && !outline.children(above.cid).length)) return false;
  const drafts: Draft[] = [{ t: 'text', id: above.cid, f: 'text', base: target.text, v: target.text + (target.kind === 'code' ? node.text : oneLine(node.text)) }];
  if (node.note) drafts.push({ t: 'text', id: above.cid, f: 'note', base: target.note, v: [target.note, node.note].filter(Boolean).join('\n') });
  for (const file of node.files) drafts.push({ t: 'file+', id: above.cid, file });
  // A mirror of the one above can't go into it.
  if (!canMove(outline, kids, above.cid)) return false;
  drafts.push(...moveTo(outline, kids, above.cid, null));
  if (kids.length && node.collapsed !== target.collapsed) drafts.push({ t: 'set', id: above.id, f: 'collapsed', v: node.collapsed });
  drafts.push({ t: 'text', id: row.cid, f: 'text', base: node.text, v: '' });
  // `remove` would still see what has just moved, and take that to where it is mirrored.
  drafts.push(...(kids.length ? [{ t: 'set', id: row.id, f: 'deleted', v: Date.now() } as const] : remove(outline, [row.id])));
  return run(drafts, { id: above.id, key: above.key, at: target.text.length });
}

// ---- in a table ---------------------------------------------------------------------------
// Nothing in it goes in or out, and nothing is split or joined: the keys go from cell to cell.

const rowOfBlanks = (columns: number): Tree => ({ ...blankCell(), children: Array.from({ length: columns }, blankCell) });
const isBlankRow = ({ row, cells }: TableRow) => [row, ...cells].every((r) => r.id === r.cid && isBlank(nodeOf(r)) && (r === row || !r.hasChildren));

/** Puts the caret in a cell, which is made when there is none yet. Below the last row, that makes a row. */
export function goToCell(rows: TableRow[], at: number, column: number) {
  const line = rows[at]?.row;
  // A mirror inside of its own original has no cells here.
  if (line?.loop) column = 0;
  if (line) {
    const { drafts, id } = cellAt(outline, line.id, column);
    const focus: FocusTarget = { id, key: column ? childKey(line, id) : line.key, at: 'end' };
    if (!run(drafts, focus)) focusLater(focus);
    return;
  }
  const last = rows.at(-1)!.row;
  const { drafts } = insertTrees(outline, [rowOfBlanks(column)], parentId(last), last.id);
  run(drafts, { id: drafts.findLast((d) => d.t === 'create')!.id, at: 0 });
}

/** Enter goes down. In an empty row at the end it ends the table, as it does with a list. */
function enterBelow({ rows, at, column }: Place) {
  const line = rows[at]!;
  const table = line.row.parent;
  if (!table || !at || at < rows.length - 1 || !isBlankRow(line)) return goToCell(rows, at + 1, column);
  run([...remove(outline, ids(line.cells)), ...moveTo(outline, [line.row.id], parentId(table), table.id)], newRowFocus(line.row.id, table.parent));
}

/** To the cell before or after this one, from the end of a row to the next. */
function stepCell({ rows, at, column }: Place, dir: -1 | 1) {
  const width = widthOf(rows);
  const next = rows[at]!.row.loop && dir > 0 ? (at + 1) * width : at * width + column + dir;
  if (next < 0) return;
  const to = Math.floor(next / width);
  // Going back, there is no need for the cells that a row does not have.
  goToCell(rows, to, dir < 0 ? Math.min(next % width, rows[to]!.cells.length) : next % width);
}

/** Backspace in an empty cell. Only an empty row goes away by that. */
function leaveCell(row: Row, place: Place, above: Row | undefined): boolean {
  const { rows, at, column } = place;
  if (above && at && !column && isBlankRow(rows[at]!)) return run(remove(outline, [row.id]), { id: above.id, key: above.key, at: 'end' });
  stepCell(place, -1);
  return true;
}

/** Tab, and the buttons for it on a phone. Whole rows that are selected stay where they are. */
function tabInTable(rows: Row[], dir: -1 | 1): boolean {
  const place = placeOf(rows[0]!);
  if (place && !ui.get().selection) stepCell(place, dir);
  return place !== null;
}

/** For what is done with a whole row, whichever of its cells the caret is in. */
const wholeRows = (rows: Row[]) => [...new Set(rows.map((r) => (placeOf(r)?.column ? r.parent! : r)))];

/** An empty row below this one. */
export function insertRow({ rows, at }: Place) {
  const { row } = rows[at]!;
  const { drafts, ids: [made] } = insertTrees(outline, [blankCell()], parentId(row), row.id);
  run(drafts, newRowFocus(made!, row.parent));
}

/** A column to the right of this one, or at the end. */
export function insertColumn(rows: TableRow[], column = widthOf(rows)) {
  const header = rows[0]!.row;
  const drafts = addColumn(outline, parentId(header), column);
  const made = drafts.findLast((d) => d.t === 'create' && d.node.parent === header.cid);
  run(drafts, made && { id: made.id, key: childKey(header, made.id), at: 0 });
}

export function moveColumn(row: Row, dir: -1 | 1) {
  const { rows, column } = placeOf(row)!;
  run(swapColumns(outline, parentId(rows[0]!.row), dir < 0 ? column - 1 : column), { id: row.id, key: row.key, at: 'end' });
  say(dir < 0 ? 'Moved left' : 'Moved right');
}

export function deleteColumn(row: Row) {
  const { rows, at, column } = placeOf(row)!;
  const line = rows[at]!;
  const drafts = removeColumn(outline, parentId(line.row), column);
  // Also in the completed rows that are not shown now.
  const isEmpty = drafts.every((d) => !(d.t === 'set' && d.f === 'deleted') || (isBlank(outline.content(d.id)!) && !outline.children(outline.contentId(d.id)).length));
  const before = [line.row, ...line.cells][column - 1]!;
  if (run(drafts, { id: before.id, key: before.key, at: 'end' }) && !isEmpty) toast('Deleted a column', { label: 'Undo', run: undo });
}

// ---- actions on one or more rows --------------------------------------------------------
// Indenting, moving up and down, and duplicating are for siblings. The others also get rows from all over the page.
// The title of the page can come in here as well. What it cannot do is refused here, and not by everyone who asks.

const ids = (rows: Row[]) => rows.map((r) => r.id);
const keepFocus = (rows: Row[]) => {
  const { editing, selection } = ui.get();
  const { id, key } = rows[0]!;
  // Nothing is drawn yet, so the caret is still where it was.
  if (editing && !selection) focusLater(caretNow() ?? { id, key, field: editing.field });
};

export function indentRows(rows: Row[]) {
  if (rows.some(isTitle) || tabInTable(rows, 1)) return;
  if (!run(indent(outline, ids(rows), visible()))) return;
  keepFocus(rows);
  say(`Moved into ${nameOf(parentId(rows[0]!))}`);
}

export function outdentRows(rows: Row[]) {
  if (tabInTable(rows, -1)) return;
  const parent = rows[0]!.parent;
  if (!parent) return;
  if (!run(outdent(outline, ids(rows), parent.id, visible()))) return;
  keepFocus(rows);
  say('Moved out');
}

export function shiftRows(selected: Row[], dir: -1 | 1) {
  if (selected.some(isTitle)) return;
  const rows = wholeRows(selected);
  const from = parentId(rows[0]!);
  // At the end of a table there is no next one.
  if (!run(shift(outline, ids(rows), dir, placeOf(rows[0]!) ? null : (rows[0]!.parent?.id ?? null), visible()))) return;
  keepFocus(selected);
  // At the end of a list, or of a column, it goes on in the next one.
  const to = parentId(rows[0]!);
  say(to !== from ? `Moved to ${nameOf(to)}` : dir < 0 ? 'Moved up' : 'Moved down');
}

export function toggleDoneRows(rows: Row[]) {
  const real = rows.filter((r) => r.cid !== ROOT);
  // With one open among them, all are completed. Otherwise they are opened again.
  const open = real.filter((r) => nodeOf(r).done === null);
  if (open.length && !ui.get().showDone) {
    for (const r of open) linger.add(r.cid);
    setTimeout(() => {
      for (const r of open) linger.delete(r.cid);
      redraw();
    }, 1400);
  }
  if (!run(toggleDone(outline, ids(real)))) return;
  ui.set({ picked: null });
  if (!open.length) return say('Reopened');
  navigator.vibrate?.(12);
  // What repeats is still open, with its next date.
  const again = open.map(nodeOf).find((n) => n.done === null && dueIn(n)?.repeat);
  if (again) toast(`Done. Next: ${describeDate(dueIn(again)!.date)}`, { label: 'Undo', run: undo });
  else if (ui.get().page !== 'outline') toast('Completed', { label: 'Undo', run: undo });
  else say('Completed');
}

export function removeRows(selected: Row[], focus?: Row, at: 'end' | 0 = 'end') {
  if (selected.some(isTitle)) return;
  const rows = outermost(selected);
  // At the top of Notes, keep typing in the next bullet without renaming the page.
  if (focus && isTitle(focus) && focus.cid === NOTES) {
    focus = beyond(document, rows.at(-1)!, 1);
    at = 0;
  }
  const count = rows.reduce((n, r) => n + 1 + (r.id === r.cid ? [...outline.walk(r.id)].length : 0), 0);
  const drafts = remove(outline, ids(rows));
  // The caret stays in a cell that is blank now.
  const blank = drafts.find((d) => d.t === 'create')?.id;
  run(drafts, focus && (blank ? { id: blank, at: 0 } : { id: focus.id, key: focus.key, at }));
  if (!focus) ui.set(UNSELECTED);
  // An empty bullet is no loss.
  if (count > 1 || rows.some(({ cid }) => !isBlank(outline.get(cid)!))) toast(count > 1 ? `Deleted ${count} bullets` : 'Deleted', { label: 'Undo', run: undo });
}

/** Then writing goes on in the bullet above, or else in what comes next. */
export function removeSelected(rows: Row[]) {
  const above = beyond(document, rows[0]!, -1);
  removeRows(rows, above ?? beyond(document, rows.at(-1)!, 1), above ? 'end' : 0);
}

/** What was cut `at` that time is brought back, unless its words are edited in the same step. */
function tryInsert(trees: Tree[], parent: string, after: string | null, at = 0, edited?: string) {
  try {
    return (at && bringBack(outline, trees, parent, after, at, edited)) || insertTrees(outline, trees, parent, after);
  } catch (error) {
    fail(error);
  }
}

export function duplicateRows(selected: Row[]) {
  if (selected.some(isTitle)) return;
  const rows = outermost(wholeRows(selected));
  const last = rows.at(-1)!;
  const inserted = tryInsert(rows.map((r) => toTree(outline, r.id)), parentId(last), last.id);
  if (!inserted) return;
  const { drafts, ids: made } = inserted;
  run(drafts, newRowFocus(made[0]!, last.parent));
  ui.set(UNSELECTED);
}

export function toggleCollapsed(row: Row, open = !row.open) {
  // What is in a cell is seen when it is opened.
  if (isTitle(row) || placeOf(row)) return;
  if (live.search) {
    if (open) live.search.expanded.add(row.key);
    else live.search.expanded.delete(row.key);
    redraw();
    return say(open ? 'Expanded' : 'Collapsed');
  }
  const collapsed = outline.get(row.id)!.collapsed;
  if (!row.hasChildren || collapsed !== open) return;
  outline.run([{ t: 'set', id: row.id, f: 'collapsed', v: !open }], { undo: false });
  say(open ? 'Expanded' : 'Collapsed');
  if (open) unfolded(row);
}

export function setKind(rows: Row[], kind: Kind) {
  const ids = new Set(rows.filter((r) => nodeOf(r).kind !== kind).map((r) => r.cid));
  run([...ids].map((id): Draft => ({ t: 'set', id, f: 'kind', v: kind })));
}

export function setPriority(rows: Row[], priority: Priority | null) {
  run([...new Set(rows.map((r) => r.cid))].map((id): Draft => ({ t: 'set', id, f: 'priority', v: priority })));
}

/** What a board or a table begins with when nothing is in it yet. */
const BEGINNINGS = { board: ['To do', 'Doing', 'Done'].map((text): Tree => ({ text, children: [] })), table: [rowOfBlanks(2), rowOfBlanks(2)] };

export function showAs(row: Row, view: ViewMode) {
  const drafts: Draft[] = [{ t: 'set', id: row.cid, f: 'view', v: view }];
  let focus: FocusTarget | undefined;
  if (view !== 'list') {
    if (!outline.children(row.cid).length) {
      const { drafts: made, ids: [first] } = insertTrees(outline, BEGINNINGS[view], row.cid, null);
      drafts.push(...made);
      if (view === 'table') focus = newRowFocus(first!, isTitle(row) ? null : row);
    }
    if (!isTitle(row)) drafts.push(...unfold(outline, row.id));
  }
  run(drafts, focus);
}

export function toggleStar(row: Row) {
  run([{ t: 'set', id: row.cid, f: 'starred', v: nodeOf(row).starred === null ? Date.now() : null }]);
}

export function restoreFromTrash(id: string) {
  run(restore(outline, id));
}

export function textOf(rows: Row[]): string {
  return toText(outline, ids(outermost(rows)));
}

/** The same as a list or a table, for documents and mails. */
export const listOf = (rows: Row[]) => toList(outline, ids(outermost(rows)));

/**
 * Puts a parsed tree where the caret is. An empty bullet is replaced, and so are the selected words: as with Enter, what is behind
 * them goes on below. What was cut comes back from the trash, if it is still there.
 */
export function pasteTrees(row: Row, trees: Tree[], caret: { start: number; end: number } | null, cutAt?: number) {
  if (!trees.length) return;
  const node = nodeOf(row);
  const place = placeOf(row);
  const canSplit = !isTitle(row) && !place;
  const [before, behind] = [node.text.slice(0, caret?.start), node.text.slice(caret?.end)];
  let { text } = node;
  if (caret && caret.start < caret.end) text = !canSplit ? before + behind : before.trim() ? before.trimEnd() : behind.trimStart();
  const isSplit = text !== node.text && canSplit && behind.trim() !== '';
  const above = isSplit && !before.trim();
  const replace = canSplit && isBlank({ ...node, text }) && !row.hasChildren && row.id === row.cid;
  // In the trash, or where it is mirrored, it still has its words. One that has to stay keeps them when none would be left.
  if (replace || !text.trim()) text = node.text;
  const first: Draft[] = text === node.text ? [] : [{ t: 'text', id: row.cid, f: 'text', base: node.text, v: text }];
  const edited = first.length || replace ? row.cid : undefined;
  if (place) return pasteRows(place, trees, first, cutAt, edited);
  const rest: Tree[] = isSplit && !above ? [{ text: behind.trimStart(), kind: node.kind === 'todo' ? 'todo' : 'bullet', children: [] }] : [];
  // The rest of a card is the next one, as with Enter.
  const inside = !above && (isTitle(row) || (row.open && row.view === 'list' && !(isSplit && isCard(row))));
  const parent = inside ? row.cid : parentId(row);
  const siblings = outline.children(parent);
  const inserted = tryInsert([...trees, ...rest], parent, inside ? null : above ? siblings[siblings.indexOf(row.id) - 1] ?? null : row.id, cutAt, edited);
  if (!inserted) return;
  const { drafts, ids: made } = inserted;
  if (replace) drafts.push(...remove(outline, [row.id], true));
  run([...first, ...drafts], { ...newRowFocus(made[trees.length - 1]!, inside ? (isTitle(row) ? null : row) : row.parent), at: 'end' });
}

/** A copied column goes over this cell and those below it, as in a spreadsheet, and makes the rows that are missing. */
export function fillDown({ rows, at, column }: Place, texts: string[]) {
  const below = rows.slice(at);
  const last = rows.at(-1)!.row;
  const made = tryInsert(texts.slice(below.length).map((text) => {
    const row = rowOfBlanks(column);
    (row.children.at(-1) ?? row).text = text;
    return row;
  }), parentId(last), last.id);
  if (!made) return;
  let focus: FocusTarget | undefined;
  let isOver = false;
  const seen = new Set<string>();
  const drafts = texts.slice(0, below.length).flatMap((v, i): Draft[] => {
    const { row } = below[i]!;
    // A row that is mirrored here has its cells only once, and one that shows the table itself has none.
    if (row.loop || seen.has(row.cid)) return [];
    seen.add(row.cid);
    const cell = cellAt(outline, row.id, column);
    const node = outline.content(cell.id);
    focus = { id: cell.id, key: column ? childKey(row, cell.id) : row.key, at: 'end' };
    isOver ||= !!node?.text && node.text !== v;
    return [...cell.drafts, { t: 'text', id: node?.id ?? cell.id, f: 'text', base: node?.text ?? '', v }];
  });
  const end = made.drafts.findLast((d) => d.t === 'create');
  if (run([...drafts, ...made.drafts], end ? { id: end.id, at: 'end' } : focus) && isOver) toast('Pasted over what was there', { label: 'Undo', run: undo });
}

/** In a table, each line becomes a row, and another table gives the rows it has, below its title. */
function pasteRows({ rows, at }: Place, trees: Tree[], first: Draft[], cutAt?: number, edited?: string) {
  const line = rows[at]!;
  const isEmpty = isBlankRow(line);
  const inserted = tryInsert(trees.flatMap((t) => {
    if (t.view !== 'table') return [t];
    const isBare = !t.text && !t.note && !t.files?.length && t.children.length > 0;
    return isBare ? t.children : [{ ...t, view: 'list' as const, children: [] }, ...t.children];
  }), parentId(line.row), line.row.id, trees.some((t) => t.view === 'table') ? 0 : cutAt, isEmpty ? line.row.id : edited);
  if (!inserted) return;
  const { drafts, ids: made } = inserted;
  if (isEmpty) drafts.push(...remove(outline, [line.row.id]));
  run([...first, ...drafts], { ...newRowFocus(made.at(-1)!, line.row.parent), at: 'end' });
}

export async function attachFiles(row: Pick<Row, 'cid'>, files: Iterable<File>, undoKey?: symbol) {
  for (const file of files) {
    try {
      const ref: FileRef = await storeFile(file);
      if (!outline.oneUndo(() => run([{ t: 'file+', id: row.cid, file: ref }]), undoKey)) return;
      say(`Attached ${file.name}`);
    } catch (error) {
      fail(error, 'Could not attach the file');
    }
  }
}

export const pickFiles = (row: Row, undoKey?: symbol) => chooseFiles((files) => void attachFiles(row, files, undoKey));

export function undo() {
  restoreFocus(outline.undo(), 'Undone');
}
export function redo() {
  restoreFocus(outline.redo(), 'Redone');
}
function restoreFocus(result: ReturnType<typeof outline.undo>, what: string) {
  if (!result) return;
  const { change, skipped } = result;
  if (skipped) {
    const reason = skipped + (skipped === 1 ? ' bullet was' : ' bullets were') + ' moved or deleted.';
    return toast((change ? what + ' where possible. ' : 'Sort left unchanged. ') + reason);
  }
  const focus = result.focus as FocusTarget | null;
  const { page, root, editing } = ui.get();
  const here = (id: string) => id === root || live.layout.byKey.has(id) || (focus?.key && live.layout.byKey.get(focus.key)?.cid === id);
  // Undo can bring back the row that held the caret, e.g. the blank replaced by a paste.
  // Check the new layout before deciding that the edit was on another page.
  if (page === 'outline' && change && !here(change.id) && (change.kind === 'deleted' || change.kind === 'move')) flushSync(redraw);
  if (change && (page !== 'outline' || !here(change.id))) {
    const { id, kind } = change;
    const node = outline.get(id);
    if (node) {
      const undoing = what === 'Undone';
      const action = kind === 'text' ? 'text edit' : kind === 'move' ? 'move' : kind === 'done' ? 'checkbox change'
        : kind === 'deleted' ? (node.deleted !== null) === undoing ? 'addition' : 'deletion' : kind.startsWith('file') ? 'attachment change' : 'edit';
      const parent = node.parent;
      const where = parent === ROOT || isWithin(outline, id, hiddenFrom({ journal: false })) ? '' : ' in ' + nameOf(parent).slice(0, 60);
      return toast((undoing ? 'Undid ' : 'Redid ') + action + where, {
        label: 'Show', hideInDialog: true, run: () => outline.isDeleted(id) ? openBullet(parent) : reveal(id),
      });
    }
  }
  say(what);
  // On a phone, undo from the toolbar should not make the keyboard jump up.
  if (focus && (editing || !matchMedia('(pointer: coarse)').matches)) focusLater(focus);
}

/** Wrap or unwrap the selected text in a formatting mark. */
export function toggleMark(row: Row, field: TextField, start: number, end: number, mark: string) {
  const node = nodeOf(row);
  const text = node[field];
  const n = mark.length;
  let v: string;
  let at: number;
  if (start !== end && text.slice(start - n, start) === mark && text.slice(end, end + n) === mark) {
    v = text.slice(0, start - n) + text.slice(start, end) + text.slice(end + n);
    at = end - n;
  } else {
    // Marks right next to a space are not read as formatting.
    const inner = text.slice(start, end);
    start += inner.length - inner.trimStart().length;
    end -= inner.length - inner.trimEnd().length;
    if (end < start) end = start;
    v = text.slice(0, start) + mark + text.slice(start, end) + mark + text.slice(end);
    at = start === end ? start + n : end + 2 * n;
  }
  run([{ t: 'text', id: row.cid, f: field, base: text, v }], { id: row.id, key: row.key, field, at });
}

/** Replace part of the text, for example with a chosen date or tag. `first` is what has to be there before, `also` changes the rest of it. */
export function replaceText(row: Row, field: TextField, start: number, end: number, insert: string, { spaced = true, text = nodeOf(row)[field], first = [] as Draft[], also = (v: string) => v } = {}): boolean {
  const after = text.slice(end);
  const gap = spaced && !/^\s/.test(after) ? ' ' : '';
  return run([...first, { t: 'text', id: row.cid, f: field, base: text, v: also(text.slice(0, start) + insert + gap + after) }], {
    id: row.id, key: row.key, field, at: start + insert.length + (spaced ? 1 : 0),
  });
}

/** The date in the text at or nearest before the caret, to be edited in place. */
export const dateAt = (text: string, offset: number) => datesWritten(text).find((d) => offset >= d.start && offset <= d.end);
