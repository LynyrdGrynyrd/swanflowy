import { useEffect, useState, useSyncExternalStore } from 'react';
import { describeMoment, MIN_PASSWORD, type BackupStatus, type PasskeyList, type ServerStatus, type Services, type SessionList } from '@swanflowy/core';
import { version } from '../../package.json';
import { isNative } from '../data/api.ts';
import { api, disconnect, outline, sync } from '../data/engine.ts';
import { phone } from '../phone.ts';
import { askPermission, permissionState, type Permission } from '../reminders.ts';
import { useStore } from '../store.ts';
import { fail, setPreference, toast, ui, type Theme } from '../ui.ts';
import { Agents } from './Agents.tsx';
import { Calendars } from './Calendars.tsx';
import { ConnectForm, Secret } from './Connect.tsx';
import { Links } from './Links.tsx';
import { LubeLogger } from './LubeLogger.tsx';
import { lastCopy } from './OnlyHere.tsx';
import { NoAnswer, Part, useAttempt, useDevice, useServer, type OnServer } from './Part.tsx';
import { confirmWithPasskey, Passkeys } from './Passkeys.tsx';
import { BringOver, Clipper, Export } from './Transfer.tsx';
import { VoiceNotes } from './VoiceNotes.tsx';
import { Weather } from './Weather.tsx';

export function SettingsPage() {
  const theme = useStore(ui, (s) => s.theme);
  const state = useStore(sync, (s) => s.state);
  const hasServer = state !== 'local';
  useEffect(() => () => ui.set({ part: '' }), []);
  const themes: Record<Theme, string> = { auto: 'Like the device', light: 'Light', dark: 'Dark' };
  return (
    <div className="page settings">
      <h1>Settings</h1>
      {!hasServer && (
        <Part title="Your server" now="Not connected">
          {() => (
            <>
              <p>Your outline is only on this phone. Connect it to your server to reach it from other devices; what you have here is added to it.</p>
              <ConnectForm />
            </>
          )}
        </Part>
      )}
      <Part title="Appearance" now={themes[theme]}>
        {() => (
          <div className="choices" role="radiogroup" aria-label="Theme">
            {(Object.entries(themes) as [Theme, string][]).map(([t, label]) => (
              <button key={t} role="radio" aria-checked={theme === t} onClick={() => setPreference({ theme: t })}>{label}</button>
            ))}
          </div>
        )}
      </Part>
      <Reminders />
      {isNative && <AddAnywhere />}
      {isNative && <Lock />}
      {hasServer && <Connected />}
      {hasServer && <Backups />}
      <Part title="Bring things over">{() => <BringOver hasServer={hasServer} />}</Part>
      {!isNative && matchMedia('(pointer: fine)').matches && <Part title="Save a web page">{() => <Clipper />}</Part>}
      <Part title="Copy and export" now={!hasServer && (lastCopy() ? `Last copy ${describeMoment(lastCopy(), false)}` : 'No copy yet')}>{() => <Export />}</Part>
      {hasServer && (
        <>
          <Part title="Agents">{() => <Agents />}</Part>
          <Part title="Signed-in devices">{() => <Devices />}</Part>
          <SigningIn />
        </>
      )}
      <p className="versions">Swanflowy {version}{hasServer && <ServerVersion />}</p>
    </div>
  );
}

/** What the server does with others. It answers for three of them at once. */
function Connected() {
  const services = useServer<Services>('/api/services');
  return (
    <>
      <Calendars />
      <Links {...services} />
      <Weather {...services} />
      <LubeLogger {...services} />
      <Part title="Voice notes">{() => <VoiceNotes onChange={services.load} />}</Part>
    </>
  );
}

function SigningIn() {
  const passkeys = useServer<PasskeyList>('/api/passkeys');
  return (
    <>
      <Part title="Change password">{() => <Password {...passkeys} />}</Part>
      <Passkeys {...passkeys} />
    </>
  );
}

/** Which versions are at work here, to name when something is odd. */
function ServerVersion() {
  const { now } = useServer<ServerStatus>('/api/status');
  return now === undefined ? null : now ? `, on a server with ${now.version}` : ', no connection to the server';
}

function Reminders() {
  const [permission = 'unknown', setPermission] = useDevice(permissionState);
  const text: Record<Permission, string> = {
    unknown: '', granted: isNative ? 'On. This phone notifies you at the time you set, even without a connection.' : 'On, while Swanflowy is open in this browser. The Android app also notifies you when it is closed.',
    inexact: 'On, but Android may deliver them a few minutes late. Allow exact alarms to get them on time.',
    ask: 'Off. Allow notifications to be reminded of dates that have a time.', denied: `Blocked. Allow notifications for Swanflowy in your ${isNative ? 'phone' : 'browser'}’s settings.`,
    unavailable: 'This browser only allows notifications over https.',
  };
  const now = { unknown: '', granted: 'On', inexact: 'On, may be late', ask: 'Off', denied: 'Blocked', unavailable: 'Off' }[permission];
  return (
    <Part title="Reminders" now={now}>
      {() => (
        <>
          <p>{text[permission]}</p>
          {(permission === 'ask' || permission === 'inexact' || (permission === 'denied' && isNative)) && (
            <button onClick={() => void askPermission().then(setPermission)}>{{ ask: 'Allow notifications', inexact: 'Allow exact alarms', denied: 'Open phone settings' }[permission]}</button>
          )}
        </>
      )}
    </Part>
  );
}

/** What the Android app can do outside of itself, for those who would never have looked for it. */
function AddAnywhere() {
  const [ways] = useDevice(phone.ways);
  if (!ways) return null;
  const addTile = () => void phone.addTile().then(({ added }) => added && toast('“Add to Swanflowy” is in your quick settings'), fail);
  return (
    <Part title="Add from anywhere">
      {() => (
        <>
          <p>Write something down from wherever you are:</p>
          <ul>
            <li>From the home screen, with a bar to type or speak.{!ways.widget && ' Hold an empty spot there, choose Widgets, and look for Swanflowy.'}</li>
            <li>From the quick settings, next to Wi-Fi and the flashlight.{!ways.tile && ' Pull them down, tap the pencil, and drag “Add to Swanflowy” to the others.'}</li>
            <li>Hold the app’s icon, and choose Speak, Add a note or Add a to-do.</li>
            <li>Share a link, some text or a photo from another app, and choose Swanflowy.</li>
          </ul>
          <div className="buttons">
            {ways.widget && <button onClick={() => void phone.addWidget().catch(fail)}>Add the bar to the home screen</button>}
            {ways.tile && <button onClick={addTile}>Add the tile to the quick settings</button>}
          </div>
        </>
      )}
    </Part>
  );
}

function Lock() {
  const [lock, setLock] = useDevice(phone.lock);
  if (!lock) return null;
  return (
    <Part title="Lock" now={lock.on ? 'On' : 'Off'}>
      {() => (!lock.available ? <p>Set a screen lock on this phone first: a PIN, a fingerprint or a face.</p> : (
        <>
          <label className="switch"><input type="checkbox" checked={lock.on} onChange={(e) => void phone.setLock({ on: e.target.checked }).then(setLock, fail)} />Ask for a fingerprint, a face or the PIN</label>
          <p>When Swanflowy starts, and when it was away for a minute. It is for this phone only.</p>
        </>
      ))}
    </Part>
  );
}

function Devices() {
  const { now: list, load } = useServer<SessionList>('/api/sessions');
  const edits = useSyncExternalStore(outline.subscribe, () => outline.pendingCount);
  const files = useStore(sync, (s) => s.files);
  const losing = [edits && `${edits} unsynced edit${edits > 1 ? 's' : ''}`, files && `${files} attachment${files > 1 ? 's' : ''}`].filter(Boolean).join(' and ');
  const [sure, setSure] = useState(false);
  const end = (s: SessionList[number]) => void api.send(`/api/sessions/${s.id}`, { method: 'DELETE' }).then(load, fail);
  return (
    <>
      <NoAnswer now={list} />
      {list && list.map((s) => (
        <div className="entry" key={s.id}>
          <div className="what"><span>{s.name}{s.current && ' (this one)'}</span><small>Last used {describeMoment(s.seen, false)}</small></div>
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
    </>
  );
}

function Backups() {
  const { now: status } = useServer<BackupStatus>('/api/backups');
  const when = (at: number | null) => (at === null ? 'not yet' : describeMoment(at));
  const now = status && (status.problem ? <b className="error">Need attention</b> : status.second ? 'On two disks' : 'On one disk');
  return (
    <Part title="Backups" now={now}>
      {() => (!status ? <NoAnswer now={status} /> : (
        <>
          {status.problem && <p className="error" role="alert">{status.problem}</p>}
          <p>Your server makes one every night. Last checked: {when(status.made)}.</p>
          {status.second ? <p>A copy goes to the second disk. Last copied: {when(status.second.copied)}.</p> : (
            <p>They are on the same disk as the outline, so when that disk breaks, both are gone. <a href="https://github.com/LynyrdGrynyrd/swanflowy#backups" target="_blank" rel="noreferrer">How to add a second disk</a></p>
          )}
        </>
      ))}
    </Part>
  );
}

function Password({ now }: OnServer<PasskeyList>) {
  const { busy, error, attempt } = useAttempt();
  const { passkeys, only: onlyPasskeys } = now || { passkeys: [], only: false };
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    void attempt(async () => {
      const proof = onlyPasskeys ? { passkey: await confirmWithPasskey() } : { current: data.get('current') };
      const agentsToo = data.get('agents') !== null;
      await api.send('/api/password', { json: { ...proof, password: data.get('password'), keepAgents: !agentsToo } });
      form.reset();
      toast(`Password changed. Other devices ${agentsToo ? 'and agents have to connect' : 'have to sign in'} again.`);
    });
  };
  return (
    <form onSubmit={submit} className="stack">
      {!onlyPasskeys && <label>Current password<Secret name="current" autoComplete="current-password" required /></label>}
      <label>New password<Secret name="password" autoComplete="new-password" minLength={MIN_PASSWORD} required /></label>
      <label className="tick"><input name="agents" type="checkbox" defaultChecked />Disconnect all agents too</label>
      {error && <p className="error" role="alert">{error}</p>}
      {passkeys.length > 0 && <p>Your passkeys go on working. To take one away, use Passkeys below.</p>}
      <button disabled={busy}>Change password</button>
    </form>
  );
}
