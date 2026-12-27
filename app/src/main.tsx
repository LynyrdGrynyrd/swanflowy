import '@fontsource-variable/figtree/index.css';
import '@fontsource-variable/figtree/wght-italic.css';
import './styles.css';
import { setDayFirst } from '@swanflowy/core';
import { createRoot } from 'react-dom/client';
import { startNavigation } from './address.ts';
import { startAppointments } from './appointments.ts';
import { App, Safety } from './App.tsx';
import { watchBackups } from './backups.ts';
import { isNative, messageOf } from './data/api.ts';
import { loadMissingFiles } from './data/copy.ts';
import { localDrafts, openEngine, outline, sync } from './data/engine.ts';
import { isDayFirst } from './locale.ts';
import { watchSounds } from './music.ts';
import { startPhone } from './phone.ts';
import { startReminders } from './reminders.ts';
import { applyTheme, dropUndo, toast, ui } from './ui.ts';

applyTheme();
setDayFirst(isDayFirst());
const root = createRoot(document.getElementById('app')!);
try {
  watchBackups();
  watchDisk();
  await openEngine(dropUndo);
  await Promise.all([
    startAppointments(),
    localDrafts.load().catch(() => toast('Couldn’t check for saved drafts. Reload to try again.')),
    loadMissingFiles().catch(() => toast('Couldn’t check for missing files. Reload to try again.')),
  ]);
  startNavigation();
  startReminders();
  startPhone();
  watchSounds();
  root.render(<Safety><App /></Safety>);
  if (!isNative && import.meta.env.PROD) void startWorker();
} catch (error) {
  console.error(error);
  root.render(
    <main className="welcome">
      <h1>Swanflowy can’t open its storage</h1>
      <p>This browser does not let it keep data on this device. That is usually because of private browsing, or a full disk.</p>
      <p className="error">{messageOf(error)}</p>
    </main>,
  );
}

/** What cannot be written to this device is gone when the page closes before the server has it. */
function watchDisk() {
  let warning = '';
  sync.subscribe(() => {
    const { diskProblem } = sync.get();
    if (diskProblem && !warning) {
      warning = `This device can’t save your edits: ${diskProblem}`;
      toast(warning, undefined, 0);
    } else if (!diskProblem && warning) {
      if (ui.get().toast?.text === warning) ui.set({ toast: null });
      warning = '';
    }
  });
  addEventListener('beforeunload', (e) => {
    if (sync.get().diskProblem && outline.pendingCount) e.preventDefault();
  });
}

/** The service worker makes the web app start without a connection. */
async function startWorker() {
  if (!('serviceWorker' in navigator)) return;
  const hadWorker = navigator.serviceWorker.controller !== null;
  const registration = await navigator.serviceWorker.register('/sw.js');
  /** What Reload does, once there is a new version. */
  let reload: (() => void) | undefined;
  let pressed = false;
  const offer = () => { if (reload) toast('A new version is ready', { label: 'Reload', run: reload }, 0); };
  const isReady = (worker: ServiceWorker | null) => {
    if (!worker || !hadWorker) return;
    reload = () => {
      pressed = true;
      worker.postMessage('activate');
    };
    offer();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadWorker) return;
    if (pressed) return location.reload();
    // It was pressed in another tab. In this one something may be half written, and it goes on with what it has loaded.
    reload = () => location.reload();
    offer();
  });
  isReady(registration.waiting);
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    worker?.addEventListener('statechange', () => worker.state === 'installed' && isReady(worker));
  });
  // Another message takes the place of the offer.
  setInterval(() => void registration.update().catch(() => {}).then(() => ui.get().toast ?? offer()), 3_600_000);
}
