import { dueIn, formatDate, IDEAS, INBOX, isDay, isPages, JOURNAL, makePlan, MOMENTS, nodeLink, NOTES, openList, parseWhen, planOf, ROOT, searchLink, type Node } from '@swanflowy/core';
import { isNative } from './data/api.ts';
import { outline } from './data/engine.ts';
import { depart, setQuiet } from './outline/motion.ts';
import { PLACES, type Page } from './places.ts';
import { focusLater, isApart, suggest, TITLE, type FocusTarget } from './screen.ts';
import { CLOSED, closeBox, isNarrow, openBox, openCapture, setPreference, ui, UNSELECTED, type PartName } from './ui.ts';

// Where we are is kept in the address, so that Back works.

/** On a phone, what is due today comes first; the outline is for when there is time. */
export const START = isNative || isNarrow() ? '#/today' : '#/';

/** The bullet of the address, while this device does not have it. */
let awaited = '';

function readAddress() {
  let [path = '', params] = location.hash.replace(/^#\/?/, '').split('?');
  if (path === 'agenda') path = 'upcoming'; // its name in version 0.1
  if (path === 'add') {
    // For shortcuts and other programs: "#/add?as=idea&text=…"
    const given = new URLSearchParams(params);
    const text = given.get('text') ?? undefined;
    const as = text && isPages(text) ? 'idea' : given.get('as');
    history.replaceState(null, '', START);
    [path, params] = [START.slice(2), undefined];
    openCapture({ as: as === 'note' || as === 'idea' ? as : 'todo', text, voice: given.has('voice') });
  }
  const query = new URLSearchParams(params).get('q') ?? '';
  // The old Home bookmark opens Notes. A search without a path still covers every page.
  if (!path && !query) path = NOTES;
  // They are in the menu or the calendar from the beginning, and made when something is put in them.
  outline.preview(() => {
    if (path === INBOX || (path === NOTES && !outline.get(path))) return openList(outline, path);
    if (!isDay(path) || outline.get(path)) return [];
    // Visiting a missing day must not restore its journal.
    const day = openList(outline, path);
    return outline.get(JOURNAL) && outline.isDeleted(JOURNAL) ? day.filter((d) => d.t === 'create') : day;
  });
  const page = Object.hasOwn(PLACES, path) ? path as Page : 'outline';
  const id = page === 'outline' && path ? outline.contentId(path) : ROOT;
  const root = id === ROOT || outline.get(id) !== undefined ? id : ROOT;
  awaited = root === id ? '' : id;
  if (page === 'outline' && ui.get().page === 'outline') depart(ui.get().root, root);
  ui.set({
    page, root, query, from: (history.state as { from?: string } | null)?.from ?? root, ...UNSELECTED, ...CLOSED, closing: null,
    ...(isNarrow() ? { sidebar: false } : {}),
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
  // A link can be quicker than what it leads to. Whoever began something else meanwhile stays there.
  outline.subscribe(() => {
    if (!awaited || !outline.get(awaited)) return;
    awaited = '';
    if (!ui.get().editing && !isCovered()) readAddress();
  });
}

// ---- what lies over the page ----------------------------------------------------

/** A search in it is another page: Back clears that first. */
const isQuiet = () => ui.get().quiet && !ui.get().query;
const isCovered = () => { const s = ui.get(); return openBox() !== null || (s.sidebar && isNarrow()) || s.picked !== null || isQuiet(); };

/** Closes what lies over the page, the last one first. False when there was nothing. */
export function closeTop(): boolean {
  const s = ui.get();
  if (suggest.get().items.length) suggest.set({ items: [] });
  else if (openBox()) closeBox();
  else if (s.sidebar && isNarrow()) setPreference({ sidebar: false });
  else if (s.selection || s.picked) ui.set(UNSELECTED);
  else if (isQuiet()) setQuiet(false);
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

/** Whether a link that is clicked like this is for the browser, which opens it in another tab or window. */
export const isForBrowser = (e: Pick<MouseEvent, 'metaKey' | 'ctrlKey' | 'shiftKey'>) => e.metaKey || e.ctrlKey || e.shiftKey;

/** For a link to another page of the app. */
export const linkProps = (to: string) => ({
  href: to,
  onClick: (e: React.MouseEvent) => {
    if (isForBrowser(e)) return;
    e.preventDefault();
    go(to);
  },
});

/** With one part of the settings open. */
export function openSettings(part: PartName) {
  ui.set({ part });
  go('#/settings');
}

/** The ideas have a page that shows all of them, wherever they are. */
export const linkTo = (id: string) => (id === IDEAS ? '#/ideas' : nodeLink(id));

/** Open a bullet as its own page. */
export function openBullet(id: string, focus?: 'end') {
  go(linkTo(outline.contentId(id)));
  if (focus) focusLater({ id: TITLE, key: TITLE, at: focus });
}

/** Treat a whole date as a destination. A clock time alone is not a day. */
export function dayNamed(text: string) {
  const day = parseWhen(text);
  return day && isDay(day) ? day : null;
}

/** Opens a day of the journal, also one that has nothing yet. */
export function openDay(day: string) {
  // It may be in the trash.
  if (outline.get(day)) outline.run(openList(outline, day), { undo: false });
  go(nodeLink(day));
}

/** Opens the plan of a day. From then on there is one, and that is nothing to undo. */
export function openPlan(day: string) {
  outline.run(makePlan(outline, day), { undo: false });
  go(nodeLink(planOf(day)));
}

/** What is put in the journal goes to the day of today. */
export const placeFor = (id: string) => (id === JOURNAL ? formatDate(new Date()) : id);

export function setQuery(query: string) {
  const { root, query: before } = ui.get();
  const hash = searchLink(query, before ? root : ROOT);
  // Typing replaces the entry instead of filling the history with every letter.
  const isOver = covered !== null;
  covered = isOver && before && query ? hash : null;
  if (before && query) {
    history.replaceState(history.state, '', hash);
  } else if (query) {
    // It looks everywhere. When it is cleared, the page it began on comes back.
    history[isOver ? 'replaceState' : 'pushState']({ search: true, from: root }, '', hash);
  } else if (before && (history.state as { search?: true } | null)?.search) {
    return history.go(isOver ? -2 : -1);
  } else {
    history.replaceState(null, '', hash);
  }
  readAddress();
}

/** Where the caret was before it went to the search. */
let before: FocusTarget | null = null;
export const comesFrom = (place: FocusTarget | null) => { if (!ui.get().query) before = place; };

/** Clears the search, and puts the caret back. */
export function endSearch() {
  setQuery('');
  const back = () => {
    if (!before) return;
    // An empty note only has an editor while it is being written in.
    if (before.field === 'note' && before.key) ui.set({ editing: { key: before.key, field: 'note' } });
    focusLater(before);
  };
  // When clearing it means to go back in the history, that takes a moment.
  if (ui.get().query) addEventListener('popstate', back, { once: true });
  else back();
}

/** Limits the search to a bullet and what is in it, or not. */
export function searchIn(id: string) {
  const { from, query } = ui.get();
  const hash = searchLink(query, id);
  if (covered !== null) covered = hash;
  history.replaceState({ ...history.state, from }, '', hash);
  readAddress();
}

/** Show a bullet where it lives, and put the caret in it. */
export function reveal(id: string) {
  const node = outline.get(id);
  if (!node || outline.isDeleted(id)) return;
  // These have a page of their own instead of a row.
  if (node.parent === JOURNAL || node.parent === IDEAS || node.parent === MOMENTS || isApart(id)) return go(linkTo(id));
  go(nodeLink(node.parent));
  if (node.done !== null && !ui.get().showDone) setPreference({ showDone: true });
  focusLater({ id, at: endOf(node) });
}

/** Where to go on writing: in front of the date, when that is the last thing. */
function endOf(node: Node): number | 'end' {
  const due = dueIn(node);
  return due?.field === 'text' && !node.text.slice(due.end).trim() ? node.text.slice(0, due.start).trimEnd().length : 'end';
}
