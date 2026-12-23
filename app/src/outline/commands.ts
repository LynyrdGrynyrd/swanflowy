import { dueIn, nodeLink, plainText, setCollapsedDeep, type Kind, type Priority, type Row } from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { focusLater, openBullet, reveal, TITLE, toast, ui } from '../ui.ts';
import {
  duplicateRows, pickFiles, removeRows, setKind, setPriority, textOf, toggleBoard, toggleDoneRows, toggleStar,
} from './actions.ts';
import { isMac } from './editor.ts';

export interface Command {
  id: string;
  label: string;
  /** Other words it can be found by. */
  words?: string;
  keys?: string;
  group: number;
  /** The menu shows these next to each other, as flags. */
  priority?: Priority | 0;
  run: (rows: Row[]) => void;
}

const M = isMac ? '⌘' : 'Ctrl+';
const A = isMac ? '⌥' : 'Alt+';
const S = isMac ? '⇧' : 'Shift+';
/** These need the bullet to be in its place in the outline. */
const OUTLINE_ONLY = new Set(['note', 'h1', 'h2', 'h3', 'quote', 'code', 'board', 'expand', 'collapse', 'duplicate']);

/** Everything that can be done to the given sibling rows; used by the menu, the / list and the phone toolbar. */
export function commandsFor(rows: Row[]): Command[] {
  const row = rows[0]!;
  const one = rows.length === 1;
  const title = row.key === TITLE;
  const node = outline.get(row.cid);
  if (!node) return [];
  const ids = rows.map((r) => r.id);
  const list: (Command | false)[] = [
    { id: 'done', group: 0, label: node.done === null ? 'Complete' : 'Uncomplete', words: 'done finish check', keys: `${M}Enter`, run: toggleDoneRows },
    one && { id: 'note', group: 0, label: node.note ? 'Edit note' : 'Add note', keys: `${S}Enter`, run: () => editNote(row) },
    one && { id: 'date', group: 0, label: 'Date or reminder…', words: 'time due when', keys: '@', run: () => addDate(row) },
    one && { id: 'file', group: 0, label: 'Attach file…', words: 'image picture photo upload', run: () => pickFiles(row) },
    one && { id: 'star', group: 0, label: node.starred === null ? 'Star' : 'Unstar', words: 'favorite pin', run: () => toggleStar(row) },

    ...(one
      ? ([['bullet', 'Plain bullet', 'text normal'], ['todo', 'To-do', 'todo checkbox task'], ['idea', 'Idea', 'interesting someday maybe'], ['h1', 'Heading 1', 'title large'], ['h2', 'Heading 2', 'title'],
          ['h3', 'Heading 3', 'title small'], ['quote', 'Quote', ''], ['code', 'Code', 'monospace']] as [Kind, string, string][])
          .filter(([kind]) => kind !== node.kind)
          .map(([kind, label, words]): Command => ({ id: kind, group: 1, label, words, run: () => setKind(row, kind) }))
      : []),
    ...([1, 2, 3, 0] as const).map((p) => p !== (node.priority ?? 0) && {
      id: `p${p}`, group: 0, label: p ? `Priority ${p}` : 'No priority', words: `p${p} flag urgent important`, priority: p, run: (r: Row[]) => setPriority(r, p || null),
    }),
    one && { id: 'board', group: 1, label: node.view === 'board' ? 'Show as list' : 'Show as board', words: 'kanban columns cards', run: () => toggleBoard(row) },

    one && !title && { id: 'open', group: 2, label: 'Open', words: 'zoom focus', keys: `${A}→`, run: () => openBullet(row.cid) },
    one && row.id !== row.cid && { id: 'original', group: 2, label: 'Go to original', words: 'mirror source', run: () => reveal(row.cid) },
    one && outline.children(row.cid).length > 0 && { id: 'expand', group: 2, label: 'Expand all', run: () => deep(row, false) },
    one && outline.children(row.cid).length > 0 && { id: 'collapse', group: 2, label: 'Collapse all', run: () => deep(row, true) },

    !title && { id: 'move', group: 3, label: 'Move to…', keys: `${M}${S}M`, run: () => ui.set({ picker: { mode: 'move', ids } }) },
    { id: 'mirror', group: 3, label: 'Mirror to…', words: 'reference copy', run: () => ui.set({ picker: { mode: 'mirror', ids } }) },
    !title && { id: 'duplicate', group: 3, label: 'Duplicate', words: 'copy', keys: `${M}D`, run: duplicateRows },
    one && { id: 'link', group: 3, label: 'Copy link', words: 'url reference', run: () => copyLink(row) },
    { id: 'copy', group: 3, label: 'Copy as text', words: 'export clipboard', run: () => copyText(title ? null : rows, row) },
    !title && { id: 'delete', group: 4, label: 'Delete', words: 'remove trash', keys: `${M}${S}⌫`, run: (r) => removeRows(r) },
  ];
  const inOutline = ui.get().page === 'outline';
  return list.filter((c) => c !== false && (inOutline || !OUTLINE_ONLY.has(c.id))) as Command[];
}

export function editNote(row: Row) {
  ui.set({ editing: { key: row.key, field: 'note' } });
  focusLater({ id: row.id, key: row.key, field: 'note' });
}

/** Choose a date for the bullet, or change the one it has. */
export function addDate(row: Row) {
  const node = outline.get(row.cid)!;
  const due = dueIn(node);
  const end = node.text.length;
  ui.set({
    datePicker: due ? { key: row.key, field: due.field, seen: node[due.field], start: due.start, end: due.end, value: due.date, repeat: due.repeat }
      : { key: row.key, field: 'text', seen: node.text, start: end, end, value: null, repeat: null },
  });
}

function deep(row: Row, collapsed: boolean) {
  const drafts = setCollapsedDeep(outline, row.id, collapsed);
  // The opened page itself has no toggle.
  outline.run(row.key === TITLE ? drafts.filter((d) => d.id !== row.id) : drafts, { undo: false });
}

async function copyText(rows: Row[] | null, row: Row) {
  await write(rows ? textOf(rows) : textOf([row]), 'Copied');
}

async function copyLink(row: Row) {
  const node = outline.get(row.cid)!;
  await write(`[${plainText(node.text).replace(/[[\]]/g, '') || 'bullet'}](${nodeLink(row.cid)})`, 'Link copied. Paste it into any bullet.');
}

async function write(text: string, message: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(message, undefined, 2500);
  } catch {
    toast('The browser did not allow copying');
  }
}
