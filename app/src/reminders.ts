import { registerPlugin } from '@capacitor/core';
import { DAY, describeTime, finishReminder, formatDate, parseDate, remindersAround, remindersIn, ringsOf, type Answered, type PushStatus, type Reminder, type Ring } from '@swanflowy/core';
import { reveal } from './address.ts';
import { isNative } from './data/api.ts';
import { api, disk, onSynced, outline, sync } from './data/engine.ts';
import { save, saved, toast, ui } from './ui.ts';

export type Permission = 'unknown' | 'granted' | 'inexact' | 'ask' | 'denied' | 'unavailable';

/** Our own Android code (see android/app/src/main/java). It keeps working while the app is closed. */
interface RemindersPlugin {
  /**
   * `unsent`: some edits are still waiting. `pending`: the specific times they add or remove.
   * `behind`: the server may have more, which the closed app fetched.
   * `ahead`: see `minutesAhead`. Android adds those itself, also for what it fetches.
   */
  schedule(options: { reminders: Reminder[]; pending: Pick<Reminder, 'id' | 'at'>[]; unsent: boolean; behind: boolean; ahead: number }): Promise<void>;
  /** What was marked as done on a notification and has not arrived yet. */
  answered(): Promise<{ done: Answered[] }>;
  arrived(options: { done: Answered[] }): Promise<void>;
  /** Lets the phone ask the server for reminders added on other devices. */
  connect(options: { url: string; token: string }): Promise<void>;
  permission(): Promise<{ state: Permission }>;
  request(): Promise<{ state: Permission }>;
  /** A notification was tapped. Also tells about the one that started the app. */
  addListener(event: 'opened', fn: (data: { id: string }) => void): Promise<unknown>;
}
const plugin = registerPlugin<RemindersPlugin>('Reminders');

const upcoming = (history?: number): Reminder[] =>
  remindersAround([...outline.walkMarked()].filter((n) => n.done === null && !n.mirrorOf).flatMap(remindersIn), new Date(), history);

/**
 * What keeps this device from the reminders that there are, unless its owner said not to want them here. Goes by the last
 * answer of `permissionState`, so that Today can show it at once.
 */
export function reminderProblem(): 'ask' | 'denied' | null {
  if (saved('reminders') === 'no') return null;
  const state = isNative ? saved('permission') : browserPermission();
  return (state === 'ask' || state === 'denied') && upcoming(DAY).length ? state : null;
}
export const declineReminders = () => save('reminders', 'no');

/** How many minutes earlier this device reminds of everything as well, and not only at its time. 0 is not at all. */
export const minutesAhead = () => Number(saved('ahead'));
export function remindAhead(minutes: string) {
  save('ahead', minutes);
  plan();
  void tellServer();
}

let offered = false;
/** Ask whether to notify. The next message replaces the question, so Today keeps asking until there is an answer. */
async function offer() {
  if (offered || ui.get().page === 'today') return;
  await permissionState();
  if (reminderProblem() !== 'ask') return;
  offered = true;
  toast('Get a notification when it is time?', { label: 'Allow', run: () => void askPermission() }, 0);
}

/** Whether the app on the phone has heard from the server since it last came to the front. */
let isCurrent = false;
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function plan() {
  const list = upcoming(isNative ? undefined : DAY);
  const ahead = minutesAhead();
  if (list.length) void offer();
  if (isNative) {
    // A sync can finish just before the phone learns that it was signed out.
    const { state } = sync.get();
    const behind = state === 'signed-out' || (state !== 'local' && !isCurrent);
    const pending = state === 'local' ? [] : outline.pendingReminders();
    void plugin.schedule({ reminders: list, pending, unsent: outline.pendingCount > 0, behind, ahead }).catch(console.error);
    return;
  }
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const wanted = new Map(ringsOf(list, ahead).map((r) => [`${r.id} ${r.at}`, r]));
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
      const isTooLate = r.of !== undefined && r.of <= formatDate(new Date(), true);
      if (node && node.done === null && !outline.isDeleted(r.id) && !isTooLate) void show(r);
    };
    // Timers stand still while a laptop sleeps. What it slept through, it shows when it wakes up.
    if (timers.has(key)) {
      if (wait <= 0) ring();
    } else if (wait > 0 && wait <= DAY) timers.set(key, setTimeout(ring, wait));
  }
}

async function show(r: Ring) {
  // The tag keeps several open tabs, and the server, from each showing their own copy.
  const options = { body: r.of ? describeTime(r.of) : 'Swanflowy', tag: `${r.id} ${r.at}`, icon: '/icon-192.png', data: r.id };
  const worker = await navigator.serviceWorker?.getRegistration();
  if (worker) await worker.showNotification(r.title, options);
  else new Notification(r.title, options).onclick = () => { focus(); reveal(r.id); };
}

let told: { to: typeof api; about: string; done: Promise<void> } | undefined;

/**
 * Has the server send the reminders to this browser too, so that they come while no window is open. An older server does
 * not know how, and neither do some browsers. Those are only asked again when the app starts.
 */
export function tellServer(): Promise<void> {
  if (isNative || browserPermission() !== 'granted') return Promise.resolve();
  const about = { zone: Intl.DateTimeFormat().resolvedOptions().timeZone, ahead: minutesAhead() };
  if (told?.to !== api || told.about !== JSON.stringify(about)) {
    const done = subscribe(about).catch((error: unknown) => console.warn('Reminders only come while Swanflowy is open:', error));
    told = { to: api, about: JSON.stringify(about), done };
  }
  return told.done;
}

async function subscribe(about: object) {
  const { key } = await api.json<PushStatus>('/api/push');
  const { pushManager } = await navigator.serviceWorker.ready;
  const wanted = { userVisibleOnly: true, applicationServerKey: key };
  const found = await pushManager.subscribe(wanted).catch(async () => {
    // The server had another key once.
    await (await pushManager.getSubscription())?.unsubscribe();
    return pushManager.subscribe(wanted);
  });
  await api.send('/api/push', { json: { ...found.toJSON(), ...about } });
}

export function startReminders() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    plan();
  };
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(flush, 1500);
  };
  outline.subscribe(soon);
  plan();
  if (isNative) {
    onSynced(() => {
      const first = !isCurrent;
      isCurrent = true;
      // A sync can finish while the alarm list is waiting on a suspended timer.
      if (document.visibilityState === 'hidden') flush();
      else if (first && !timer) soon();
    });
    const tell = () => void plugin.connect({ url: api.url, token: api.token ?? '' }).catch(console.error);
    let known = api;
    sync.subscribe(() => {
      if (api === known) return;
      known = api;
      // Protect reminders made on this phone before the first background fetch can replace them.
      isCurrent = false;
      flush();
      tell();
    });
    tell();
    void plugin.addListener('opened', ({ id }) => reveal(id));
    const catchUp = () => void plugin.answered().then(async ({ done }) => {
      // The closed app can fetch a new time for a familiar bullet before this page learns of it.
      const { state } = sync.get();
      const current = state === 'local' || (state === 'synced' && isCurrent);
      const known = done.filter((d) => {
        const node = outline.get(d.id);
        return node && (current || (!outline.isDeleted(d.id) && remindersIn(node).some((r) => r.at === d.at)));
      });
      for (const d of known) outline.run(finishReminder(outline, d, new Date(d.time)), { undo: false });
      // If saving fails, the phone still has the answer for the next start.
      if (known.length && await disk.editsSaved()) await plugin.arrived({ done: known });
    }).catch(console.error);
    catchUp();
    // Also when only the notifications were in front of it.
    addEventListener('focus', catchUp);
    document.addEventListener('visibilitychange', () => {
      // Android can suspend the page before its last edit reaches the alarm list.
      if (document.visibilityState === 'hidden' && timer) flush();
      isCurrent = false;
      if (document.visibilityState === 'visible') catchUp();
    });
  } else {
    setInterval(plan, 60_000);
    onSynced(() => void tellServer());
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
    void tellServer();
  }
  return permissionState();
}
