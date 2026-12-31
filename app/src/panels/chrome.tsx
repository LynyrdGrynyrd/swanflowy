import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CalendarDays, CloudAlert, CloudCheck, CloudOff, Heart, House, IndentDecrease, IndentIncrease, Keyboard, Menu, Moon, MoreVertical,
  Paperclip, Plus, RefreshCw, Search, Smartphone, SquareCheck, Star, StickyNote, Sun, Undo2, X,
} from 'lucide-react';
import { agenda, INBOX, isDay, LISTS, MOMENTS, nodeLink, NOTES, openIn, ROOT, searchLink, searchOf, type Node } from '@swanflowy/core';
import { comesFrom, endSearch, linkProps, linkTo, reveal, setQuery } from '../address.ts';
import { isNative } from '../data/api.ts';
import { outline, sync, syncNow, useOutlineVersion, usePendingCount, type SyncState } from '../data/engine.ts';
import { MOD } from '../keys.ts';
import { indentRows, isBroken, outdentRows, pickFiles, setKind, shiftRows, undo } from '../outline/actions.ts';
import { addDate, commandsFor, editNote } from '../outline/commands.ts';
import { setQuiet } from '../outline/motion.ts';
import { nameOf } from '../outline/names.ts';
import { spotOf } from '../outline/spot.ts';
import { ADDED, FIXED, PLACES, type Page } from '../places.ts';
import { caretNow, focusLater, isTitle, lastPlace, live, placeOf, rowOf, selectedRows } from '../screen.ts';
import { useStore } from '../store.ts';
import { NARROW, openCapture, say, setPreference, toast, ui, UNSELECTED } from '../ui.ts';
import { useFocusIn } from '../Veil.tsx';
import { keepCaret, Music } from './Music.tsx';

const SYNC: Record<SyncState, [typeof CloudCheck, string]> = {
  local: [Smartphone, 'Kept on this phone only'], syncing: [RefreshCw, 'Syncing…'], synced: [CloudCheck, 'Everything is synced'],
  offline: [CloudOff, 'Offline. Your edits are kept here and will sync later.'], 'signed-out': [CloudAlert, 'Not signed in'], error: [CloudAlert, 'Syncing failed'],
};

function syncDetail({ state, message, diskProblem, files, fileProblem, missingAfterRestore }: ReturnType<typeof sync.get>, waiting: number, refused: number) {
  // The last keystrokes are on their way for a moment.
  const sending = state === 'synced' && waiting > refused;
  const stuck = state === 'synced' && (refused > 0 || fileProblem !== '');
  const missing = missingAfterRestore.size;
  const bad = diskProblem !== '' || stuck || (state === 'synced' && missing > 0);
  const [Icon, text] = SYNC[bad ? 'error' : state];
  const detail = diskProblem ? `This device can’t save your edits: ${diskProblem}`
    : sending ? 'Saving…'
    : stuck && refused ? `Your server did not accept ${refused} edit${refused > 1 ? 's' : ''}. They are kept on this device. Update the server, or shorten the text if it is very long.`
    : state === 'synced' && files ? `${files} attachment${files > 1 ? 's are' : ' is'} only on this device so far. ${fileProblem}`.trim()
    : state === 'synced' && missing ? `Edits synced. ${missing} ${missing === 1 ? 'file' : 'files'} still missing after restore.`
    : `${text}${message && state !== 'synced' ? ` (${message})` : ''}${waiting && state !== 'local' ? ` ${waiting} edit${waiting > 1 ? 's' : ''} waiting.` : ''}`;
  return { Icon, detail, kind: bad ? 'error' : state, complete: state === 'synced' && !bad && !waiting && !files };
}

function SyncBadge() {
  const status = useStore(sync, (s) => s);
  const { state, diskProblem } = status;
  const waiting = usePendingCount();
  const refused = useSyncExternalStore(outline.subscribe, () => outline.refusedCount);
  const { Icon, detail, kind, complete } = syncDetail(status, waiting, refused);
  // Once when the network goes, and once when it is back. In between it is tried again all the time.
  const last = useRef<SyncState>(null);
  const problem = useRef(status.fileProblem);
  const announcedFiles = useRef(false);
  useEffect(() => {
    const refusedFile = status.fileProblem && status.fileProblem !== problem.current;
    problem.current = status.fileProblem;
    if (state === last.current && !refusedFile && !(announcedFiles.current && complete)) return;
    if (state !== 'synced' && !(state === 'offline' && last.current && last.current !== state)) return;
    if (last.current && !diskProblem) {
      announcedFiles.current = state === 'synced' && status.files > 0;
      say(state === 'synced' ? detail : SYNC.offline[1]);
    }
    last.current = state;
  }, [state, diskProblem, detail, status.fileProblem, status.files, complete]);

  const check = async () => {
    if (!complete) {
      toast(detail);
      return syncNow();
    }
    // Check for other tabs' work before promising that everything is on the server.
    sync.set({ state: 'syncing' });
    const before = ui.get().toast;
    await syncNow();
    if (ui.get().toast === before) toast(syncDetail(sync.get(), outline.pendingCount, outline.refusedCount).detail);
  };
  return (
    <button className={`icon sync ${kind}`} title={detail} aria-label={detail} onClick={() => void check()}>
      <Icon size={18} />
      {kind === 'offline' && waiting > 0 && <span aria-hidden="true">{waiting > 99 ? '99+' : waiting}</span>}
    </button>
  );
}

export function TopBar() {
  const { page, root, query, quiet, sidebar } = useStore(ui, (s) => s);
  useOutlineVersion();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (field.current && field.current.value !== query) field.current.value = query;
  }, [query]);
  const trail = root === ROOT ? [] : outline.ancestors(root);
  return (
    <header className="topbar">
      <button className="icon" aria-label="Menu" title="Menu" aria-expanded={sidebar} onClick={() => setPreference({ sidebar: !ui.get().sidebar })}><Menu size={19} /></button>
      <nav className="trail" aria-label="Where you are">
        {page !== 'outline' ? <span>{PLACES[page].name}</span> : (
          <>
            <a {...linkProps('#/')} aria-label="Home" className="home">{root === ROOT ? 'Home' : <House size={16} />}</a>
            {trail.map((n) => <a key={n.id} {...linkProps(linkTo(n.id))}>{nameOf(n.id)}</a>)}
          </>
        )}
      </nav>
      <Music />
      <button className="icon add-top" aria-label="Quick add" title={`Quick add (${MOD}J)`} onClick={() => openCapture()}><Plus size={20} /></button>
      <label className={`search${query ? ' active' : ''}`}>
        <Search size={16} />
        <input
          ref={field} type="search" placeholder="Search" aria-label="Search" defaultValue={query} enterKeyHint="search" autoCapitalize="none"
          onChange={(e) => setQuery(e.target.value)}
          onFocus={(e) => { if (!spotOf(e.relatedTarget)) comesFrom(null); }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Escape') {
              e.currentTarget.value = '';
              e.currentTarget.blur();
              endSearch();
            } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
              e.preventDefault();
              // The previous results can still be on screen while the next search runs.
              const input = e.currentTarget;
              const enter = () => {
                if (document.activeElement !== input || input.value !== query) return;
                if (document.querySelector('.outline[aria-busy=true]')) requestAnimationFrame(enter);
                else document.querySelector<HTMLElement>('.rows [data-field=text]')?.focus();
              };
              enter();
            }
          }}
        />
        {query && <button aria-label="Clear search" onClick={() => { field.current!.value = ''; setQuery(''); }}><X size={15} /></button>}
      </label>
      <SyncBadge />
      {quiet && <button className="icon focus" aria-label="End Focus" title="End Focus (Esc)" onPointerDown={keepCaret} onClick={() => setQuiet(false)}><X size={19} /></button>}
    </header>
  );
}

const media = (list: MediaQueryList) => {
  const onChange = (tell: () => void) => {
    list.addEventListener('change', tell);
    return () => list.removeEventListener('change', tell);
  };
  return () => useSyncExternalStore(onChange, () => list.matches);
};
const useDark = media(matchMedia('(prefers-color-scheme: dark)'));
const useNarrow = media(NARROW);

const closeMenu = () => setPreference({ sidebar: false });

/** Behind the menu where that lies over the page: then it is a box like the others. */
function BehindMenu({ menu }: { menu: RefObject<HTMLElement | null> }) {
  useFocusIn(menu, closeMenu);
  return <div className="veil side" onClick={closeMenu} />;
}

export function Sidebar() {
  // Nobody sees it while it is closed, so it stays as it was.
  const { page, root, query, showDone, sidebar, theme, quiet } = useStore(ui, (s) => (s.sidebar ? s : null)) ?? ui.get();
  useSyncExternalStore(outline.subscribe, () => sidebar && outline.version);
  const menu = useRef<HTMLElement>(null);
  const isOver = useNarrow() && sidebar && !quiet;
  const deviceIsDark = useDark();
  const isDark = theme === 'auto' ? deviceIsDark : theme === 'dark';
  const look = isDark ? 'Light mode' : 'Dark mode';
  const marked = [...outline.walkMarked()];
  const starred = marked.filter((n) => n.starred !== null && !n.mirrorOf).sort((a, b) => a.starred! - b.starred! || outline.compare(a.id, b.id));
  const search = page === 'outline' && query && searchLink(query, root);
  const cursor = page !== 'outline' && lastPlace.cursor;
  const kept = search && starred.find((n) => searchOf(n.text) === search);
  const has = (id: string) => outline.children(ROOT).includes(id);
  const lists: Node[] = [];
  for (const id of outline.children(ROOT)) {
    const n = outline.content(id);
    if (n?.text && !(n.id in LISTS) && outline.children(n.id).length && (showDone || n.done === null)) lists.push(n);
    if (lists.length === 30) break;
  }
  const { overdue, today } = agenda(outline, new Date(), marked);
  const link = (to: string, on: boolean, icon: React.ReactNode, text: string, count = 0) => (
    <a key={to} {...linkProps(to)} aria-current={on ? 'page' : undefined}>{icon}<span>{text}</span>{count > 0 && <small>{count}</small>}</a>
  );
  const place = (at: Page, count = 0) => {
    const { name, to, icon: Icon } = PLACES[at];
    const isHere = page === 'trends' || (page === 'outline' && isDay(root)) ? at === 'journal' : page === at && (at !== 'outline' || (root === ROOT && !kept));
    return link(to, isHere, <Icon size={17} />, name, count);
  };
  const list = (id: string, count = 0) => {
    const { icon: Icon } = FIXED[id]!;
    return link(nodeLink(id), page === 'outline' && root === id, <Icon size={17} />, nameOf(id), count);
  };
  return (
    <>
      {isOver && <BehindMenu menu={menu} />}
      <aside ref={menu} className={sidebar ? 'open' : ''} inert={!sidebar} aria-label="Menu" role={isOver ? 'dialog' : undefined} aria-modal={isOver || undefined}>
        {place('outline')}
        {place('today', overdue.length + today.length)}
        {place('upcoming')}
        {list(INBOX, openIn(outline, INBOX))}
        {list(NOTES)}
        {place('ideas')}
        {place('journal')}
        {ADDED.filter(has).map((id) => list(id))}
        {has(MOMENTS) && outline.children(MOMENTS).map((id) => link(nodeLink(id), page === 'outline' && root === id, <Heart size={17} />, nameOf(id)))}
        <button onClick={() => ui.set({ addPage: true })}><Plus size={17} /><span>Add a page…</span></button>
        {cursor && outline.get(cursor.id) && !outline.isDeleted(cursor.id) && (
          <button onClick={() => { reveal(cursor.id); focusLater(cursor); }}><Undo2 size={17} /><span>Resume writing</span></button>
        )}
        {starred.length > 0 && <h2>Starred</h2>}
        {starred.map((n) => {
          const to = searchOf(n.text);
          return to ? link(to, n === kept, <Search size={15} />, nameOf(n.id)) : link(nodeLink(n.id), root === n.id, <Star size={15} />, nameOf(n.id));
        })}
        {lists.length > 0 && <h2>Lists</h2>}
        {lists.map((n) => link(nodeLink(n.id), page === 'outline' && root === n.id, <i className="dot" />, nameOf(n.id)))}
        <div className="foot">
          <label className="switch"><input type="checkbox" checked={showDone} onChange={(e) => setPreference({ showDone: e.target.checked })} />Show completed</label>
          {place('trash')}
          <div>
            {place('settings')}
            {/* Back to what the device has means following the device again. */}
            <button aria-label={look} title={look} onClick={() => setPreference({ theme: isDark !== deviceIsDark ? 'auto' : isDark ? 'light' : 'dark' })}>
              {isDark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
          {!isNative && !matchMedia('(pointer: coarse)').matches && <button onClick={() => ui.set({ help: true })}><Keyboard size={17} /><span>Keyboard and search</span></button>}
        </div>
      </aside>
    </>
  );
}

/** On a phone, writing something down is one tap away on every page. */
export function AddBubble() {
  const busy = useStore(ui, (s) => s.editing !== null || s.selection !== null || s.picked !== null || s.sidebar || s.quiet || s.page === 'settings' || s.page === 'trash');
  const isAway = useScrollsDown();
  return busy ? null : <button className="bubble" data-away={isAway || undefined} aria-label="Quick add" onClick={() => openCapture()}><Plus size={26} /></button>;
}

/** Whoever scrolls down is looking for something, and the button would lie on it. It is back with the first move up. */
function useScrollsDown() {
  const [isDown, setDown] = useState(false);
  useEffect(() => {
    let last = scrollY;
    const look = () => {
      if (Math.abs(scrollY - last) < 12 && scrollY > 0) return;
      setDown(scrollY > last && scrollY > 0);
      last = scrollY;
    };
    addEventListener('scroll', look, { passive: true });
    return () => removeEventListener('scroll', look);
  }, []);
  return isDown;
}

/** Where the page does not shrink for the keyboard of a phone, what is at the bottom is lifted by what the keyboard covers. */
export function liftAboveKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  const off = new AbortController();
  const lift = () => document.documentElement.style.setProperty('--lift', `${Math.max(0, innerHeight - vv.height - vv.offsetTop)}px`);
  for (const type of ['resize', 'scroll']) vv.addEventListener(type, lift, { signal: off.signal });
  return () => off.abort();
}

const button = (label: string, icon: React.ReactNode, act: () => void, off = false, pressed?: boolean) => (
  <button key={label} aria-label={label} title={label} disabled={off} aria-pressed={pressed} onClick={act}>{icon}</button>
);
const openMenu = (key: string) => {
  const caret = caretNow();
  ui.set({ menu: { key, x: innerWidth, y: (visualViewport?.height ?? innerHeight) - 60, back: () => caret && focusLater(caret) } });
};

/** Editing buttons above a phone's keyboard, for what a hardware keyboard has shortcuts for. */
export function Toolbar() {
  // Whether it can be outdented depends on where it is now.
  useOutlineVersion();
  const editing = useStore(ui, (s) => s.editing);
  if (!editing) return null;
  const row = rowOf(editing.key);
  if (!row) return null;
  const title = isTitle(row);
  const broken = isBroken(row);
  const todo = outline.get(row.cid)?.kind === 'todo';
  return (
    <div className="toolbar" role="toolbar" aria-label="Edit bullet" onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
      {placeOf(row) ? <>
        {button('Previous cell', <ArrowLeft size={20} />, () => outdentRows([row]))}
        {button('Next cell', <ArrowRight size={20} />, () => indentRows([row]))}
      </> : <>
        {button('Outdent', <IndentDecrease size={20} />, () => outdentRows([row]), title || !row.parent)}
        {button('Indent', <IndentIncrease size={20} />, () => indentRows([row]), title)}
      </>}
      {button('Move up', <ArrowUp size={20} />, () => shiftRows([row], -1), title)}
      {button('Move down', <ArrowDown size={20} />, () => shiftRows([row], 1), title)}
      {button('To-do', <SquareCheck size={20} />, () => setKind([row], todo ? 'bullet' : 'todo'), broken, todo)}
      {button('Date', <CalendarDays size={19} />, () => addDate(row), broken)}
      {button('Note', <StickyNote size={19} />, () => editNote(row), broken)}
      {button('Attach', <Paperclip size={19} />, () => pickFiles(row), broken)}
      {button('Undo', <Undo2 size={20} />, undo)}
      {button('More', <MoreVertical size={20} />, () => openMenu(row.key))}
    </div>
  );
}

/** What can be done with the bullets that were picked by touch, in the place of the editing buttons. */
export function PickBar() {
  // Which rows there are depends on more than what is picked.
  const { picked } = useStore(ui, (s) => s);
  useOutlineVersion();
  if (!picked) return null;
  // Those in a bullet that was folded since are left alone until they are back in sight.
  const count = picked.filter((key) => live.layout.byKey.has(key)).length;
  const rows = selectedRows();
  const commands = count ? commandsFor(rows) : [];
  return (
    <div className="toolbar" role="toolbar" aria-label="Selected bullets">
      {button('Stop selecting', <X size={20} />, () => ui.set(UNSELECTED))}
      <span role="status">{count}<span> selected</span></span>
      {['move', 'done', 'copy', 'delete'].map((id) => commands.find((c) => c.id === id)).map((c) => c && button(c.label, <c.icon size={20} />, () => c.run(rows)))}
      {count > 0 && button('More', <MoreVertical size={20} />, () => openMenu(rows[0]!.key))}
    </div>
  );
}
