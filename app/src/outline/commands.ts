import {
  ArrowLeft, ArrowRight, CalendarDays, CalendarPlus, Check, ChevronsDownUp, ChevronsUpDown, ClipboardCopy, Code, Columns3, Copy, CornerDownRight, CornerUpLeft, Diamond, Dot, Flag, FlagOff, Focus, Grid2x2Plus, Grid2x2X,
  Heading1, Heading2, Heading3, History, Lightbulb, Link, List, ListChecks, ListPlus, Music, Paperclip, Quote, Share2, SquareCheck, Star, StarOff, StickyNote, Table2, Trash2, Undo2, ZoomIn, type LucideIcon,
} from 'lucide-react';
import { addTo, deadlineIn, dueIn, withDeadline, workDate, filesOnPage, isDay, link, LISTS, logOf, nodeLink, nodesOnPage, remove, ROOT, setCollapsedDeep, tracksIn, unfold, YEARLY, yearToEnd, type Kind, type Row } from '@swanflowy/core';
import { go, linkTo, openBullet, reveal } from '../address.ts';
import { known } from '../appointments.ts';
import { isNative } from '../data/api.ts';
import { connected, outline, sync } from '../data/engine.ts';
import { MOD, OPEN, SHIFT } from '../keys.ts';
import { chooseMusic, music, play } from '../music.ts';
import { ADDED } from '../places.ts';
import { focusLater, isTitle, outermost, placeOf, run, widthOf } from '../screen.ts';
import { fail, setPreference, toast, ui, UNSELECTED } from '../ui.ts';
import {
  deleteColumn, duplicateRows, insertColumn, insertRow, isBroken, listOf, moveColumn, pickFiles, removeRows, removeSelected, setKind, setPriority, showAs, textOf, toggleDoneRows, toggleStar, undo,
} from './actions.ts';
import { setQuiet } from './motion.ts';
import { labelOf } from './names.ts';
import { canReference } from './referenceRows.ts';
import { pick } from './spot.ts';

export interface Command {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Other words it can be found by. */
  words?: string;
  keys?: string;
  group: number;
  /** The menu shows these next to each other: the priorities, and what a bullet can be. */
  strip?: 'priority' | 'kind';
  /** It is this already. */
  current?: boolean;
  run: (rows: Row[]) => void;
}

/** These need the bullet to be in its place in the outline. */
const OUTLINE_ONLY = new Set(['note', 'h1', 'h2', 'h3', 'quote', 'code', 'board', 'table', 'row', 'column', 'column-left', 'column-right', 'no-column', 'expand', 'collapse', 'several', 'duplicate', 'template', 'reference', 'quiet']);

/** What is left to do with a mirror whose original is in the trash. The row itself offers to restore that. */
const FOR_BROKEN = new Set(['several', 'move', 'copy', 'delete']);

/** What the menu of a bullet shows at first, in this order; `share` only on its own page, and `copy` when it is selected. *More…* shows everything. */
export const FIRST = ['done', 'todo', 'note', 'date', 'event', 'file', 'music', 'star', 'row', 'column', 'no-column', 'several', 'move', 'copy', 'year', 'completed', 'quiet', 'share', 'more', 'delete'];

const KINDS: [Kind, string, LucideIcon, string][] = [
  ['bullet', 'Plain bullet', Dot, 'text normal'], ['todo', 'To-do', SquareCheck, 'todo checkbox task'], ['idea', 'Idea', Lightbulb, 'interesting someday maybe'],
  ['h1', 'Heading 1', Heading1, 'title large'], ['h2', 'Heading 2', Heading2, 'title'], ['h3', 'Heading 3', Heading3, 'title small'],
  ['quote', 'Quote', Quote, ''], ['code', 'Code', Code, 'monospace'],
];
export const kindName = (kind: Kind) => KINDS.find(([it]) => it === kind)![1];

/** Everything that can be done to the given rows; used by the menu, the / list and the bar for selected bullets. */
export function commandsFor(rows: Row[], undoKey?: symbol): Command[] {
  const row = rows[0]!;
  const one = rows.length === 1;
  const title = isTitle(row);
  const node = outline.get(row.cid);
  if (!node) return [];
  // The app's own lists and the days stay where they are.
  const canGo = !title || !(row.cid === ROOT || row.cid in LISTS || isDay(row.cid));
  // These were added to the menu, and can be taken out again.
  const canDelete = canGo || ADDED.includes(row.cid);
  const outer = outermost(rows);
  const ids = outer.map((r) => r.id);
  const open = rows.some((r) => outline.get(r.cid)?.done === null);
  const tasks = [...new Set(rows.map((r) => r.cid))].filter((id) => {
    const n = outline.get(id);
    return n?.kind === 'todo' && n.done === null;
  });
  const isMusic = music.get().list === row.cid;
  const together = outer.every((r) => r.parent?.key === outer[0]!.parent?.key);
  const place = one ? placeOf(row) : null;
  const list: (Command | false | null)[] = [
    { id: 'done', icon: open ? Check : Undo2, group: 0, label: open ? 'Complete' : 'Reopen', words: 'done finish check uncomplete', keys: `${MOD}Enter`, run: toggleDoneRows },
    one && { id: 'note', icon: StickyNote, group: 0, label: node.note ? 'Edit note' : 'Add note', keys: `${SHIFT}Enter`, run: () => editNote(row) },
    one && { id: 'date', icon: CalendarDays, group: 0, label: 'Date or reminder…', words: 'time due when deadline', keys: '@', run: () => addDate(row, undefined, false, undoKey) },
    !one && tasks.length > 0 && { id: 'date', icon: CalendarDays, group: 0, label: 'Schedule open to-dos…', words: 'date when', run: () => addDate(row, tasks) },
    one && canGo && known.get().last?.adds !== undefined && { id: 'event', icon: CalendarPlus, group: 0, label: 'Add to Google Calendar…', words: 'event appointment', run: () => ui.set({ newEvent: row.cid }) },
    one && !!dueIn(node)?.repeat && !place && !logOf(outline, row.cid) && { id: 'log', icon: ListPlus, group: 0, label: 'Keep a log', words: 'history when done dates', run: () => keepLog(row) },
    one && { id: 'file', icon: Paperclip, group: 0, label: 'Attach file…', words: 'image picture photo upload', run: () => pickFiles(row, undoKey) },
    one && (isMusic || tracksIn(outline, row.cid).length > 0) && {
      id: 'music', icon: Music, group: 0, label: isMusic ? 'Don’t play as music' : 'Play as music', words: 'song audio sound focus listen', run: () => playAsMusic(isMusic ? '' : row.cid),
    },
    one && { id: 'star', icon: node.starred === null ? Star : StarOff, group: 0, label: node.starred === null ? 'Star' : 'Unstar', words: 'favorite pin', run: () => toggleStar(row) },

    ...KINDS.map(([kind, label, icon, words]): Command => ({
      id: kind, group: 1, label, icon, words, strip: 'kind',
      current: rows.every((r) => outline.get(r.cid)?.kind === kind), run: (r) => setKind(r, kind),
    })),
    ...([1, 2, 3, 0] as const).map((p): Command => ({
      id: `p${p}`, group: 0, label: p ? `Priority ${p}` : 'No priority', icon: p ? Flag : FlagOff, words: `p${p} flag urgent important`, strip: 'priority',
      current: rows.every((r) => (outline.get(r.cid)?.priority ?? 0) === p), run: (r) => setPriority(r, p || null),
    })),
    one && { id: 'board', icon: node.view === 'board' ? List : Columns3, group: 1, label: node.view === 'board' ? 'Show as list' : 'Show as board', words: 'kanban columns cards', run: () => showAs(row, node.view === 'board' ? 'list' : 'board') },
    one && { id: 'table', icon: node.view === 'table' ? List : Table2, group: 1, label: node.view === 'table' ? 'Show as list' : 'Show as table', words: 'grid rows columns cells spreadsheet', run: () => showAs(row, node.view === 'table' ? 'list' : 'table') },
    place && { id: 'row', icon: ListPlus, group: 1, label: 'Add row', words: 'table insert below', run: () => insertRow(place) },
    place && { id: 'column', icon: Grid2x2Plus, group: 1, label: 'Add column', words: 'table insert right', run: () => insertColumn(place.rows, place.column + 1) },
    place && place.column > 1 && { id: 'column-left', icon: ArrowLeft, group: 1, label: 'Move column left', words: 'table', run: () => moveColumn(row, -1) },
    place && place.column > 0 && place.column < widthOf(place.rows) - 1 && { id: 'column-right', icon: ArrowRight, group: 1, label: 'Move column right', words: 'table', run: () => moveColumn(row, 1) },
    place && place.column > 0 && { id: 'no-column', icon: Grid2x2X, group: 1, label: 'Delete column', words: 'table remove', run: () => deleteColumn(row) },

    one && title && { id: 'completed', icon: SquareCheck, group: 2, label: ui.get().showDone ? 'Hide completed' : 'Show completed', keys: `${MOD}${SHIFT}O`, run: () => setPreference({ showDone: !ui.get().showDone }) },
    one && { id: 'quiet', icon: Focus, group: 2, label: 'Focus', words: 'music only write quiet', run: () => { setQuiet(true); play(); } },
    one && !title && { id: 'open', icon: ZoomIn, group: 2, label: 'Open', words: 'zoom', keys: OPEN, run: () => openBullet(row.cid) },
    one && row.id !== row.cid && { id: 'original', icon: CornerUpLeft, group: 2, label: 'Go to original', words: 'mirror source', run: () => reveal(row.cid) },
    one && !place && outline.children(row.cid).length > 0 && { id: 'expand', icon: ChevronsUpDown, group: 2, label: 'Expand all', run: () => deep(row, false) },
    one && !place && outline.children(row.cid).length > 0 && { id: 'collapse', icon: ChevronsDownUp, group: 2, label: 'Collapse all', run: () => deep(row, true) },

    // A mouse drags across bullets to select them.
    one && !title && !ui.get().picked && matchMedia('(pointer: coarse)').matches && { id: 'several', icon: ListChecks, group: 3, label: 'Select several', words: 'mark choose', run: () => pick(row) },
    canGo && { id: 'move', icon: CornerDownRight, group: 3, label: 'Move to…', keys: title ? undefined : `${MOD}${SHIFT}M`, run: () => ui.set({ picker: { mode: 'move', ids, undoKey } }) },
    { id: 'copy', icon: ClipboardCopy, group: 3, label: 'Copy', words: 'export clipboard text list', run: (r) => write(textOf(r), 'Copied', listOf(r)) },
    { id: 'mirror', icon: Diamond, group: 3, label: 'Mirror to…', words: 'reference copy', run: () => ui.set({ picker: { mode: 'mirror', ids, undoKey } }) },
    // A row beneath a mirror has two paths. Open the original list first to pin that child.
    one && !undoKey && !place && (title || row.key === row.id) && !ui.get().quiet && sync.get().state !== 'signed-out' &&
      canReference(outline, row.id) && {
        id: 'reference', icon: Columns3, group: 3, label: 'Open beside', run: () => ui.set({ ...UNSELECTED, reference: row.id }),
      },
    // The copies go below the last one, which is no place for those from elsewhere.
    !title && together && { id: 'duplicate', icon: Copy, group: 3, label: 'Duplicate', words: 'copy', keys: `${MOD}D`, run: duplicateRows },
    one && !title && !place && !undoKey && !ui.get().query && row.key === row.id && row.id === row.cid && {
      id: 'template', icon: CalendarDays, group: 3, label: 'Use as template…', run: () => ui.set({ template: row.id }),
    },
    one && YEARLY.includes(row.cid) && yearToEnd(outline, row.cid) !== null && { id: 'year', icon: CalendarPlus, group: 3, label: 'Start a new year', words: 'again', run: () => ui.set({ newYear: row.cid }) },
    one && { id: 'link', icon: Link, group: 3, label: 'Copy link', words: 'url reference', run: () => copyLink(row) },
    one && { id: 'share', icon: Share2, group: 3, label: 'Share as a file', words: 'export html web page send print pdf zip photos', run: () => void share(row.cid) },
    one && connected() && { id: 'history', icon: History, group: 3, label: 'History…', words: 'versions earlier restore', run: () => ui.set({ history: row.key }) },
    canDelete && { id: 'delete', icon: Trash2, group: 4, label: 'Delete', words: 'remove trash', keys: title ? undefined : `${MOD}${SHIFT}⌫`,
      // On a phone the keyboard would jump up for the caret.
      run: title ? () => removeOpened(row) : matchMedia('(pointer: coarse)').matches ? (r) => removeRows(r) : removeSelected },
  ];
  const inOutline = ui.get().page === 'outline';
  const broken = rows.some(isBroken);
  return list.filter((c) => c && (inOutline || !OUTLINE_ONLY.has(c.id)) && (!broken || FOR_BROKEN.has(c.id))) as Command[];
}

async function share(id: string, all = false) {
  try {
    const { showDone } = ui.get();
    const files = [...filesOnPage(outline, id, showDone).values()];
    // It can take minutes. An Undo that comes up in the meantime stays.
    const tell = (text: string) => ui.get().toast?.action || toast(text, undefined, 0);
    const { shareAll, sharePage } = await import('../data/page.ts');
    const { saved, missing } = await (all ? shareAll : sharePage)(id, files, showDone, tell);
    if (!saved && !files.length) return;
    const more = !all && files.length > 0;
    const bullets = (done: boolean) => [...nodesOnPage(outline, id, done)].length;
    const says = [
      !saved ? 'Not shared.' : `${isNative ? 'File prepared. Check the other app' : 'File prepared. Check your downloads'}. ${all ? 'Unpack it, then open the page in it.' : 'Any browser opens it, and prints it.'}`,
      saved && missing > 0 && `${missing} ${missing > 1 ? 'files are' : 'file is'} not in it: ${all ? '' : 'too large, or '}not on this device.`,
      saved && all && !showDone && bullets(true) > bullets(false) && 'What is completed is not in it, because it is hidden.',
      more && files.some((f) => /^(image|video)\//.test(f.ref.type)) && 'The originals can tell where a photo was taken.',
    ];
    toast(says.filter(Boolean).join(' '), more ? { label: 'Everything in full size (.zip)', run: () => void share(id, true) } : undefined, more ? 12_000 : undefined);
  } catch (error) {
    fail(error, 'Could not make the file');
  }
}

function playAsMusic(list: string) {
  chooseMusic(list);
  toast(list ? 'From now on, Focus plays this' : 'Focus is without music now');
}

/** Deletes the opened bullet, and shows what it was in. */
function removeOpened({ id }: Row) {
  const { parent } = outline.get(id)!;
  run(remove(outline, [id]));
  go(linkTo(parent));
  toast('Deleted', { label: 'Undo', run: undo });
}

export function editNote(row: Row) {
  if (isBroken(row)) return;
  ui.set({ editing: { key: row.key, field: 'note' } });
  const { note } = outline.get(row.cid)!;
  const deadline = deadlineIn({ note });
  let at: number | undefined;
  // Above a deadline at the end: next to its date, what is written would take it away.
  if (deadline && !note.slice(deadline.end).trim()) {
    at = withDeadline(note, null).trimEnd().length;
    if (!at) outline.run([{ t: 'text', id: row.cid, f: 'note', base: note, v: `\n${note.trimStart()}` }], { undo: false });
  }
  focusLater({ id: row.id, key: row.key, field: 'note', at });
}

/** Choose a date for the bullet, or change the one it has. With `atDeadline` it begins at its deadline. */
export function addDate(row: Row, ids?: string[], atDeadline = false, undoKey?: symbol) {
  const node = outline.get(row.cid)!;
  const due = workDate(node);
  const end = node.text.length;
  ui.set({
    datePicker: ids ? { key: row.key, ids, field: 'text', seen: node.text, start: end, end, date: null, repeat: null }
      : due ? { key: row.key, seen: node[due.field], ...due, atDeadline, undoKey }
      : { key: row.key, field: 'text', seen: node.text, start: end, end, date: null, repeat: null, atDeadline, undoKey },
  });
}

/** From then on, what repeats writes down when it was done. */
function keepLog(row: Row) {
  run([...addTo(outline, row.cid, [{ text: 'Log', children: [] }], 'last').drafts, ...(isTitle(row) ? [] : unfold(outline, row.id))]);
  toast('Each time you finish it, the date is added to “Log”', { label: 'Undo', run: undo });
}

function deep(row: Row, collapsed: boolean) {
  const drafts = setCollapsedDeep(outline, row.id, collapsed);
  // The opened page itself has no toggle.
  outline.run(isTitle(row) ? drafts.filter((d) => d.id !== row.id) : drafts, { undo: false });
}

async function copyLink(row: Row) {
  await write(link(labelOf(row.cid), nodeLink(row.cid)), 'Link copied. Paste it into any bullet.');
}

/** Puts it on the clipboard, for documents and mails also as `html`. */
export async function write(text: string, message: string, html?: string) {
  const asBoth = async () => navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html!], { type: 'text/html' }) })]);
  try {
    // Where only text can be written, that is better than nothing.
    await (html ? asBoth().catch(() => navigator.clipboard.writeText(text)) : navigator.clipboard.writeText(text));
    toast(message, undefined, 2500);
  } catch {
    toast('The browser did not allow copying');
  }
}
