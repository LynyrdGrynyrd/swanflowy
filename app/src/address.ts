import { dueIn, formatDate, INBOX, isDay, JOURNAL, nodeLink, NOTES, openList, ROOT, type Node } from '@swanflowy/core';
import { isNative } from './data/api.ts';
import { outline } from './data/engine.ts';
import { depart } from './outline/motion.ts';
import { suggest } from './outline/suggest.ts';
import { focusLater, isApart, TITLE } from './screen.ts';
import { CLOSED, closeBox, openBox, openCapture, setPreference, ui, UNSELECTED, type Page } from './ui.ts';

// Where we are is kept in the address, so that Back works.

const PAGES: readonly string[] = ['today', 'upcoming', 'ideas', 'journal', 'trash', 'settings'];

/** On a phone, what is due today comes first; the outline is for when there is time. */
export const START = isNative || innerWidth <= 900 ? '#/today' : '#/';

function readAddress() {
  let [path = '', params] = location.hash.replace(/^#\/?/, '').split('?');
  if (path === 'agenda') path = 'upcoming'; // its name in version 0.1
  if (path === 'add') {
    // For shortcuts and other programs: "#/add?as=idea&text=…"
    const given = new URLSearchParams(params);
    const as = given.get('as');
    history.replaceState(null, '', START);
    [path, params] = [START.slice(2), undefined];
    openCapture({ as: as === 'note' || as === 'idea' ? as : 'todo', text: given.get('text') ?? undefined, voice: given.has('voice') });
  }
  // They are in the menu or the calendar from the beginning, and made when something is put in them.
  outline.preview(() => (path === INBOX || path === NOTES || (isDay(path) && !outline.get(path)) ? openList(outline, path) : []));
  const page = (PAGES.includes(path) ? path : 'outline') as Page;
  const id = page === 'outline' && path ? outline.contentId(path) : ROOT;
  const root = id === ROOT || outline.get(id) !== undefined ? id : ROOT;
  if (page === 'outline' && ui.get().page === 'outline') depart(ui.get().root, root);
  ui.set({
    page, root, query: new URLSearchParams(params).get('q') ?? '', ...UNSELECTED, ...CLOSED,
    ...(innerWidth <= 900 ? { sidebar: false } : {}),
  });
}

export function startNavigation() {
  if (!location.hash && START !== '#/') history.replaceState(null, '', START);
  readAddress();
  // Back, forward, and links opened by the browser itself. The browser restores the scroll position.
  addEventListener('popstate', () => {
    if (wentBack()) return;
    readAddress();
    if ((history.state as { over?: true } | null)?.over) covered = location.hash;
  });
  if (!isNative) ui.subscribe(guard);
}

// ---- what lies over the page ----------------------------------------------------

const isNarrow = () => innerWidth <= 900;
const isCovered = () => { const s = ui.get(); return openBox() !== null || (s.sidebar && isNarrow()) || s.picked !== null; };

/** Closes what lies over the page, the last one first. False when there was nothing. */
export function closeTop(): boolean {
  const s = ui.get();
  if (suggest.get().items.length) suggest.set({ items: [] });
  else if (openBox()) closeBox();
  else if (s.sidebar && isNarrow()) setPreference({ sidebar: false });
  else if (s.selection || s.picked) ui.set(UNSELECTED);
  else return false;
  return true;
}

/**
 * In a browser, Back closes what lies over the page before it leaves it. That takes an entry of its own in the history,
 * with the same address. This is the address while we are on that entry. When something is closed in another way we stay
 * on it: the next box uses it, the next page takes its place, and Back skips it.
 */
let covered: string | null = null;

function guard() {
  if (covered !== null || !isCovered()) return;
  history.pushState({ ...history.state, over: true }, '');
  covered = location.hash;
}

/** Whether the browser went back from the entry for a box, and not to another page. */
function wentBack(): boolean {
  const isBack = covered !== null && covered === location.hash;
  covered = null;
  if (!isBack) return false;
  if (!closeTop()) history.back();
  else guard();
  return true;
}

/** Takes effect at once, so that the caret can be placed on the new page right after. */
export function go(where: string) {
  const isNew = location.hash !== where && !(where === '#/' && !location.hash);
  if (isNew) history[covered === null ? 'pushState' : 'replaceState'](null, '', where);
  if (isNew) covered = null;
  readAddress();
  if (isNew) scrollTo({ top: 0 });
}

/** With one part of the settings open. */
export function openSettings(part: string) {
  ui.set({ part });
  go('#/settings');
}

/** Open a bullet as its own page. */
export function openBullet(id: string, focus?: 'end') {
  go(nodeLink(outline.contentId(id)));
  if (focus) focusLater({ id: TITLE, key: TITLE, at: focus });
}

/** Opens a day of the journal, also one that has nothing yet. */
export function openDay(day: string) {
  // It may be in the trash.
  if (outline.get(day)) outline.run(openList(outline, day), { undo: false });
  go(nodeLink(day));
}

/** What is put in the journal goes to the day of today. */
export const placeFor = (id: string) => (id === JOURNAL ? formatDate(new Date()) : id);

export function setQuery(query: string) {
  const { page, root, query: before } = ui.get();
  const base = page === 'outline' ? nodeLink(root) : '#/';
  const hash = query ? found(base, query) : base;
  // Typing replaces the entry instead of filling the history with every letter.
  const isOver = covered !== null;
  covered = isOver && before && query ? hash : null;
  if (before && query) {
    history.replaceState(history.state, '', hash);
    ui.set({ query, page: 'outline', picked: null });
  } else if (query) {
    // A search shows the outline. When it is cleared, the page it began on comes back.
    history[isOver ? 'replaceState' : 'pushState']({ search: true }, '', hash);
    ui.set({ query, page: 'outline', ...UNSELECTED });
  } else if (before && (history.state as { search?: true } | null)?.search) {
    history.go(isOver ? -2 : -1);
  } else {
    history.replaceState(null, '', hash);
    ui.set({ query: '', picked: null });
  }
}

const found = (base: string, query: string) => `${base}?${new URLSearchParams({ q: query })}`;
/** The same search in the whole outline, instead of in the opened bullet. */
export const searchEverywhere = () => go(found('#/', ui.get().query));

/** Show a bullet where it lives, and put the caret in it. */
export function reveal(id: string) {
  const node = outline.get(id);
  if (!node || outline.isDeleted(id)) return;
  // These have a page of their own instead of a row.
  if (node.parent === JOURNAL || isApart(id)) return go(nodeLink(id));
  go(nodeLink(node.parent));
  if (node.done !== null && !ui.get().showDone) setPreference({ showDone: true });
  focusLater({ id, at: endOf(node) });
}

/** Where to go on writing: in front of the date, when that is the last thing. */
function endOf(node: Node): number | 'end' {
  const due = dueIn(node);
  return due?.field === 'text' && !node.text.slice(due.end).trim() ? node.text.slice(0, due.start).trimEnd().length : 'end';
}
