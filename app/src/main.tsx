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
import { loadMissingFiles } from './data/missing.ts';
import { disk, localDrafts, openEngine, outline, sync } from './data/engine.ts';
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
    // Back can close the form long before the tab is reloaded.
    const forms = localDrafts?.forms;
    if (forms?.notebook || forms?.moments || forms?.fillUp ||
        (outline.pendingCount && (disk?.savingEdits || sync.get().diskProblem))) e.preventDefault();
  });
}

/** The service worker makes the web app start without a connection. */
async function startWorker() {
  if (!('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.register('/sw.js');
  let original = navigator.serviceWorker.controller;
  let pressed = false;
  const reload = () => {
    // Another tab may have activated this version while the offer was on screen.
    const waiting = registration.waiting;
    if (navigator.serviceWorker.controller !== original || !waiting) return location.reload();
    pressed = true;
    waiting.postMessage('activate');
  };
  const available = () => original && (registration.waiting || navigator.serviceWorker.controller !== original);
  const offer = () => {
    if (available()) toast('A new version is ready', { label: 'Reload', run: reload }, 0);
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // The first install also claims the page.
    if (!original) {
      original = navigator.serviceWorker.controller;
      return;
    }
    // Something may be half written in the other tabs.
    if (pressed) location.reload();
    else offer();
  });
  offer();
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    worker?.addEventListener('statechange', () => worker.state === 'installed' && offer());
  });
  // Another message can replace the offer. Show it again without starting another update.
  setInterval(() => {
    if (available()) {
      if (!ui.get().toast) offer();
    } else if (!registration.installing) void registration.update().catch(() => {});
  }, 3_600_000);
}
