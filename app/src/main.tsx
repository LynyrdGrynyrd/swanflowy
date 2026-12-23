import '@fontsource-variable/figtree/index.css';
import '@fontsource-variable/figtree/wght-italic.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { App, Safety } from './App.tsx';
import { watchBackups } from './backups.ts';
import { isNative } from './data/api.ts';
import { openEngine } from './data/engine.ts';
import { startPhone } from './phone.ts';
import { startReminders } from './reminders.ts';
import { startNavigation } from './address.ts';
import { applyTheme, toast } from './ui.ts';

applyTheme();
const root = createRoot(document.getElementById('app')!);
try {
  watchBackups();
  await openEngine();
  startNavigation();
  startReminders();
  startPhone();
  root.render(<Safety><App /></Safety>);
  if (!isNative && import.meta.env.PROD) void startWorker();
} catch (error) {
  console.error(error);
  root.render(
    <main className="welcome">
      <h1>Swanflowy can’t open its storage</h1>
      <p>This browser does not let it keep data on this device. That is usually because of private browsing, or a full disk.</p>
      <p className="error">{error instanceof Error ? error.message : String(error)}</p>
    </main>,
  );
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
