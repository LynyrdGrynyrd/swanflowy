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
import { openEngine, outline, sync } from './data/engine.ts';
import { isDayFirst } from './locale.ts';
import { watchSounds } from './music.ts';
import { startPhone } from './phone.ts';
import { startReminders } from './reminders.ts';
import { applyTheme, dropUndo, toast } from './ui.ts';

applyTheme();
setDayFirst(isDayFirst());
const root = createRoot(document.getElementById('app')!);
try {
  watchBackups();
  watchDisk();
  await openEngine(dropUndo);
  await startAppointments();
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
  let told = false;
  sync.subscribe(() => {
    const { diskProblem } = sync.get();
    if (diskProblem && !told) toast(`This device can’t save your edits: ${diskProblem}`, undefined, 0);
    told = diskProblem !== '';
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
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadWorker || reloading) return;
    reloading = true;
    location.reload();
  });
  const offer = (worker: ServiceWorker | null) => {
    if (worker && hadWorker) toast('A new version is ready', { label: 'Reload', run: () => worker.postMessage('activate') }, 0);
  };
  offer(registration.waiting);
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    worker?.addEventListener('statechange', () => worker.state === 'installed' && offer(worker));
  });
  setInterval(() => void registration.update().catch(() => {}), 3_600_000);
}
