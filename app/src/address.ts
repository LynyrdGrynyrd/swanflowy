import { formatDate, INBOX, JOURNAL, nodeLink, NOTES, openList, ROOT } from '@swanflowy/core';
import { isNative } from './data/api.ts';
import { outline } from './data/engine.ts';
import { depart } from './outline/motion.ts';
import { focusLater, isApart, TITLE } from './screen.ts';
import { CLOSED, openCapture, setPreference, ui, UNSELECTED, type Page } from './ui.ts';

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
  // They are in the menu from the beginning, and made when they are first opened.
  if (path === INBOX || path === NOTES) outline.run(openList(outline, path), { undo: false });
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
  addEventListener('popstate', readAddress);
}

/** Takes effect at once, so that the caret can be placed on the new page right after. */
export function go(where: string) {
  const isNew = location.hash !== where && !(where === '#/' && !location.hash);
  if (isNew) history.pushState(null, '', where);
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
  outline.run(openList(outline, day), { undo: false });
  go(nodeLink(day));
}

/** What is put in the journal goes to the day of today. */
export const placeFor = (id: string) => (id === JOURNAL ? formatDate(new Date()) : id);

export function setQuery(query: string) {
  const { page, root, query: before } = ui.get();
  const base = page === 'outline' ? nodeLink(root) : '#/';
  const hash = query ? found(base, query) : base;
  // Typing replaces the entry instead of filling the history with every letter.
  if (before && query) {
    history.replaceState(history.state, '', hash);
    ui.set({ query, page: 'outline', picked: null });
  } else if (query) {
    // A search shows the outline. When it is cleared, the page it began on comes back.
    history.pushState({ search: true }, '', hash);
    ui.set({ query, page: 'outline', ...UNSELECTED });
  } else if (before && (history.state as { search?: true } | null)?.search) {
    history.back();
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
  focusLater({ id, at: 'end' });
}
