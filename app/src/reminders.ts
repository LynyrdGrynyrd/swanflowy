import { registerPlugin } from '@capacitor/core';
import { DAY, finishReminder, parseDate, remindersIn, type Answered, type Reminder } from '@swanflowy/core';
import { reveal } from './address.ts';
import { isNative } from './data/api.ts';
import { api, outline, sync } from './data/engine.ts';
import { save, saved, toast } from './ui.ts';

export type Permission = 'unknown' | 'granted' | 'inexact' | 'ask' | 'denied' | 'unavailable';

/** Our own Android code (see android/app/src/main/java). It keeps working while the app is closed. */
interface RemindersPlugin {
  /** `unsent`: the server does not have all of these yet. */
  schedule(options: { reminders: Reminder[]; unsent: boolean }): Promise<void>;
  /** What was marked as done on a notification since the last time. */
  answered(): Promise<{ done: Answered[] }>;
  /** Lets the phone ask the server for reminders added on other devices. */
  connect(options: { url: string; token: string }): Promise<void>;
  permission(): Promise<{ state: Permission }>;
  request(): Promise<{ state: Permission }>;
  /** A notification was tapped. Also tells about the one that started the app. */
  addListener(event: 'opened', fn: (data: { id: string }) => void): Promise<unknown>;
}
const plugin = registerPlugin<RemindersPlugin>('Reminders');

function upcoming(): Reminder[] {
  // The phone needs the last day too: it may still have to show one, when Android delivers its alarm late.
  const now = Date.now() - (isNative ? DAY : 0);
  const out: Reminder[] = [];
  for (const node of outline.walkMarked()) {
    if (node.done !== null || node.mirrorOf) continue;
    for (const r of remindersIn(node)) if (parseDate(r.at).getTime() > now) out.push(r);
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : 1)).slice(0, 200);
}

/** With the first reminder, ask once whether to notify. */
async function offer() {
  if (saved('offered') || (await permissionState()) !== 'ask') return;
  save('offered', 'yes');
  toast('Get a notification when it is time?', { label: 'Allow', run: () => void askPermission() }, 0);
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();

function plan() {
  const list = upcoming();
  if (list.length) void offer();
  if (isNative) {
    void plugin.schedule({ reminders: list, unsent: outline.pendingCount > 0 }).catch(console.error);
    return;
  }
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const wanted = new Map(list.map((r) => [`${r.id} ${r.at}`, r]));
  for (const [key, timer] of timers) {
    if (wanted.has(key)) continue;
    clearTimeout(timer);
    timers.delete(key);
  }
  for (const [key, r] of wanted) {
    const wait = parseDate(r.at).getTime() - Date.now();
    // Browsers cannot time much further ahead; this runs again every hour.
    if (timers.has(key) || wait > DAY) continue;
    timers.set(key, setTimeout(() => {
      timers.delete(key);
      const node = outline.get(r.id);
      if (node && node.done === null && !outline.isDeleted(r.id)) void show(r);
    }, wait));
  }
}

async function show(r: Reminder) {
  // The tag keeps several open tabs from each showing their own copy.
  const options = { body: 'Swanflowy', tag: `${r.id} ${r.at}`, icon: '/icon-192.png', data: r.id };
  const worker = await navigator.serviceWorker?.getRegistration();
  if (worker) await worker.showNotification(r.title, options);
  else new Notification(r.title, options).onclick = () => { focus(); reveal(r.id); };
}

export function startReminders() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(plan, 1500);
  };
  outline.subscribe(soon);
  setInterval(plan, 3_600_000);
  plan();
  if (isNative) {
    const tell = () => void plugin.connect({ url: api.url, token: api.token ?? '' }).catch(console.error);
    let known = api;
    sync.subscribe(() => {
      if (api === known) return;
      known = api;
      tell();
    });
    tell();
    void plugin.addListener('opened', ({ id }) => reveal(id));
    const catchUp = () => void plugin.answered().then(({ done }) => {
      for (const d of done) outline.run(finishReminder(outline, d, new Date(d.time)), { undo: false });
    }).catch(console.error);
    catchUp();
    // Also when only the notifications were in front of it.
    addEventListener('focus', catchUp);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && catchUp());
  } else {
    navigator.serviceWorker?.addEventListener('message', (e: MessageEvent<{ reveal?: string }>) => e.data?.reveal && reveal(e.data.reveal));
  }
}

export async function permissionState(): Promise<Permission> {
  if (isNative) return (await plugin.permission()).state;
  if (!('Notification' in window) || !isSecureContext) return 'unavailable';
  return { granted: 'granted', denied: 'denied', default: 'ask' }[Notification.permission] as Permission;
}

export async function askPermission(): Promise<Permission> {
  if (isNative) return (await plugin.request()).state;
  await Notification.requestPermission();
  plan();
  return permissionState();
}
