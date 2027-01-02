import { Component, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { App as NativeApp } from '@capacitor/app';
import { formatDate, isDay, isMoments, isPlan, PRIVATE, ROOT } from '@swanflowy/core';
import { closeTop, endSearch, go, linkTo, openBullet, reveal, setQuery, START } from './address.ts';
import { remember } from './recent.ts';
import { isNative } from './data/api.ts';
import { askServer, disk, outline, sync, syncNow, useOutlineVersion } from './data/engine.ts';
import { isLost, keepGoing } from './focus.ts';
import { goesUp, hasMod, isTyping, opens } from './keys.ts';
import { Later } from './Later.tsx';
import { redo, undo } from './outline/actions.ts';
import { linkPicker } from './outline/links.ts';
import { setQuiet } from './outline/motion.ts';
import { nameOf } from './outline/names.ts';
import { OutlineView } from './outline/OutlineView.tsx';
import { activeSpot } from './outline/spot.ts';
import { CaptureBox } from './panels/Capture.tsx';
import { AddBubble, liftAboveKeyboard, PickBar, Sidebar, Toolbar, TopBar } from './panels/chrome.tsx';
import type { Ways } from './panels/Connect.tsx';
import { Enlarged } from './panels/Enlarged.tsx';
import { ContextMenu, Picker, SuggestList, Toast } from './panels/overlays.tsx';
import { NewYear } from './panels/NewYear.tsx';
import { MissingFiles, NotSynced } from './panels/NotSynced.tsx';
import { OnlyHere } from './panels/OnlyHere.tsx';
import { Sheet } from './panels/Sheet.tsx';
import { PLACES, type Page } from './places.ts';
import { caretNow, focusLater, isApart, isTitle, selectedRows } from './screen.ts';
import { useStore } from './store.ts';
import { CLOSED, openBox, openCapture, setPreference, ui, UNSELECTED } from './ui.ts';
import { isCovered, onePress, Veil } from './Veil.tsx';

type Gate = 'checking' | 'sign-in' | 'welcome' | 'open';

/** If drawing the page ever fails, say so instead of showing nothing. Edits are already stored by then. */
export class Safety extends Component<{ children: React.ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <main className="welcome">
        <h1>Something went wrong</h1>
        <p>Your outline is safe on this device. Reloading usually helps; if this page returns, go to the start of the outline.</p>
        <p className="error">{error.message}</p>
        <div className="buttons">
          <button className="primary" onClick={() => location.reload()}>Reload</button>
          <button onClick={() => { location.hash = '#/'; location.reload(); }}>Go to the start</button>
        </div>
      </main>
    );
  }
}

export function App() {
  const [gate, setGate] = useState<Gate>('checking');
  const [ways, setWays] = useState<Ways>();
  const isLocal = useStore(sync, (s) => s.state === 'local');
  useEffect(() => {
    void (async () => {
      const hasData = outline.size > 0 || outline.epoch !== null;
      if (isNative) {
        if (!hasData && sync.get().state === 'local' && !(await disk.getMeta('skipped'))) return setGate('welcome');
        setGate('open');
        return void syncNow();
      }
      // With a copy on this device there is no need to wait for the server.
      if (hasData) setGate('open');
      try {
        const status = await askServer();
        if (status.signedIn) {
          setGate('open');
          void syncNow();
        } else {
          sync.set({ state: 'signed-out', message: 'Sign in again to keep syncing' });
          setWays(status);
          if (!hasData) setGate('sign-in');
        }
      } catch {
        if (hasData) void syncNow();
        else setGate('sign-in');
      }
    })();
  }, []);

  if (gate === 'checking') return <img className="starting" src="/icon.svg" alt="Swanflowy is starting" />;
  // The phone's browser can have signed it in, also after Android closed the app meanwhile.
  if (gate === 'open' || (gate === 'welcome' && !isLocal)) return <Main />;
  const skip = async () => {
    await disk.setMeta('skipped', true);
    setGate('open');
  };
  return <>
    <Later load={() => import('./panels/Connect.tsx')}>{({ Welcome }) =>
      <Welcome ways={ways} onDone={() => setGate('open')} onSkip={gate === 'welcome' ? skip : undefined} />}</Later>
    <Toast />
  </>;
}

/** With only a keyboard: from the start of the window to what the page is about. */
function skipToPage() {
  const first = document.querySelector<HTMLElement>('main :is(button, a[href], input, select, summary, [data-field]):not([tabindex="-1"])');
  const start = first?.closest('.outline')?.querySelector<HTMLElement>(':scope > .start');
  (start ?? first)?.focus();
}

/** What is on each page. Those with a key begin again at midnight. */
const PAGES: Record<Page, (day: string) => React.ReactNode> = {
  outline: (day) => <OutlineView key={day} />,
  today: (day) => <Later key="today" load={() => import('./panels/pages.tsx')}>{({ Today }) => <Today key={day} />}</Later>,
  upcoming: (day) => <Later key="upcoming" load={() => import('./panels/Lists.tsx')}>{({ Upcoming }) => <Upcoming key={day} />}</Later>,
  ideas: (day) => <Later key="ideas" load={() => import('./panels/Lists.tsx')}>{({ Ideas }) => <Ideas key={day} />}</Later>,
  // Later keeps the loaded module. Give each page its own instance when going straight from one to the next.
  journal: (day) => <Later key="journal" load={() => import('./journal/JournalPage.tsx')}>{({ JournalPage }) => <JournalPage key={day} />}</Later>,
  trends: (day) => <Later key="trends" load={() => import('./journal/Trends.tsx')}>{({ Trends }) => <Trends key={day} />}</Later>,
  trash: () => <Later key="trash" load={() => import('./panels/Trash.tsx')}>{({ Trash }) => <Trash />}</Later>,
  settings: () => <Later key="settings" load={() => import('./panels/Settings.tsx')}>{({ SettingsPage }) => <SettingsPage />}</Later>,
};

function Main() {
  const page = useStore(ui, (s) => s.page);
  const editCheckIn = useStore(ui, (s) => !!s.checkIn);
  const isClosing = useStore(ui, (s) => !!s.closing);
  const replacing = useStore(ui, (s) => s.replace);
  const needsHelp = useStore(ui, (s) => s.help);
  const picture = useStore(ui, (s) => s.picture);
  const picksDate = useStore(ui, (s) => !!s.datePicker);
  const showsHistory = useStore(ui, (s) => !!s.history);
  const newCard = useStore(ui, (s) => s.newCard);
  const newEvent = useStore(ui, (s) => s.newEvent);
  const reference = useStore(ui, (s) => s.reference);
  const template = useStore(ui, (s) => s.template);
  const atPump = useStore(ui, (s) => !!s.fillUp);
  const addsPage = useStore(ui, (s) => s.addPage);
  const root = useStore(ui, (s) => s.root);
  const sidebar = useStore(ui, (s) => s.sidebar);
  const quiet = useStore(ui, (s) => s.quiet);
  const state = useStore(sync, (s) => s.state);
  const day = useToday();
  // A shortcut can arrive as soon as the first toolbar is visible.
  useLayoutEffect(globalKeys, []);
  useEffect(onePress, []);
  useEffect(backButton, []);
  useEffect(() => {
    if (page !== 'outline') remember(page);
    else if (root !== ROOT && !ui.get().query && !outline.isDeleted(root) && !outline.isInside(root, PRIVATE)) remember(root);
  }, [page, root]);
  useEffect(liftAboveKeyboard, []);
  useEffect(keepGoing, []);
  // A bullet that goes away with its page does not say that the writing in it is over.
  useEffect(() => { if (!activeSpot()) ui.set({ editing: null }); }, [page, root]);
  // The link that was followed is gone too. A keyboard and a screen reader go on from the title of the new page.
  const isFirst = useRef(true);
  useEffect(() => {
    if (isFirst.current) {
      isFirst.current = false;
      return;
    }
    // The heading of a page loaded on demand can arrive after navigation.
    const main = document.querySelector('main')!;
    const focusTitle = () => {
      const title = main.querySelector('h1');
      if (!title) return false;
      if (isLost()) {
        title.tabIndex = -1;
        title.focus({ preventScroll: true });
      }
      return true;
    };
    if (focusTitle()) return;
    const changes = new MutationObserver(() => { if (focusTitle()) changes.disconnect(); });
    changes.observe(main, { childList: true });
    return () => changes.disconnect();
  }, [page, root]);
  return (
    <div className={`shell${quiet ? ' quiet' : sidebar ? ' with-side' : ''}`}>
      <button className="skip primary" onClick={skipToPage}>Skip to the page</button>
      <Sidebar />
      <TopBar />
      {reference && <Later quiet load={() => import('./outline/Reference.tsx')}>{({ Reference }) =>
        <Reference key={reference} id={reference} day={day} />}</Later>}
      <main>
        <WindowTitle />
        {state === 'signed-out' && (
          <div className="banner">
            <p>This device is signed out. You can keep writing; it syncs once you sign in again.</p>
            <SignInAgain />
          </div>
        )}
        <NotSynced day={day} />
        <MissingFiles />
        {page !== 'settings' && <OnlyHere />}
        {PAGES[page](day)}
      </main>
      <Toolbar />
      <PickBar />
      <SuggestList />
      <AddBubble />
      <ContextMenu />
      {isClosing && <Later load={() => import('./panels/CloseDay.tsx')}>{({ CloseDay }) => <CloseDay />}</Later>}
      <CaptureBox />
      <Sheet />
      <Picker day={day} />
      {picksDate && <Later load={() => import('./panels/DatePicker.tsx')}>{({ DatePicker }) => <DatePicker />}</Later>}
      {picture && <Enlarged file={picture} />}
      {showsHistory && <Later load={() => import('./panels/History.tsx')}>{({ History }) => <History />}</Later>}
      {editCheckIn && <Later load={() => import('./journal/CheckInDialog.tsx')}>{({ CheckInDialog }) => <CheckInDialog />}</Later>}
      {atPump && <Later load={() => import('./panels/FillUp.tsx')}>{({ FillUpBox }) => <FillUpBox />}</Later>}
      {newCard && <Later load={() => import('./panels/NewCard.tsx')}>{({ NewCardBox }) => <NewCardBox page={newCard} />}</Later>}
      {newEvent && <Later load={() => import('./panels/NewEvent.tsx')}>{({ NewEventBox }) => <NewEventBox bullet={newEvent} />}</Later>}
      {/* Keep the menu's return focus even if the preview takes a moment to load. */}
      {template && <Veil close={() => ui.set({ template: null })}>
        <div className="dialog edit-review template" role="dialog" aria-label="Use as template"
          onKeyDown={(e) => { if (hasMod(e) && e.key.toLowerCase() === 'f') e.stopPropagation(); }}>
          <Later load={() => import('./panels/TemplateDialog.tsx')}>{({ TemplateDialog }) =>
            <TemplateDialog key={template} source={template} root={root} />}</Later>
        </div>
      </Veil>}
      {addsPage && <Later load={() => import('./panels/AddPage.tsx')}>{({ AddPage }) => <AddPage />}</Later>}
      <NewYear />
      {replacing && <Later load={() => import('./panels/FindReplace.tsx')}>{({ FindReplace }) => <FindReplace root={root} />}</Later>}
      {needsHelp && <Later load={() => import('./panels/Help.tsx')}>{({ Help }) => <Help />}</Later>}
      <Toast />
    </div>
  );
}

/** The server may want a new password instead: after `reset-password`, or when it is a new one after a broken disk. */
function SignInAgain() {
  const [ways, setWays] = useState<Ways | null>(isNative ? { setUp: true } : null);
  useEffect(() => {
    if (ways === null) void askServer().then(setWays, () => setWays({ setUp: true }));
  }, []);
  return ways !== null && <Later load={() => import('./panels/Connect.tsx')}>{({ ConnectForm }) => <ConnectForm ways={ways} />}</Later>;
}

function WindowTitle() {
  const root = useStore(ui, (s) => s.root);
  useOutlineVersion();
  const page = useStore(ui, (s) => s.page);
  const searching = useStore(ui, (s) => s.page === 'outline' && !!s.query.trim());
  const place = page === 'outline' && root !== ROOT ? nameOf(root) : PLACES[page].name;
  const title = searching ? (root === ROOT ? 'Search' : `Search in ${place}`) : place;
  useEffect(() => { document.title = title === PLACES.outline.name ? 'Swanflowy' : `${title} – Swanflowy`; }, [title]);
  // The other pages have a heading that can be seen.
  return page === 'outline' ? <h1 className="unseen">{title}</h1> : null;
}

/** Changes at midnight, so that "Today" does not stay yesterday. */
function useToday(): string {
  const [day, setDay] = useState(() => formatDate(new Date()));
  useEffect(() => {
    const timer = setInterval(() => {
      const now = formatDate(new Date());
      if (now === day) return;
      // The page begins again, but whoever is writing goes on where the caret was.
      const caret = caretNow();
      flushSync(() => {
        setDay(now);
        if (caret) focusLater(caret);
      });
    }, 60_000);
    return () => clearInterval(timer);
  }, [day]);
  return day;
}

const goUp = () => {
  const { root } = ui.get();
  const here = outline.get(root);
  if (!here) return;
  go(linkTo(here.parent));
};

function globalKeys() {
  const onKey = (e: KeyboardEvent) => {
    const mod = hasMod(e);
    const key = e.key.toLowerCase();
    const spot = activeSpot();
    const typing = isTyping(e.target);
    const act = ((): (() => void) | null => {
      if (mod && !e.altKey) {
        if (key === 'z' && !typing && !openBox()) return e.shiftKey ? redo : undo;
        if (key === 'y' && !typing && !openBox()) return redo;
        if (key === 'j' && !e.shiftKey) return () => { if (ui.get().capture) ui.set(CLOSED); else openCapture(); };
        if (key === 'k' && !e.shiftKey && !e.isComposing) return () => {
          const picker = spot && linkPicker(spot);
          if (picker !== false) ui.set({ ...CLOSED, picker: picker ?? { mode: 'jump', ids: [] } });
        };
        if (key === 'm' && e.shiftKey) {
          const rows = spot && !isTitle(spot.row) ? [spot.row] : selectedRows();
          return rows.length && !openBox() ? () => ui.set({ picker: { mode: 'move', ids: rows.map((r) => r.id) } }) : null;
        }
        if (key === 'o' && e.shiftKey) return () => setPreference({ showDone: !ui.get().showDone });
        if (key === 'f' && e.shiftKey && !e.isComposing && e.keyCode !== 229 && !typing && !openBox() &&
            ui.get().page === 'outline' && !ui.get().query) return () => ui.set({ replace: true });
        // A second press gives the browser's own find.
        if (key === 'f' && !e.shiftKey && !document.activeElement?.closest('.search')) return () => {
          const field = document.querySelector<HTMLInputElement>('.search input');
          field?.focus();
          field?.select();
        };
        if (key === '/') return () => ui.set({ ...CLOSED, help: !ui.get().help });
      }
      if (!typing) {
        if (opens(e) && spot && !isTitle(spot.row)) return () => openBullet(spot.row.cid, 'end');
        if (goesUp(e)) {
          const { root } = ui.get();
          return root === ROOT || isCovered() ? () => {} : isDay(root) || isApart(root) || isMoments(outline, root) ? goUp : () => reveal(root);
        }
      }
      // It ends one thing at a time: a box has had it by now.
      if (e.key === 'Escape' && !typing && !e.defaultPrevented && !e.isComposing && !isCovered()) {
        const { picked, query, selection, quiet } = ui.get();
        if (picked) return () => ui.set(UNSELECTED);
        if (query && !selection) return endSearch;
        if (quiet) return () => setQuiet(false);
      }
      return null;
    })();
    if (!act) return;
    e.preventDefault();
    act();
  };
  document.addEventListener('keydown', onKey);
  return () => document.removeEventListener('keydown', onKey);
}

/** Android's Back: close what is open, then go up, then to where the app starts, then leave. */
function backButton() {
  if (!isNative) return;
  const handle = NativeApp.addListener('backButton', () => {
    const s = ui.get();
    if (closeTop()) return;
    if (s.query) setQuery('');
    else if (s.page === 'outline' && s.root !== ROOT && !isApart(s.root) && !isMoments(outline, s.root) && !isPlan(s.root)) goUp();
    else if (location.hash !== START) go(START);
    else void NativeApp.minimizeApp();
  });
  return () => void handle.then((h) => h.remove());
}
