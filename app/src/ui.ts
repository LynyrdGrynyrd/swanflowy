import { isDay, isMoments, isPlan, LIST_FOR, NOTES, OWN, ROOT, type Capture, type CheckIn, type FileRef, type LOOK_UPS, type LookUpId, type TextField } from '@swanflowy/core';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { isNative, messageOf } from './data/api.ts';
import { outline } from './data/engine.ts';
import { ADDED, type Page } from './places.ts';
import { createStore } from './store.ts';

export type TextSize = 'standard' | 'large' | 'extra-large';
export type Theme = 'auto' | 'light' | 'dark';
/** The parts of the settings, by their titles. */
export type PartName = 'Your server' | 'Appearance' | 'Read saved drafts' | 'Reminders' | 'Add from anywhere' | 'Lock' | 'Save a web page' | 'Calendars' | 'Google' | 'Weather' | 'Links' | 'Voice notes'
  | 'LubeLogger' | (typeof LOOK_UPS)[LookUpId] | 'Other services' | 'Backups' | 'Copy and export' | 'Import and restore' | 'Signing in' | 'Signed-in devices' | 'Agents';

export type PickerRequest = {
  ids: string[];
  undoKey?: symbol;
} & ({ mode: 'jump' | 'move' | 'mirror' | 'add' } | { mode: 'link'; insert: (href: string) => void });

/** The box for writing something down quickly. */
export interface CaptureRequest {
  as: Capture;
  /** The bullet to put it in; when absent, the list for what it is. */
  to?: string;
  /** To-dos without a date of their own are for today. */
  today?: boolean;
  text?: string;
  /** A journal entry begun from the calendar. Edits still belong to this device. */
  appointment?: string;
  files?: File[];
  unreadable?: number;
  /** The question of the journal that this answers. */
  answers?: Pick<CheckIn, 'key' | 'question'>;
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
  /** The bullet whose page a search began on, or that it is limited to. */
  from: string;
  showDone: boolean;
  theme: Theme;
  textSize: TextSize;
  sidebar: boolean;
  /** Only the page, without the menu and the bars. The app calls it Focus. */
  quiet: boolean;
  /** First and last selected row; null while editing text normally. */
  selection: { anchor: string; head: string } | null;
  /** The keys of the rows selected one by one, by touch; null while a tap does what it normally does. */
  picked: string[] | null;
  /** With `all`, everything that can be done, and not only what is used most. `back` goes on with writing where the caret was. */
  menu: { key: string; x: number; y: number; all?: boolean; back?: () => void } | null;
  picker: PickerRequest | null;
  /** `seen` is the text that `start` and `end` are about; it may change while the dialog is open. */
  datePicker: { ids?: string[]; key: string; field: TextField; seen: string; start: number; end: number; date: string | null; repeat: string | null; atDeadline?: boolean; undoKey?: symbol } | null;
  /** The key of the row whose earlier versions are shown. */
  history: string | null;
  /** The to-do that is changed on a page like Today. */
  sheet: string | null;
  /** The check-in that is being changed, or a new one. */
  checkIn: { id?: string } | null;
  /** Writing down a fill-up, for this car or that of last time. */
  fillUp: { car?: string } | null;
  /** A new card or account, for this page. */
  newCard: string | null;
  /** The bullet that an event for Google Calendar is filled in from. */
  newEvent: string | null;
  template: string | null;
  reference: string | null;
  referenceDialog: boolean;
  /** Choosing a page to add to the menu. */
  addPage: boolean;
  allLinks: boolean;
  renameTag: boolean;
  replace: boolean;
  sortList: boolean;
  reorder: boolean;
  /** The page with goals or values that begins again. */
  newYear: string | null;
  /** When it began, while the day is being closed. That says which day it is, also after midnight. */
  closing: Date | null;
  capture: CaptureRequest | null;
  shares: CaptureRequest[];
  /** Back and Escape both wait until the files are on this device. */
  savingCapture?: CaptureRequest;
  /** The picture that is shown on the whole screen. */
  picture: FileRef | null;
  help: boolean;
  /** The text being edited. */
  editing: { key: string; field: TextField } | null;
  toast: { text: string; action?: ToastAction } | null;
  /** The part of the settings to open there. */
  part: PartName | '';
  /** Bumped when something outside the outline changes what is shown. */
  tick: number;
  /** Place the caret again in the editor already on screen. */
  refocus: number;
}

/** Small things that this device remembers. Not all browsers allow it, and nothing depends on it. */
export const saved = (key: string) => {
  try {
    return localStorage.getItem(`swanflowy.${key}`);
  } catch {
    return null;
  }
};
export const save = (key: string, value: string) => {
  try {
    localStorage.setItem(`swanflowy.${key}`, value);
  } catch { /* it is asked again next time */ }
};

/** The boxes that lie over the page, all closed, the lowest last. Two are not among them: the quick box stays open below the others, and the end of the day below that. */
export const CLOSED = { menu: null, picker: null, datePicker: null, history: null, checkIn: null, fillUp: null, newCard: null, newEvent: null, template: null, referenceDialog: false, addPage: false, allLinks: false, renameTag: false, replace: false, sortList: false, reorder: false, newYear: null, picture: null, help: false, sheet: null } satisfies Partial<UiState>;

/** Nothing selected, in either way. */
export const UNSELECTED = { selection: null, picked: null } satisfies Partial<UiState>;

const size = saved('textSize');
export const ui = createStore<UiState>({
  textSize: size === 'large' || size === 'extra-large' ? size : 'standard',
  ...CLOSED, ...UNSELECTED, reference: null, page: 'outline', root: ROOT, query: '', from: ROOT, showDone: saved('showDone') !== 'no', theme: (saved('theme') as Theme | null) ?? 'auto',
  sidebar: saved('sidebar') !== 'no' && innerWidth > 1100, quiet: false, capture: null, shares: [], closing: null, editing: null, toast: null, part: '', tick: 0, refocus: 0,
});

/** The box on top, if one is open. Keys are for that one then, and not for the bullets behind it. */
export function openBox(): keyof typeof CLOSED | 'capture' | 'closing' | null {
  const state = ui.get();
  return (Object.keys(CLOSED) as (keyof typeof CLOSED)[]).find((box) => state[box]) ?? (state.capture ? 'capture' : state.closing && 'closing');
}

export function closeBox() {
  const box = openBox();
  if (box === 'capture') return closeCapture();
  if (box) ui.set({ [box]: box === 'closing' ? null : CLOSED[box] });
}

export const redraw = () => ui.set({ tick: ui.get().tick + 1 });

export function applyTheme() {
  const { theme, textSize } = ui.get();
  document.documentElement.dataset.textSize = textSize;
  if (theme === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  // The clock and battery at the top of a phone have to stay readable.
  if (isNative) void SystemBars.setStyle({ style: { auto: SystemBarsStyle.Default, light: SystemBarsStyle.Light, dark: SystemBarsStyle.Dark }[theme] });
}

/** Where the menu lies over the page. What is done to it there says nothing about a wide window. */
export const NARROW = matchMedia('(max-width: 900px)');
export const isNarrow = () => NARROW.matches;
export const usesTouch = () => isNative || matchMedia('(pointer: coarse)').matches;

export function setPreference(patch: Partial<Pick<UiState, 'showDone' | 'theme' | 'textSize' | 'sidebar'>>) {
  ui.set(patch);
  if (patch.showDone !== undefined) save('showDone', patch.showDone ? 'yes' : 'no');
  if (patch.sidebar !== undefined && !isNarrow()) save('sidebar', patch.sidebar ? 'yes' : 'no');
  if (patch.theme !== undefined) save('theme', patch.theme);
  if (patch.textSize !== undefined) save('textSize', patch.textSize);
  if (patch.theme !== undefined || patch.textSize !== undefined) applyTheme();
}

// ---- said aloud ----------------------------------------------------------------

/** `n` tells a message from the same one before it. */
export const said = createStore({ text: '', n: 0 });
/** For screen readers: what changed, when it is not where the caret is and nothing else says it, like a toast. */
export const say = (text: string) => said.set({ text, n: said.get().n + 1 });

// ---- toasts --------------------------------------------------------------------

interface ToastAction { label: string; run: () => void; hideInDialog?: boolean }

let toastTimer: ReturnType<typeof setTimeout>;
export function toast(text: string, action?: ToastAction, ms = 6000) {
  clearTimeout(toastTimer);
  ui.set({ toast: { text, action } });
  if (ms) toastTimer = setTimeout(endToast, ms);
}

/** Not while somebody is about to press its button. */
function endToast() {
  if (document.querySelector('.toast:is(:hover, :focus-within)')) toastTimer = setTimeout(endToast, 1000);
  else ui.set({ toast: null });
}

/** Undo takes back the last edit. After another one, that is not what the message says any more. */
export const dropUndo = () => void (ui.get().toast?.action?.label === 'Undo' && ui.set({ toast: null }));

export const fail = (error: unknown, otherwise?: string) => toast(messageOf(error, otherwise));

// ---- the quick box --------------------------------------------------------------

let captures = 0;
function captureFor({ page, root }: UiState): CaptureRequest {
  if (page === 'ideas') return { as: 'idea' };
  if (page === 'today') return { as: 'todo', today: true };
  const kind = root === NOTES ? 'todo' : OWN[root]?.takes;
  return kind || root === ROOT ? { as: kind ?? 'todo' } : { as: isDay(root) || isPlan(root) || ADDED.includes(root) || isMoments(outline, root) || outline.isInside(root, NOTES) ? 'note' : 'todo', to: root };
}

/** A draft moved from Today belongs to the chosen list. Keep the date and explicit destination with its words. */
export function captureKey(request = captureFor(ui.get())) {
  const place = request.to === ROOT ? LIST_FOR.todo : request.to ?? LIST_FOR[request.as];
  return JSON.stringify([place, request.to ? undefined : request.today, request.answers?.key]);
}

/** Opens the quick box, set up for the page it is opened from. */
export function openCapture(request?: CaptureRequest) {
  const state = ui.get();
  const next = { n: ++captures, ...(request ?? captureFor(state)) };
  if (state.capture) {
    // A shortcut can bring the open box forward. A share brings words or files of its own.
    if (next.text !== undefined || next.files) ui.set({ shares: [...state.shares, next] });
    return;
  }
  ui.set({ ...CLOSED, capture: next });
}

export function closeCapture() {
  const { capture, savingCapture, shares } = ui.get();
  if (!capture || savingCapture === capture) return;
  const [next, ...rest] = shares;
  ui.set({ capture: next ?? null, shares: rest });
}
