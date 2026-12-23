import { useEffect, useState, useSyncExternalStore } from 'react';
import { isNative } from '../data/api.ts';
import { api, disconnect, outline, sync } from '../data/engine.ts';
import type { BackupStatus } from '../data/backups.ts';
import { askPermission, permissionState, type Permission } from '../reminders.ts';
import { useStore } from '../store.ts';
import { setPreference, toast, ui, type Theme } from '../ui.ts';
import { Agents } from './Agents.tsx';
import { ConnectForm } from './Connect.tsx';
import { Transfer } from './Transfer.tsx';
import { VoiceNotes } from './VoiceNotes.tsx';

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
      {hasServer && <Backups />}
      <Transfer hasServer={hasServer} />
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

interface Session { id: string; name: string; seen: number; current: boolean }

function Devices() {
  const [list, setList] = useState<Session[] | null>(null);
  const edits = useSyncExternalStore(outline.subscribe, () => outline.pendingCount);
  const files = useStore(sync, (s) => s.files);
  const losing = [edits && `${edits} unsynced edit${edits > 1 ? 's' : ''}`, files && `${files} attachment${files > 1 ? 's' : ''}`].filter(Boolean).join(' and ');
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
            <button className="danger" onClick={() => void disconnect()}>{isNative ? 'Disconnect' : losing ? `Sign out and lose ${losing}` : 'Sign out'}</button>
            <button onClick={() => setSure(false)}>Cancel</button>
          </>
        )}
      </div>
      {sure && <p>{isNative ? 'The outline stays on this phone, but stops syncing.' : 'The copy of your outline in this browser is removed. The one on your server stays.'}</p>}
    </section>
  );
}

function Backups() {
  const [status, setStatus] = useState<BackupStatus | null>(null);
  useEffect(() => void api.json<BackupStatus | null>('/api/backups').then(setStatus, () => {}), []);
  const when = (at: number | null) => (at === null ? 'not yet' : new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }));
  if (!status) return null;
  return (
    <section>
      <h2>Backups</h2>
      {status.problem && <p className="error" role="alert">{status.problem}</p>}
      <p>Your server makes one every night. Last checked: {when(status.made)}.</p>
      <p>{status.second ? `A copy goes to the second folder. Last copied: ${when(status.second.copied)}.`
        : 'They are on the same disk as the outline, so they do not help when that disk breaks. Set a second folder on another disk: BACKUP_DIR, explained in the README.'}</p>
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
      await api.send('/api/password', { json: { current: data.get('current'), password: data.get('password'), keepAgents: data.get('agents') === null } });
      const agentsToo = data.get('agents') !== null;
      form.reset();
      setError('');
      toast(`Password changed. Other devices ${agentsToo ? 'and agents have to connect' : 'have to sign in'} again.`);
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
        <label className="tick"><input name="agents" type="checkbox" defaultChecked />Disconnect all agents too</label>
        {error && <p className="error" role="alert">{error}</p>}
        <button>Change password</button>
      </form>
    </section>
  );
}
