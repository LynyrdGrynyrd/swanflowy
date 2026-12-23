import { useEffect, useState, useSyncExternalStore } from 'react';
import { fromOpml, fromText, insertTrees, ROOT, toOpml, toText } from '@swanflowy/core';
import { isNative } from '../data/api.ts';
import { api, disconnect, outline, sync } from '../data/engine.ts';
import { saveFile } from '../data/files.ts';
import { askPermission, permissionState, type Permission } from '../reminders.ts';
import { useStore } from '../store.ts';
import { openBullet, setPreference, toast, ui, type Theme } from '../ui.ts';
import { Agents } from './Agents.tsx';
import { VoiceNotes } from './VoiceNotes.tsx';
import { ConnectForm } from './Connect.tsx';

const fail = (e: unknown) => toast(e instanceof Error ? e.message : 'That didn’t work');

export function SettingsPage() {
  const theme = useStore(ui, (s) => s.theme);
  const state = useStore(sync, (s) => s.state);
  const hasServer = state !== 'local';
  return (
    <div className="page settings">
      <h1>Settings</h1>
      <section>
        <h2>Appearance</h2>
        <div className="choices" role="radiogroup" aria-label="Theme">
          {(['auto', 'light', 'dark'] as Theme[]).map((t) => (
            <button key={t} role="radio" aria-checked={theme === t} onClick={() => setPreference({ theme: t })}>{{ auto: 'Like the device', light: 'Light', dark: 'Dark' }[t]}</button>
          ))}
        </div>
      </section>
      <Reminders />
      <Transfer />
      {hasServer ? <><Agents /><VoiceNotes /><Devices /><Password /></> : (
        <section>
          <h2>Your server</h2>
          <p>Your outline is only on this phone. Connect it to your server to reach it from other devices; what you have here is added to it.</p>
          <ConnectForm />
        </section>
      )}
    </div>
  );
}

function Reminders() {
  const [permission, setPermission] = useState<Permission>('unknown');
  useEffect(() => {
    const check = () => void permissionState().then(setPermission);
    check();
    addEventListener('focus', check); // back from the phone's settings
    return () => removeEventListener('focus', check);
  }, []);
  const text: Record<Permission, string> = {
    unknown: '', granted: isNative ? 'On. This phone notifies you at the time you set, even without a connection.' : 'On, while Swanflowy is open in this browser. The Android app also notifies you when it is closed.',
    inexact: 'On, but Android may deliver them a few minutes late. Allow exact alarms to get them on time.',
    ask: 'Off. Allow notifications to be reminded of dates that have a time.', denied: `Blocked. Allow notifications for Swanflowy in your ${isNative ? 'phone' : 'browser'}’s settings.`,
    unavailable: 'This browser only allows notifications over https.',
  };
  return (
    <section>
      <h2>Reminders</h2>
      <p>{text[permission]}</p>
      {(permission === 'ask' || permission === 'inexact' || (permission === 'denied' && isNative)) && (
        <button onClick={() => void askPermission().then(setPermission)}>{{ ask: 'Allow notifications', inexact: 'Allow exact alarms', denied: 'Open phone settings' }[permission]}</button>
      )}
    </section>
  );
}

function Transfer() {
  const day = () => new Date().toISOString().slice(0, 10);
  const top = () => outline.children(ROOT);
  const load = () => {
    const input = document.createElement('input');
    input.type = 'file';
    // Android's file chooser does not know .opml, so accept anything there.
    if (!isNative) input.accept = '.opml,.xml,.txt,.md,text/plain,text/xml';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const text = await file.text();
      const trees = /<opml[\s>]/i.test(text.slice(0, 2000)) ? fromOpml(text) : fromText(text);
      if (!trees.length) return toast('There are no bullets in that file');
      const { drafts } = insertTrees(outline, [{ text: `Imported from ${file.name}`, children: trees }], ROOT, null);
      outline.run(drafts);
      openBullet(drafts[0]!.id);
      toast(`Imported ${drafts.length - 1} bullets`);
    };
    input.click();
  };
  return (
    <section>
      <h2>Import and export</h2>
      <p>To bring your WorkFlowy lists over: in WorkFlowy, export as OPML, then import that file here. An export contains all bullets but not the attached files.</p>
      <div className="buttons">
        <button onClick={load}>Import OPML or text</button>
        <button onClick={() => void saveFile(`swanflowy-${day()}.opml`, new Blob([toOpml(outline, top())], { type: 'text/x-opml' })).catch(fail)}>Export OPML</button>
        <button onClick={() => void saveFile(`swanflowy-${day()}.txt`, new Blob([toText(outline, top())], { type: 'text/plain' })).catch(fail)}>Export text</button>
      </div>
    </section>
  );
}

interface Session { id: string; name: string; seen: number; current: boolean }

function Devices() {
  const [list, setList] = useState<Session[] | null>(null);
  const waiting = useSyncExternalStore(outline.subscribe, () => outline.pendingCount);
  const [sure, setSure] = useState(false);
  const load = () => void api.json<Session[]>('/api/sessions').then(setList, () => setList(null));
  useEffect(load, []);
  const end = (s: Session) => void api.send(`/api/sessions/${s.id}`, { method: 'DELETE' }).then(load, fail);
  return (
    <section>
      <h2>Signed-in devices</h2>
      {!list && <p>The list is available when the server can be reached.</p>}
      {list?.map((s) => (
        <div className="entry" key={s.id}>
          <div className="what"><span>{s.name}{s.current && ' (this one)'}</span><small>Last used {new Date(s.seen).toLocaleDateString(undefined, { dateStyle: 'medium' })}</small></div>
          {!s.current && <button onClick={() => end(s)}>Sign out</button>}
        </div>
      ))}
      <div className="buttons">
        {!sure ? <button onClick={() => setSure(true)}>{isNative ? 'Disconnect from server' : 'Sign out here'}</button> : (
          <>
            <button className="danger" onClick={() => void disconnect()}>{isNative ? 'Disconnect' : waiting ? `Sign out and lose ${waiting} unsynced edits` : 'Sign out'}</button>
            <button onClick={() => setSure(false)}>Cancel</button>
          </>
        )}
      </div>
      {sure && <p>{isNative ? 'The outline stays on this phone, but stops syncing.' : 'The copy of your outline in this browser is removed. The one on your server stays.'}</p>}
    </section>
  );
}

function Password() {
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    try {
      await api.send('/api/password', { json: { current: data.get('current'), password: data.get('password') } });
      form.reset();
      setError('');
      toast('Password changed. Other devices have to sign in again; agents keep their access.');
    } catch (x) {
      setError(x instanceof Error ? x.message : 'That didn’t work');
    }
  };
  return (
    <section>
      <h2>Change password</h2>
      <form onSubmit={submit} className="stack">
        <label>Current password<input name="current" type="password" autoComplete="current-password" required /></label>
        <label>New password<input name="password" type="password" autoComplete="new-password" minLength={10} required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button>Change password</button>
      </form>
    </section>
  );
}
