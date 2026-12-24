import { registerPlugin } from '@capacitor/core';
import { DAY, finishReminder, parseDate, remindersIn, type Answered, type Reminder } from '@swanflowy/core';
import { reveal } from './address.ts';
import { isNative } from './data/api.ts';
import { api, outline, sync } from './data/engine.ts';
import { save, saved, toast, ui } from './ui.ts';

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
  // With those of the last day: Android may deliver its alarm late, and a laptop may have been asleep.
  const now = Date.now() - DAY;
  const out: Reminder[] = [];
  for (const node of outline.walkMarked()) {
    if (node.done !== null || node.mirrorOf) continue;
    for (const r of remindersIn(node)) if (parseDate(r.at).getTime() > now) out.push(r);
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : 1)).slice(0, 200);
}

/**
 * What keeps this device from the reminders that there are, unless its owner said not to want them here. Goes by the last
 * answer of `permissionState`, so that Today can show it at once.
 */
export function reminderProblem(): 'ask' | 'denied' | null {
  if (saved('reminders') === 'no' || !upcoming().length) return null;
  const state = isNative ? saved('permission') : browserPermission();
  return state === 'ask' || state === 'denied' ? state : null;
}
export const declineReminders = () => save('reminders', 'no');

let offered = false;
/** Ask whether to notify. The next message replaces the question, so Today keeps asking until there is an answer. */
async function offer() {
  if (offered || ui.get().page === 'today') return;
  await permissionState();
  if (reminderProblem() !== 'ask') return;
  offered = true;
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
    const ring = () => {
      clearTimeout(timers.get(key));
      timers.delete(key);
      const node = outline.get(r.id);
      if (node && node.done === null && !outline.isDeleted(r.id)) void show(r);
    };
    // Timers stand still while a laptop sleeps. What it slept through, it shows when it wakes up.
    if (timers.has(key)) {
      if (wait <= 0) ring();
    } else if (wait > 0 && wait <= DAY) timers.set(key, setTimeout(ring, wait));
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
  setInterval(plan, isNative ? 3_600_000 : 60_000);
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

function browserPermission(): Permission {
  if (!('Notification' in window) || !isSecureContext) return 'unavailable';
  return { granted: 'granted', denied: 'denied', default: 'ask' }[Notification.permission] as Permission;
}

export async function permissionState(): Promise<Permission> {
  if (!isNative) return browserPermission();
  const { state } = await plugin.permission();
  save('permission', state);
  return state;
}

export async function askPermission(): Promise<Permission> {
  if (isNative) await plugin.request();
  else {
    await Notification.requestPermission();
    plan();
  }
  return permissionState();
}
