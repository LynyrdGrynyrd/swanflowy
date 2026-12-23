import { Component, useEffect, useState } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { formatDate, nodeLink, plainText, ROOT } from '@swanflowy/core';
import { api, disk, outline, sync, syncNow } from './data/engine.ts';
import { isNative } from './data/api.ts';
import { hasMod } from './keys.ts';
import { redo, undo } from './outline/actions.ts';
import { OutlineView } from './outline/OutlineView.tsx';
import { activeSpot } from './outline/spot.ts';
import { suggest } from './outline/suggest.ts';
import { ConnectForm, Welcome } from './panels/Connect.tsx';
import { CaptureBox } from './panels/Capture.tsx';
import { AddBubble, Sidebar, Toolbar, TopBar, useOutlineVersion } from './panels/chrome.tsx';
import { ContextMenu, DatePicker, Help, Picker, SuggestList, Toast } from './panels/overlays.tsx';
import { Ideas, Today, Trash, Upcoming } from './panels/pages.tsx';
import { SettingsPage } from './panels/Settings.tsx';
import { useStore } from './store.ts';
import { go, openBullet, reveal, setQuery } from './address.ts';
import { selectedRows, TITLE } from './screen.ts';
import { closeBox, openBox, openCapture, setPreference, ui } from './ui.ts';

type Gate = 'checking' | 'sign-in' | 'set-up' | 'welcome' | 'open';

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
        const status = await api.status();
        if (status.signedIn) {
          setGate('open');
          void syncNow();
        } else {
          sync.set({ state: 'signed-out', message: 'Sign in again to keep syncing' });
          if (!hasData) setGate(status.setUp ? 'sign-in' : 'set-up');
        }
      } catch {
        if (hasData) void syncNow();
        else setGate('sign-in');
      }
    })();
  }, []);

  if (gate === 'checking') return null;
  if (gate === 'open') return <Main />;
  const skip = async () => {
    await disk.setMeta('skipped', true);
    setGate('open');
  };
  return <Welcome setUp={gate !== 'set-up'} onDone={() => setGate('open')} onSkip={gate === 'welcome' ? skip : undefined} />;
}

function Main() {
  const page = useStore(ui, (s) => s.page);
  const sidebar = useStore(ui, (s) => s.sidebar);
  const state = useStore(sync, (s) => s.state);
  const day = useToday();
  useEffect(globalKeys, []);
  useEffect(backButton, []);
  return (
    <div className={`shell${sidebar ? ' with-side' : ''}`}>
      <WindowTitle />
      <Sidebar />
      <TopBar />
      <main>
        {state === 'signed-out' && (
          <div className="banner">
            <p>This device is signed out. You can keep writing; it syncs once you sign in again.</p>
            <ConnectForm />
          </div>
        )}
        {page === 'outline' && <OutlineView key={day} />}
        {page === 'today' && <Today key={day} />}
        {page === 'upcoming' && <Upcoming key={day} />}
        {page === 'ideas' && <Ideas key={day} />}
        {page === 'trash' && <Trash />}
        {page === 'settings' && <SettingsPage />}
      </main>
      <Toolbar />
      <SuggestList />
      <AddBubble />
      <ContextMenu />
      <CaptureBox />
      <Picker />
      <DatePicker />
      <Help />
      <Toast />
    </div>
  );
}

function WindowTitle() {
  const root = useStore(ui, (s) => s.root);
  useOutlineVersion();
  const title = root === ROOT ? undefined : outline.get(root)?.text;
  useEffect(() => { document.title = title ? `${plainText(title)} – Swanflowy` : 'Swanflowy'; }, [title]);
  return null;
}

/** Changes at midnight, so that "Today" does not stay yesterday. */
function useToday(): string {
  const [day, setDay] = useState(() => formatDate(new Date()));
  useEffect(() => {
    const timer = setInterval(() => setDay(formatDate(new Date())), 60_000);
    return () => clearInterval(timer);
  }, []);
  return day;
}

const goUp = () => {
  const { root } = ui.get();
  const here = outline.get(root);
  if (!here) return;
  go(nodeLink(here.parent));
};

function globalKeys() {
  const onKey = (e: KeyboardEvent) => {
    const mod = hasMod(e);
    const key = e.key.toLowerCase();
    const spot = activeSpot();
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    const act = ((): (() => void) | null => {
      if (mod && !e.altKey) {
        if (key === 'z' && !typing && !openBox()) return e.shiftKey ? redo : undo;
        if (key === 'y' && !typing && !openBox()) return redo;
        if (key === 'j' && !e.shiftKey) return () => openCapture();
        if (key === 'k' && !e.shiftKey) return () => ui.set({ picker: { mode: 'jump', ids: [] } });
        if (key === 'm' && e.shiftKey) {
          const rows = spot && spot.row.key !== TITLE ? [spot.row] : selectedRows();
          return rows.length ? () => ui.set({ picker: { mode: 'move', ids: rows.map((r) => r.id) } }) : null;
        }
        if (key === 'o' && e.shiftKey) return () => setPreference({ showDone: !ui.get().showDone });
        // A second press gives the browser's own find.
        if (key === 'f' && !e.shiftKey && !document.activeElement?.closest('.search')) return () => {
          const field = document.querySelector<HTMLInputElement>('.search input');
          field?.focus();
          field?.select();
        };
        if (key === '/') return () => ui.set({ help: !ui.get().help });
      }
      if (e.altKey && !mod && !e.shiftKey && !typing) {
        if (key === 'arrowright' && spot && spot.row.key !== TITLE) return () => openBullet(spot.row.cid, 'end');
        if (key === 'arrowleft') {
          const { root } = ui.get();
          return root === ROOT ? () => {} : () => reveal(root);
        }
      }
      if (e.key === 'Escape' && !typing && ui.get().query && !ui.get().selection) return () => setQuery('');
      return null;
    })();
    if (!act) return;
    e.preventDefault();
    act();
  };
  document.addEventListener('keydown', onKey);
  return () => document.removeEventListener('keydown', onKey);
}

/** Android's Back: close what is open, then go up, then leave. */
function backButton() {
  if (!isNative) return;
  const handle = NativeApp.addListener('backButton', () => {
    const s = ui.get();
    if (suggest.get().items.length) suggest.set({ items: [] });
    else if (openBox()) closeBox();
    else if (s.sidebar) setPreference({ sidebar: false });
    else if (s.selection) ui.set({ selection: null });
    else if (s.query) setQuery('');
    else if (s.page !== 'outline') go('#/');
    else if (s.root !== ROOT) goUp();
    else void NativeApp.minimizeApp();
  });
  return () => void handle.then((h) => h.remove());
}
