import { nodeLink, ROOT, siblingsBetween, type Capture, type Draft, type Layout, type Row, type SearchResult, type TextField } from '@swanflowy/core';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { isNative } from './data/api.ts';
import { outline } from './data/engine.ts';
import { createStore } from './store.ts';

export type Page = 'outline' | 'today' | 'upcoming' | 'ideas' | 'trash' | 'settings';
export type Theme = 'auto' | 'light' | 'dark';

export interface PickerRequest {
  mode: 'jump' | 'move' | 'mirror' | 'add';
  ids: string[];
}

/** The box for writing something down quickly. */
export interface CaptureRequest {
  as: Capture;
  /** The bullet to put it in; the inbox or the list of ideas when absent. */
  to?: string;
  /** To-dos without a date of their own are for today. */
  today?: boolean;
  text?: string;
  files?: File[];
  /** Start listening right away. */
  voice?: boolean;
  /** Tells a new request from a changed one. */
  n?: number;
}

export interface UiState {
  page: Page;
  /** The bullet that is opened as the top of the page. */
  root: string;
  query: string;
  showDone: boolean;
  theme: Theme;
  sidebar: boolean;
  /** First and last selected row; null while editing text normally. */
  selection: { anchor: string; head: string } | null;
  menu: { key: string; x: number; y: number } | null;
  picker: PickerRequest | null;
  /** `seen` is the text that `start` and `end` are about; it may change while the dialog is open. */
  datePicker: { key: string; field: TextField; seen: string; start: number; end: number; value: string | null; repeat: string | null } | null;
  capture: CaptureRequest | null;
  help: boolean;
  /** The text being edited. */
  editing: { key: string; field: TextField } | null;
  toast: { text: string; action?: { label: string; run: () => void } } | null;
  /** Bumped when something outside the outline changes what is shown. */
  tick: number;
}

const saved = (key: string) => {
  try {
    return localStorage.getItem(`swanflowy.${key}`);
  } catch {
    return null;
  }
};
const save = (key: string, value: string) => {
  try {
    localStorage.setItem(`swanflowy.${key}`, value);
  } catch { /* only a preference */ }
};

/** The boxes that lie over the page, all closed. The quick box is not one of them: it stays open below the others. */
const CLOSED = { menu: null, picker: null, datePicker: null, help: false } satisfies Partial<UiState>;

export const ui = createStore<UiState>({
  ...CLOSED, page: 'outline', root: ROOT, query: '', showDone: saved('showDone') !== 'no', theme: (saved('theme') as Theme | null) ?? 'auto',
  sidebar: saved('sidebar') !== 'no' && innerWidth > 1100, selection: null, capture: null, editing: null, toast: null, tick: 0,
});

/** The box on top, if one is open. Keys are for that one then, and not for the bullets behind it. */
export function openBox(): keyof typeof CLOSED | 'capture' | null {
  const state = ui.get();
  return (Object.keys(CLOSED) as (keyof typeof CLOSED)[]).find((box) => state[box]) ?? (state.capture && 'capture');
}

export const closeBox = () => ui.set(openBox() === 'capture' ? { capture: null } : CLOSED);

/** What is on screen right now. Set by the outline view; read by keyboard and pointer handlers. */
export const live: { layout: Layout; search: SearchResult | null } = {
  layout: { rows: [], boards: new Map(), byKey: new Map() }, search: null,
};

/** Bullets checked off a moment ago: shown a little longer, so that they do not vanish under the finger. */
export const linger = new Set<string>();

export const TITLE = 'title';

export const redraw = () => ui.set({ tick: ui.get().tick + 1 });

export function applyTheme() {
  const { theme } = ui.get();
  if (theme === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  // The clock and battery at the top of a phone have to stay readable.
  if (isNative) void SystemBars.setStyle({ style: { auto: SystemBarsStyle.Default, light: SystemBarsStyle.Light, dark: SystemBarsStyle.Dark }[theme] });
}

export function setPreference(patch: Partial<Pick<UiState, 'showDone' | 'theme' | 'sidebar'>>) {
  ui.set(patch);
  if (patch.showDone !== undefined) save('showDone', patch.showDone ? 'yes' : 'no');
  if (patch.sidebar !== undefined) save('sidebar', patch.sidebar ? 'yes' : 'no');
  if (patch.theme !== undefined) {
    save('theme', patch.theme);
    applyTheme();
  }
}

// ---- toasts --------------------------------------------------------------------

let toastTimer: ReturnType<typeof setTimeout>;
export function toast(text: string, action?: { label: string; run: () => void }, ms = 6000) {
  clearTimeout(toastTimer);
  ui.set({ toast: { text, action } });
  if (ms) toastTimer = setTimeout(() => ui.set({ toast: null }), ms);
}

// ---- where we are, kept in the address so that Back works ---------------------------

const PAGES: readonly string[] = ['today', 'upcoming', 'ideas', 'trash', 'settings'];

function readAddress() {
  let [path = '', params] = location.hash.replace(/^#\/?/, '').split('?');
  if (path === 'agenda') path = 'upcoming'; // its name in version 0.1
  if (path === 'add') {
    // For shortcuts and other programs: "#/add?as=idea&text=…"
    const given = new URLSearchParams(params);
    const as = given.get('as');
    history.replaceState(null, '', '#/');
    [path, params] = ['', undefined];
    openCapture({ as: as === 'note' || as === 'idea' ? as : 'todo', text: given.get('text') ?? undefined, voice: given.has('voice') });
  }
  const page = (PAGES.includes(path) ? path : 'outline') as Page;
  const id = page === 'outline' && path ? outline.contentId(path) : ROOT;
  const known = id === ROOT || outline.get(id) !== undefined;
  ui.set({
    page, root: known ? id : ROOT, query: new URLSearchParams(params).get('q') ?? '', selection: null, ...CLOSED,
    ...(innerWidth <= 900 ? { sidebar: false } : {}),
  });
}

export function startNavigation() {
  readAddress();
  // Back, forward, and links opened by the browser itself. The browser restores the scroll position.
  addEventListener('popstate', readAddress);
}

let captures = 0;
/** Opens the quick box, set up for the page it is opened from. */
export function openCapture(request?: CaptureRequest) {
  const { page, root } = ui.get();
  ui.set({ capture: { n: ++captures, ...(request ?? (page === 'ideas' ? { as: 'idea' } : page === 'today' ? { as: 'todo', today: true } : root === ROOT ? { as: 'todo' } : { as: 'todo', to: root })) } });
}

/** Takes effect at once, so that the caret can be placed on the new page right after. */
export function go(where: string) {
  if (location.hash !== where && !(where === '#/' && !location.hash)) {
    history.pushState(null, '', where);
    scrollTo({ top: 0 });
  }
  readAddress();
}

/** Open a bullet as its own page. */
export function openBullet(id: string, focus?: 'end') {
  go(nodeLink(outline.contentId(id)));
  if (focus) focusLater({ id: TITLE, key: TITLE, at: focus });
}

export function setQuery(query: string) {
  const { page, root, query: before } = ui.get();
  const base = page === 'outline' ? nodeLink(root) : '#/';
  const hash = query ? `${base}?${new URLSearchParams({ q: query })}` : base;
  // Typing replaces the entry instead of filling the history with every letter.
  if (before && query) {
    history.replaceState(null, '', hash);
    ui.set({ query, page: 'outline' });
  } else if (query) {
    history.pushState(null, '', hash);
    ui.set({ query, page: 'outline', selection: null });
  } else {
    history.replaceState(null, '', hash);
    ui.set({ query: '' });
  }
}

/** Show a bullet where it lives, and put the caret in it. */
export function reveal(id: string) {
  const node = outline.get(id);
  if (!node || outline.isDeleted(id)) return;
  go(nodeLink(node.parent));
  if (node.done !== null && !ui.get().showDone) setPreference({ showDone: true });
  focusLater({ id, at: 'end' });
}

// ---- caret ------------------------------------------------------------------------

export interface FocusTarget {
  id: string;
  /** Preferred row when the bullet is shown in several places. */
  key?: string;
  field?: TextField;
  at?: number | 'end';
}
let wanted: FocusTarget | null = null;

export function focusLater(target: FocusTarget) {
  // Only the outline has a caret to place.
  if (ui.get().page !== 'outline') return;
  wanted = target;
  redraw();
}

export function takeFocus(): FocusTarget | null {
  const target = wanted;
  wanted = null;
  return target;
}

export const peekFocus = () => wanted;

// ---- editing ---------------------------------------------------------------------

export function run(drafts: Draft[], focus?: FocusTarget): boolean {
  if (!drafts.length) return false;
  for (const d of drafts) if (d.t === 'create' || d.t === 'move') live.search?.keep.add(d.id);
  outline.run(drafts);
  if (focus) focusLater(focus);
  return true;
}

/** Bullets the user cannot see should not get in the way of moving others. */
export const visible = (id: string) => ui.get().showDone || linger.has(id) || outline.content(id)?.done === null;

export function rowOf(key: string): Row | undefined {
  const { root, page } = ui.get();
  if (page !== 'outline') {
    // Lists such as Today name a bullet by its id. The actions for rows work on this.
    return outline.get(key) && { key, id: key, cid: key, depth: 0, parent: null, hasChildren: false, open: false, loop: false, board: false };
  }
  if (key !== TITLE) return live.layout.byKey.get(key);
  return { key, id: root, cid: root, depth: -1, parent: null, hasChildren: false, open: true, loop: false, board: false };
}

/** The bullets that are selected as a whole. */
export function selectedRows(): Row[] {
  const { selection } = ui.get();
  const a = selection && live.layout.byKey.get(selection.anchor);
  const b = selection && live.layout.byKey.get(selection.head);
  return a && b ? siblingsBetween(live.layout.byKey.values(), a, b) : [];
}
