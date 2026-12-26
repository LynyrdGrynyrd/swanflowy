import type { Tree } from './commands.ts';
import { formatDate, joinDue, parseDue, splitDue } from './dates.ts';
import { fromText } from './formats.ts';
import { captured } from './tasks.ts';
import { link, oneLine } from './text.ts';
import type { FileRef, Priority } from './types.ts';

/** A label as a tag: "to buy" becomes "#to-buy". */
const tag = (label: string) => `#${label.trim().replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '')}`;
const tagged = (text: string, labels: string[]) => [text, ...labels.map(tag).filter((t) => t.length > 1)].join(' ');

// ---- Todoist -------------------------------------------------------------------

/** What its API (v1, /sync) answers, as far as it is used here. */
export interface TodoistData {
  inbox: string | null;
  projects: { id: string; name: string; parent_id?: string | null; child_order?: number; view_style?: string; is_deleted?: boolean; is_archived?: boolean; description?: string }[];
  sections: { id: string; name: string; project_id: string; section_order?: number; is_deleted?: boolean; is_archived?: boolean }[];
  items: {
    id: string; content: string; description?: string; project_id: string; section_id?: string | null; parent_id?: string | null; child_order?: number;
    priority?: number; labels?: string[]; checked?: boolean; is_deleted?: boolean; added_at?: string | null; updated_at?: string | null;
    due?: { date: string; string?: string; is_recurring?: boolean } | null; deadline?: { date: string } | null; duration?: { amount: number; unit: string } | null;
  }[];
  notes: { item_id: string; content: string; posted_at?: string; is_deleted?: boolean; file_attachment?: { file_name?: string; file_url?: string } | null }[];
}

export interface Imported {
  trees: Tree[];
  tasks: number;
  /** Tasks that repeat in a way there is no word for here. How is in their note. */
  unread: number;
}

/** Projects become bullets, sections headings (or columns of a board), and tasks to-dos with their subtasks and comments inside. */
export function fromTodoist(data: TodoistData): Imported {
  const result: Imported = { trees: [], tasks: 0, unread: 0 };
  const time = (at: string | null | undefined) => (at && Number.isFinite(Date.parse(at)) ? Date.parse(at) : undefined);
  const group = <T>(list: T[], key: (x: T) => string | null | undefined, order: (x: T) => number) => {
    const map = new Map<string, T[]>();
    for (const x of list) map.set(key(x) ?? '', [...(map.get(key(x) ?? '') ?? []), x]);
    for (const l of map.values()) l.sort((a, b) => order(a) - order(b));
    return map;
  };
  const live = data.projects.filter((p) => !p.is_deleted && !p.is_archived);
  const known = new Set(live.map((p) => p.id));
  const items = data.items.filter((i) => !i.is_deleted && !i.checked);
  const open = new Set(items.map((i) => i.id));
  const sections = data.sections.filter((s) => !s.is_deleted && !s.is_archived);
  const real = new Set(sections.map((s) => s.id));

  // Whatever something belongs to may be gone. Then it goes one level up, rather than missing.
  const projectsIn = group(live, (p) => (p.parent_id && known.has(p.parent_id) ? p.parent_id : ''), (p) => (p.id === data.inbox ? -1 : p.child_order ?? 0));
  const sectionsIn = group(sections, (s) => s.project_id, (s) => s.section_order ?? 0);
  const itemsIn = group(items, (i) => (i.parent_id && open.has(i.parent_id) ? i.parent_id : i.section_id && real.has(i.section_id) ? i.section_id : i.project_id), (i) => i.child_order ?? 0);
  const comments = group(data.notes.filter((n) => !n.is_deleted), (n) => n.item_id, (n) => time(n.posted_at) ?? 0);

  const task = (i: TodoistData['items'][number]): Tree => {
    result.tasks++;
    const note = [i.description?.trim()];
    let due = '';
    if (i.due) {
      const date = i.due.date;
      // Only a date with a Z is a moment; others are what the clock says, wherever you are.
      const when = date.endsWith('Z') ? formatDate(new Date(date), true) : date.length > 10 ? `${date.slice(0, 10)} ${date.slice(11, 16)}` : date;
      const said = i.due.is_recurring ? (i.due.string ?? '') : '';
      const repeat = said && splitDue(parseDue(said, new Date(+when.slice(0, 4), +when.slice(5, 7) - 1, +when.slice(8, 10))) ?? '').repeat;
      due = ` @${joinDue(when, repeat)}`;
      if (said && !repeat) {
        result.unread++;
        note.push(`Repeats: ${said}`);
      }
    }
    if (i.deadline) note.push(`Deadline @${i.deadline.date}`);
    if (i.duration) note.push(`Takes ${i.duration.amount} ${i.duration.unit}${i.duration.amount === 1 ? '' : 's'}`);
    // "* " is how Todoist marks a task that cannot be completed.
    const plain = /^\* /.test(i.content);
    return {
      text: tagged(oneLine(i.content.replace(/^\* /, '')).trim(), i.labels ?? []) + due, kind: plain ? 'bullet' : 'todo',
      note: note.filter(Boolean).join('\n'), priority: i.priority && i.priority > 1 ? ((5 - i.priority) as Priority) : null,
      ...times(time(i.added_at), time(i.updated_at)),
      children: [
        ...(itemsIn.get(i.id) ?? []).map(task),
        ...(comments.get(i.id) ?? []).map((n): Tree => {
          const [first = '', ...more] = n.content.trim().split('\n');
          const file = n.file_attachment?.file_url ? link(n.file_attachment.file_name || 'File', n.file_attachment.file_url) : '';
          return { text: [first, file].filter(Boolean).join(' '), note: more.join('\n').trim(), ...times(time(n.posted_at)), children: [] };
        }),
      ],
    };
  };
  const project = (p: TodoistData['projects'][number]): Tree => {
    const board = p.view_style === 'board';
    const own = (itemsIn.get(p.id) ?? []).map(task);
    const inside = (sectionsIn.get(p.id) ?? []).map((s): Tree => ({ text: s.name, kind: board ? 'bullet' : 'h3', children: (itemsIn.get(s.id) ?? []).map(task) }));
    // The children of a board are its columns, so loose tasks need one.
    const loose = board && own.length ? [{ text: 'No section', children: own }] : own;
    return { text: p.name, note: p.description?.trim() ?? '', view: board ? 'board' : 'list', children: [...loose, ...inside, ...(projectsIn.get(p.id) ?? []).map(project)] };
  };
  result.trees = (projectsIn.get('') ?? []).map(project);
  return result;
}

const times = (created?: number, updated = created): Partial<Tree> => (created ? { created, updated: updated ?? created } : {});

// ---- Google Keep ---------------------------------------------------------------

/** One note in a Google Takeout export. */
export interface KeepNote {
  title?: string;
  textContent?: string;
  textContentHtml?: string;
  listContent?: { text?: string; isChecked?: boolean }[];
  labels?: { name: string }[];
  annotations?: { url?: string; title?: string }[];
  attachments?: { filePath?: string; mimetype?: string }[];
  isPinned?: boolean;
  isArchived?: boolean;
  isTrashed?: boolean;
  createdTimestampUsec?: number;
  userEditedTimestampUsec?: number;
}

/** The export has more files than notes, and calls its folders something else in every language. */
export function isKeepNote(value: unknown): value is KeepNote {
  if (typeof value !== 'object' || value === null || !('isTrashed' in value || 'userEditedTimestampUsec' in value)) return false;
  return ['textContent', 'textContentHtml', 'listContent', 'attachments', 'title'].some((k) => k in value);
}

/** Notes become bullets with their text or checklist inside: pinned ones first and starred, then the newest; archived ones in a list of their own. */
export function fromKeep(notes: { note: KeepNote; files?: FileRef[]; missing?: string[] }[]): Imported {
  const list = notes.filter(({ note }) => !note.isTrashed).sort((a, b) =>
    Number(b.note.isPinned ?? false) - Number(a.note.isPinned ?? false) || (b.note.userEditedTimestampUsec ?? 0) - (a.note.userEditedTimestampUsec ?? 0));
  const archive: Tree[] = [];
  const trees: Tree[] = [];
  for (const { note, files = [], missing = [] } of list) {
    const edited = Math.round((note.userEditedTimestampUsec ?? note.createdTimestampUsec ?? 0) / 1000);
    const text = (note.textContent ?? note.textContentHtml?.replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]*>/g, '') ?? '').trim();
    const title = note.title && oneLine(note.title).trim();
    const tree: Tree = title ? { text: title, children: fromText(text) } : (captured(text, 'note')[0] ?? { text: '', children: [] });
    for (const item of note.listContent ?? []) {
      if (item.text?.trim()) tree.children.push({ text: oneLine(item.text).trim(), kind: 'todo', done: item.isChecked ? edited || Date.now() : null, children: [] });
    }
    for (const { url, title: name } of note.annotations ?? []) {
      if (url && !text.includes(url)) tree.children.push({ text: name ? link(name.replace(/[[\]\n]/g, ' '), url) : url, children: [] });
    }
    // Nothing but a picture still needs something to call it.
    if (!tree.text) tree.text = files.length || note.attachments?.length ? 'Picture' : note.listContent?.length ? 'List' : '';
    if (!tree.text && !tree.children.length) continue;
    tree.text = tagged(tree.text || 'Note', (note.labels ?? []).map((l) => l.name));
    tree.files = files;
    // A file name can contain a date or a tag. Keep it literal and with the note it belongs to.
    if (missing.length) {
      const names = missing.map((name) => '`' + oneLine(name).replaceAll('`', 'ˋ') + '`');
      tree.note = [tree.note, `Missing from Keep: ${names.join(', ')}`].filter(Boolean).join('\n');
    }
    tree.collapsed = tree.children.length > 0;
    if (note.isPinned && !note.isArchived) tree.starred = edited || Date.now();
    Object.assign(tree, times(Math.round((note.createdTimestampUsec ?? 0) / 1000) || edited || undefined, edited || undefined));
    (note.isArchived ? archive : trees).push(tree);
  }
  const count = trees.length + archive.length;
  if (archive.length) trees.push({ text: 'Archive', collapsed: true, children: archive });
  return { trees, tasks: count, unread: 0 };
}

