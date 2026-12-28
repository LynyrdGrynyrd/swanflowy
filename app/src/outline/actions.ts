import {
  childKey, create, datesWritten, describeDate, dueIn, indent, insertTrees, isBlank, moveTo, orderAfter, outdent, remove, restore, ROOT, shift,
  toggleDone, toText, toTree, unfold, type Draft, type FileRef, type Kind, type Priority, type Row, type TextField, type Tree,
} from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { chooseFiles, storeFile } from '../data/files.ts';
import { focusLater, isCard, isTitle, linger, live, outermost, run, visible, type FocusTarget } from '../screen.ts';
import { fail, redraw, say, toast, ui, UNSELECTED } from '../ui.ts';
import { unfolded } from './motion.ts';
import { nameOf } from './names.ts';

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
  if (isTitle(row)) return addChild(row, row.cid, 'first', becomes(text));

  if (node.kind === 'code' && !(offset === text.length && text.endsWith('\n'))) {
    // Code can have several lines; an empty last line ends it.
    run(becomes(`${text.slice(0, offset)}\n${text.slice(offset)}`), { id: row.id, key: row.key, at: offset + 1 });
    return;
  }
  const isEmpty = isBlank(node) && row.id === row.cid && !row.hasChildren;
  if (isEmpty && node.kind !== 'bullet') {
    run([{ t: 'set', id: row.cid, f: 'kind', v: 'bullet' }]);
    return;
  }
  if (isEmpty && row.parent && !row.parent.board && !isCard(row) && lastVisible(parentId(row)) === row.id) return void outdentRows([row]);

  const kind: Kind = node.kind === 'todo' ? 'todo' : 'bullet';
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
  const inside = row.open && !row.board && !isCard(row);
  const made = inside
    ? create(row.cid, orderAfter(outline, row.cid, null, repairs), { text: rest, kind })
    : create(parent, orderAfter(outline, parent, row.id, repairs), { text: rest, kind });
  run([...becomes(isCode ? text.slice(0, offset).replace(/\n$/, '') : text.slice(0, offset)), ...repairs, made.draft], newRowFocus(made.id, inside ? row : row.parent));
}

/** Backspace at the start: join with the bullet above. Returns false when that would lose something. */
export function joinUp(row: Row, above: Row | undefined): boolean {
  const node = nodeOf(row);
  if (isTitle(row)) return false;
  if (node.kind !== 'bullet' && !isBroken(row)) {
    const plain: Draft[] = [{ t: 'set', id: row.cid, f: 'kind', v: 'bullet' }];
    // Without its box it would only look crossed out.
    if (node.kind === 'todo' && node.done !== null) plain.push({ t: 'set', id: row.cid, f: 'done', v: null });
    return run(plain, { id: row.id, key: row.key, at: 0 });
  }
  const bare = isBlank(node) && !outline.children(row.cid).length;
  if (bare || row.id !== row.cid) {
    if (row.id !== row.cid && node.text) return false; // a mirror is removed through the menu, not by accident
    if (!above) return false;
    return run(remove(outline, [row.id]), { id: above.id, key: above.key, at: 'end' });
  }
  if (!above || isTitle(above) || above.id !== above.cid) return false;
  if (outline.mirrorsOf(row.cid).length) return false; // it would be empty in the other places
  const target = nodeOf(above);
  const isSibling = parentId(above) === parentId(row);
  if (isCard(row) && !isSibling) return false; // the title of a column is not part of its cards
  if (isBlank(target) && isSibling && !outline.children(above.cid).length) {
    return run(remove(outline, [above.id]), { id: row.id, key: row.key, at: 0 });
  }
  const kids = outline.children(row.cid);
  if (kids.length && !(isSibling && !outline.children(above.cid).length)) return false;
  const drafts: Draft[] = [{ t: 'text', id: above.cid, f: 'text', base: target.text, v: target.text + node.text }];
  if (node.note) drafts.push({ t: 'text', id: above.cid, f: 'note', base: target.note, v: [target.note, node.note].filter(Boolean).join('\n') });
  for (const file of node.files) drafts.push({ t: 'file+', id: above.cid, file });
  drafts.push(...moveTo(outline, kids, above.cid, null));
  if (kids.length && node.collapsed !== target.collapsed) drafts.push({ t: 'set', id: above.id, f: 'collapsed', v: node.collapsed });
  drafts.push({ t: 'text', id: row.cid, f: 'text', base: node.text, v: '' }, ...remove(outline, [row.id]));
  return run(drafts, { id: above.id, key: above.key, at: target.text.length });
}

// ---- actions on one or more rows --------------------------------------------------------
// Indenting, moving up and down, and duplicating are for siblings. The others also get rows from all over the page.
// The title of the page can come in here as well. What it cannot do is refused here, and not by everyone who asks.

const ids = (rows: Row[]) => rows.map((r) => r.id);
const keepFocus = (rows: Row[]) => {
  const { editing, selection } = ui.get();
  const { id, key } = rows[0]!;
  if (editing && !selection) focusLater({ id, key, field: editing.field });
};

export function indentRows(rows: Row[]) {
  if (rows.some(isTitle)) return;
  if (!run(indent(outline, ids(rows), visible()))) return;
  keepFocus(rows);
  say(`Moved into ${nameOf(parentId(rows[0]!))}`);
}

export function outdentRows(rows: Row[]) {
  const parent = rows[0]!.parent;
  if (!parent) return;
  // On a board, the cards or columns below stay where they are.
  if (!run(outdent(outline, ids(rows), parent.id, isCard(rows[0]!) || parent.board ? () => false : visible()))) return;
  keepFocus(rows);
  say('Moved out');
}

export function shiftRows(rows: Row[], dir: -1 | 1) {
  if (rows.some(isTitle)) return;
  const from = parentId(rows[0]!);
  if (!run(shift(outline, ids(rows), dir, rows[0]!.parent?.id ?? null, visible()))) return;
  keepFocus(rows);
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

export function removeRows(selected: Row[], focus?: Row) {
  if (selected.some(isTitle)) return;
  const rows = outermost(selected);
  const count = rows.reduce((n, r) => n + 1 + (r.id === r.cid ? [...outline.walk(r.id)].length : 0), 0);
  run(remove(outline, ids(rows)), focus && { id: focus.id, key: focus.key, at: 'end' });
  if (!focus) ui.set(UNSELECTED);
  // An empty bullet is no loss.
  if (count > 1 || rows.some(({ cid }) => !isBlank(outline.get(cid)!))) toast(count > 1 ? `Deleted ${count} bullets` : 'Deleted', { label: 'Undo', run: undo });
}

function tryInsert(trees: Tree[], parent: string, after: string | null) {
  try {
    return insertTrees(outline, trees, parent, after);
  } catch (error) {
    fail(error);
  }
}

export function duplicateRows(selected: Row[]) {
  if (selected.some(isTitle)) return;
  const rows = outermost(selected);
  const last = rows.at(-1)!;
  const inserted = tryInsert(rows.map((r) => toTree(outline, r.id)), parentId(last), last.id);
  if (!inserted) return;
  const { drafts, ids: made } = inserted;
  run(drafts, newRowFocus(made[0]!, last.parent));
  ui.set(UNSELECTED);
}

export function toggleCollapsed(row: Row, open = !row.open) {
  if (isTitle(row)) return;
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

export function setKind(row: Row, kind: Kind) {
  if (nodeOf(row).kind !== kind) run([{ t: 'set', id: row.cid, f: 'kind', v: kind }]);
}

export function setPriority(rows: Row[], priority: Priority | null) {
  run([...new Set(rows.map((r) => r.cid))].map((id): Draft => ({ t: 'set', id, f: 'priority', v: priority })));
}

export function toggleBoard(row: Row) {
  const board = nodeOf(row).view === 'board';
  const drafts: Draft[] = [{ t: 'set', id: row.cid, f: 'view', v: board ? 'list' : 'board' }];
  if (!board && !outline.children(row.cid).length) {
    drafts.push(...insertTrees(outline, ['To do', 'Doing', 'Done'].map((text): Tree => ({ text, children: [] })), row.cid, null).drafts);
  }
  if (!board && !isTitle(row)) drafts.push(...unfold(outline, row.id));
  run(drafts);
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

/** Put a parsed tree where the caret is. An empty bullet is replaced. */
export function pasteTrees(row: Row, trees: Tree[]) {
  if (!trees.length) return;
  const node = nodeOf(row);
  const replace = !isTitle(row) && isBlank(node) && !row.hasChildren && row.id === row.cid;
  const inside = isTitle(row) || (row.open && !row.board);
  const inserted = tryInsert(trees, inside ? row.cid : parentId(row), inside ? null : row.id);
  if (!inserted) return;
  const { drafts, ids: made } = inserted;
  if (replace) drafts.push(...remove(outline, [row.id]));
  run(drafts, { ...newRowFocus(made.at(-1)!, inside ? (isTitle(row) ? null : row) : row.parent), at: 'end' });
}

export async function attachFiles(row: Pick<Row, 'cid'>, files: Iterable<File>) {
  for (const file of files) {
    try {
      const ref: FileRef = await storeFile(file);
      if (!run([{ t: 'file+', id: row.cid, file: ref }])) return;
      say(`Attached ${file.name}`);
    } catch (error) {
      fail(error, 'Could not attach the file');
    }
  }
}

export const pickFiles = (row: Row) => chooseFiles((files) => void attachFiles(row, files));

export function undo() {
  restoreFocus(outline.undo(), 'Undone');
}
export function redo() {
  restoreFocus(outline.redo(), 'Redone');
}
function restoreFocus(result: { focus: unknown } | undefined, what: string) {
  if (!result) return;
  say(what);
  const focus = result.focus as FocusTarget | null;
  // On a phone, undo from the toolbar should not make the keyboard jump up.
  if (focus && (ui.get().editing || !matchMedia('(pointer: coarse)').matches)) focusLater(focus);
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

/** Replace part of the text, for example with a chosen date or tag. `first` is what has to be there before. */
export function replaceText(row: Row, field: TextField, start: number, end: number, insert: string, { spaced = true, text = nodeOf(row)[field], first = [] as Draft[] } = {}): boolean {
  const after = text.slice(end);
  const gap = spaced && !/^\s/.test(after) ? ' ' : '';
  return run([...first, { t: 'text', id: row.cid, f: field, base: text, v: text.slice(0, start) + insert + gap + after }], {
    id: row.id, key: row.key, field, at: start + insert.length + (spaced ? 1 : 0),
  });
}

/** The date in the text at or nearest before the caret, to be edited in place. */
export const dateAt = (text: string, offset: number) => datesWritten(text).find((d) => offset >= d.start && offset <= d.end);
