import { useEffect, useState } from 'react';
import { describeMoment, LOOK_UPS, type BackupStatus, type PushStatus, type ServerStatus, type Services, type SessionList } from '@swanflowy/core';
import { version } from '../../package.json';
import { isNative } from '../data/api.ts';
import { api, disconnect, disk, localDrafts, outline, sync, usePendingCount } from '../data/engine.ts';
import { Later } from '../Later.tsx';
import { phone } from '../phone.ts';
import { Radio } from '../Radio.tsx';
import { askPermission, minutesAhead, permissionState, remindAhead, tellServer, type Permission } from '../reminders.ts';
import { useStore } from '../store.ts';
import { fail, setPreference, toast, ui, type TextSize, type Theme } from '../ui.ts';
import { Agents } from './Agents.tsx';
import { Calendars } from './Calendars.tsx';
import { ConnectForm } from './Connect.tsx';
import { SavedDrafts } from './DraftSettings.tsx';
import { Google } from './Google.tsx';
import { Links } from './Links.tsx';
import { LookUps } from './LookUps.tsx';
import { LubeLogger } from './LubeLogger.tsx';
import { copies } from './OnlyHere.tsx';
import { Attention, NoAnswer, Part, ServerPart, useAttempt, useDevice, useServer, type OnServer } from './Part.tsx';
import { SigningIn } from './SigningIn.tsx';
import { Clipper, Export } from './Transfer.tsx';
import { VoiceNotes } from './VoiceNotes.tsx';
import { Weather } from './Weather.tsx';
import './Settings.css';

const sizes: Record<TextSize, string> = { standard: 'Standard', large: 'Large', 'extra-large': 'Extra large' };

export function SettingsPage() {
  const size = useStore(ui, (s) => s.textSize);
  const theme = useStore(ui, (s) => s.theme);
  const state = useStore(sync, (s) => s.state);
  const hasServer = state !== 'local';
  const { last, missing } = useStore(copies, (s) => s);
  const lastCopy = last ? `Last prepared ${describeMoment(last, false)}` : 'No copy prepared yet';
  useEffect(() => () => ui.set({ part: '' }), []);
  const themes: Record<Theme, string> = { auto: 'Like the device', light: 'Light', dark: 'Dark' };
  return (
    <div className="page settings">
      <h1>Settings</h1>
      <Group title="This device">
        {!hasServer && (
          <Part title="Your server" now="Not connected">
            {() => (
              <>
                <p>Your outline is only on this phone. Connecting adds it to your server so you can use it on your other devices.</p>
                <ConnectForm />
              </>
            )}
          </Part>
        )}
        <Part title="Appearance" now={themes[theme] + (size === 'standard' ? '' : ' · ' + sizes[size])}>
          {() => <>
            <div className="choices" role="radiogroup" aria-label="Theme">
              {(Object.entries(themes) as [Theme, string][]).map(([t, label]) => (
                <Radio key={t} checked={theme === t} onClick={() => setPreference({ theme: t })}>{label}</Radio>
              ))}
            </div>
            <h4>Text size</h4>
            <div className="choices" role="radiogroup" aria-label="Text size">
              {(Object.keys(sizes) as TextSize[]).map((s) => (
                <Radio key={s} checked={size === s} onClick={() => setPreference({ textSize: s })}>{sizes[s]}</Radio>
              ))}
            </div>
            <div className="text-preview" role="group" aria-label="Text preview">
              <div className="heading">Saturday at the lake</div>
              <div className="sample-bullet">Pack a picnic</div>
              <div className="sample-note">Bring the blue blanket.</div>
            </div>
          </>}
        </Part>
        {hasServer ? <ServerReminders /> : <Reminders />}
        <SavedDrafts />
        {isNative && <AddAnywhere />}
        {isNative && <Lock />}
        {!isNative && matchMedia('(pointer: fine)').matches && <Part title="Save a web page">{() => <Clipper />}</Part>}
      </Group>
      <Group title="Your data">
        {hasServer && <Backups />}
        <Part title="Copy and export" now={missing ? <Attention /> : hasServer ? undefined : lastCopy}>{() => <Export />}</Part>
        <Part title="Import and restore">{() => <Later load={() => import('./BringOver.tsx')}>{({ BringOver }) => <BringOver hasServer={hasServer} />}</Later>}</Part>
        {hasServer && <Part title="Other services" now="Calendars, lookups, weather, voice…" holds={['Calendars', 'Google', 'Weather', 'Links', 'Voice notes', 'LubeLogger', ...Object.values(LOOK_UPS)]}>{() => <OtherServices />}</Part>}
      </Group>
      {hasServer && (
        <Group title="Who can get in">
          <SigningIn />
          <Part title="Signed-in devices">{() => <Devices />}</Part>
          <Part title="Agents">{() => <Agents />}</Part>
        </Group>
      )}
      <p className="versions source">Swanflowy {version}{hasServer && <ServerVersion />}{' · '}<a href="/licenses.txt" target="_blank" rel="noreferrer">Licenses</a></p>
    </div>
  );
}

const Group = ({ title, children }: { title: string; children: React.ReactNode }) => <section><h2>{title}</h2>{children}</section>;

/** What the server gets from others. It answers for most of them at once. */
function OtherServices() {
  const services = useServer<Services>('/api/services');
  return (
    <>
      <Calendars />
      <Google />
      <Weather {...services} />
      <Links {...services} />
      <Part title="Voice notes">{() => <VoiceNotes onChange={services.load} />}</Part>
      <LubeLogger {...services} />
      <LookUps {...services} />
    </>
  );
}

/** Which versions are at work here, to name when something is odd. */
function ServerVersion() {
  const { now } = useServer<ServerStatus>('/api/status');
  return now === undefined ? null : now ? `, on a server with ${now.version}` : ', no connection to the server';
}

function ServerReminders() {
  const server = useServer<PushStatus>('/api/push');
  // Just after the start, the server may not have been told yet.
  useEffect(() => void tellServer().then(server.load), []);
  return <Reminders server={server} />;
}

function Reminders({ server }: { server?: OnServer<PushStatus> }) {
  const [permission = 'unknown', setPermission] = useDevice(permissionState);
  const push = server?.now;
  const inBrowser = push && push.on ? 'On, also when Swanflowy is closed, as long as this browser is running.' : 'On, while Swanflowy is open in this browser. The Android app also notifies you when it is closed.';
  const text: Record<Permission, string> = {
    unknown: '', granted: isNative ? 'On. This phone notifies you at the time you set, even without a connection.' : inBrowser,
    inexact: 'On, but Android may deliver them a few minutes late. Allow exact alarms to get them on time.',
    ask: 'Off. Allow notifications to be reminded of dates that have a time.', denied: `Off, and your ${isNative ? 'phone' : 'browser'} does not ask any more. Allow notifications for Swanflowy in its settings.`,
    unavailable: 'This browser only allows notifications over https.',
  };
  const problem = permission === 'granted' && push && push.problem;
  const allow = async () => {
    setPermission(await askPermission());
    if (server) await tellServer().then(server.load);
  };
  const now = { unknown: null, granted: 'On', inexact: 'On, may be late', ask: 'Off', denied: 'Off', unavailable: 'Off' }[permission];
  return (
    <Part title="Reminders" now={problem ? <Attention /> : now}>
      {() => (
        <>
          <p>{text[permission]}</p>
          {problem && <p className="error">Last time: {problem}</p>}
          <div className="stack">
            {(permission === 'ask' || permission === 'inexact' || (permission === 'denied' && isNative)) && (
              <button onClick={allow}>{{ ask: 'Allow notifications', inexact: 'Allow exact alarms', denied: 'Open phone settings' }[permission]}</button>
            )}
            {(permission === 'granted' || permission === 'inexact') && (
              <label>Also remind me earlier
                <select defaultValue={minutesAhead()} onChange={(e) => remindAhead(e.target.value)}>
                  <option value="0">No</option>
                  {[5, 10, 15, 30].map((minutes) => <option key={minutes} value={minutes}>{minutes} minutes</option>)}
                  <option value="60">1 hour</option>
                </select>
              </label>
            )}
          </div>
        </>
      )}
    </Part>
  );
}

/** What the Android app can do outside of itself, for those who would never have looked for it. */
function AddAnywhere() {
  const [ways] = useDevice(phone.ways);
  const addTile = () => void phone.addTile().then(({ added }) => added && toast('“Add to Swanflowy” is in your quick settings'), fail);
  return (
    <Part title="Add from anywhere">
      {() => ways && (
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
  return (
    <Part title="Lock" now={lock ? (lock.on ? 'On' : 'Off') : null}>
      {() => lock && (!lock.available ? <p>Set a screen lock on this phone first: a PIN, a fingerprint or a face.</p> : (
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
  const drafts = useStore(localDrafts.state, (s) => !!s.session);
  const edits = usePendingCount();
  const files = useStore(sync, (s) => s.files);
  const losing = [edits && `${edits} unsynced edit${edits > 1 ? 's' : ''}`, files && `${files} attachment${files > 1 ? 's' : ''}`].filter(Boolean).join(' and ');
  const [sure, setSure] = useState(false);
  const { busy, error, attempt } = useAttempt();
  const signOut = () => void attempt(async () => {
    if (!isNative) {
      // Another tab can save a file while offline, even after this question was opened.
      const waiting = await disk.uploadCount();
      sync.set({ files: waiting });
      if (sure && (waiting > files || outline.pendingCount > edits)) {
        return toast('There is more waiting to sync. Check again before signing out.');
      }
    }
    if (sure) await disconnect();
    else setSure(true);
  });
  const end = (s: SessionList[number]) => void api.send(`/api/sessions/${s.id}`, { method: 'DELETE' }).then(load, fail);
  return (
    <>
      {/* The list can arrive while the button is being pressed. Keep it below the controls. */}
      <div className="buttons sign-out">
        {!sure ? <button aria-disabled={busy} onClick={() => !busy && signOut()}>{isNative ? 'Disconnect from server' : 'Sign out here'}</button> : (
          <>
            <button className="danger" disabled={busy} onClick={signOut}>{isNative ? 'Disconnect' : losing ? `Sign out and lose ${losing}` : 'Sign out'}</button>
            <button autoFocus aria-disabled={busy} onClick={() => !busy && setSure(false)}>Cancel</button>
          </>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {sure && <p>{isNative ? 'The outline stays on this phone, but stops syncing.' : 'The copy of your outline in this browser is removed. The one on your server stays.'}{drafts && ' This also deletes saved drafts on this device.'}</p>}
      {!list ? <NoAnswer now={list} /> : list.map((s) => (
        <div className="entry" key={s.id}>
          <div className="what"><span>{s.name}{s.current && ' (this one)'}</span><small>Last used {describeMoment(s.seen, false)}</small></div>
          {!s.current && <button aria-label={`Sign out on ${s.name}`} onClick={() => end(s)}>Sign out</button>}
        </div>
      ))}
    </>
  );
}

function Backups() {
  const { now } = useServer<BackupStatus>('/api/backups');
  return (
    <ServerPart title="Backups" value={now} now={({ second }) => (second ? 'Second folder set' : 'On one disk')}>
      {({ problem, made, second }) => (
        <>
          {problem && <p className="error" role="alert">{problem}</p>}
          <p>Your server backs up the outline every night. {made === null ? 'No backup checked yet.' : `Last checked ${describeMoment(made)}.`}</p>
          {second ? <p>{second.copied === null ? 'Nothing copied to the second folder yet.' : `Last copied to the second folder ${describeMoment(second.copied)}.`} Make sure that folder is on another disk.</p> : (
            <p>These backups are on the same disk as your outline. A disk failure would erase both. <a href="https://github.com/LynyrdGrynyrd/swanflowy#backups" target="_blank" rel="noreferrer">How to add a second disk</a></p>
          )}
        </>
      )}
    </ServerPart>
  );
}
