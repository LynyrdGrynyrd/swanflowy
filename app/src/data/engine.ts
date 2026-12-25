import { useSyncExternalStore } from 'react';
import { Outline, SYNC_VERSION, type Pending, type SyncResponse } from '@swanflowy/core';
import { createStore } from '../store.ts';
import { Api, ApiError, deviceName, isNative, messageOf } from './api.ts';
import { Disk } from './disk.ts';

export type SyncState =
  /** Android app used without a server. */
  | 'local'
  | 'syncing'
  | 'synced'
  | 'offline'
  /** The server does not know this device (any more). */
  | 'signed-out'
  | 'error';

/** How long the other tabs wait for an answer to the question who is there. */
const ANSWER_WITHIN = 300;
/**
 * Without locks, another tab may take over what waits here while this one is too busy to answer. Keys that were pressed
 * meanwhile come before that question, so after a pause in which that can happen, nothing is added to what waits.
 */
export const outline = new Outline({ joinWithin: navigator.locks ? Infinity : ANSWER_WITHIN - 100 });
/** For what shows more than one bullet. */
export const useOutlineVersion = () => useSyncExternalStore(outline.subscribe, () => outline.version);
export let disk: Disk;
export let api = new Api();

export const sync = createStore({
  state: 'offline' as SyncState,
  message: '',
  /** Something could not be written to this device. */
  diskProblem: '',
  /** Attachments that are only on this device so far, and why, if there is a reason. */
  files: 0,
  fileProblem: '',
});

type TabMessage = { ops: Pending[]; confirmed: string[] } | { ask: 'who' } | { tab: string } | { signedOut: true };
const channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel('swanflowy') : null;

/** `onEdit` is called for what is edited in this tab, and not for what comes from elsewhere. */
export async function openEngine(onEdit: () => void): Promise<void> {
  disk = await Disk.open();
  disk.onError = (error) => {
    const newer = error instanceof Error && error.name === 'VersionError';
    sync.set({ diskProblem: newer ? 'Swanflowy was updated. Reload this page.' : messageOf(error) });
  };
  disk.onRecovered = () => sync.set({ diskProblem: '' });
  disk.whole = () => outline.snapshot();
  void navigator.storage?.persist?.();

  // Held for as long as this tab lives, so that others can tell.
  void navigator.locks?.request(`tab:${outline.tab}`, () => new Promise(() => {}));
  outline.load(await disk.load());
  if (await disk.getMeta('reupload')) void disk.reuploadAll();
  void disk.waitingUploads().then((files) => sync.set({ files: files.length }), () => {});
  outline.onChange = (change) => {
    disk.save(change);
    if (change.clearRows) void disk.reuploadAll();
    if (change.putOps.length || change.delOps.length) {
      channel?.postMessage({ ops: change.putOps, confirmed: change.delOps } satisfies TabMessage);
    }
    if (!change.putOps.length) return;
    onEdit();
    schedule();
  };
  if (channel) {
    channel.onmessage = ({ data }: MessageEvent<TabMessage>) => {
      if ('signedOut' in data) {
        disk.stop();
        return void setTimeout(() => location.reload(), 500);
      }
      if ('ask' in data) {
        // After a tab was asleep, the answer comes too late.
        outline.closePending();
        return channel.postMessage({ tab: outline.tab } satisfies TabMessage);
      }
      if ('tab' in data) return void answers.add(data.tab);
      if (data.ops.length) outline.importPending(data.ops);
      if (data.confirmed.length) {
        outline.noteConfirmedElsewhere(data.confirmed);
        schedule();
      }
    };
  }

  await adoptClosedTabs();

  if (isNative) {
    const server = await disk.getMeta<{ url: string; token: string }>('server');
    if (server) api = new Api(server.url, server.token);
    else sync.set({ state: 'local' });
  }
  addEventListener('online', () => void syncNow());
  addEventListener('offline', () => sync.get().state !== 'local' && sync.set({ state: 'offline' }));
  document.addEventListener('visibilitychange', () => {
    // Out of sight, a tab may miss that another one took it for closed: Safari tells a page behind the Back button nothing.
    outline.closePending();
    if (isLeft()) listening?.abort();
    if (document.visibilityState !== 'visible') return;
    outline.retryRefused();
    void syncNow();
  });
}

/** Sends what a closed tab left behind. The edits of a tab that is still open are its own to send. */
async function adoptClosedTabs() {
  const others = () => [...outline.pendingTabs()].filter((t) => t !== outline.tab);
  if (!others().length) return;
  let alive: Set<string>;
  if (navigator.locks) {
    alive = new Set((await navigator.locks.query()).held?.map((l) => l.name!.replace('tab:', '')));
  } else {
    // Browsers only have locks on https pages; without, ask around.
    answers.clear();
    channel?.postMessage({ ask: 'who' } satisfies TabMessage);
    await new Promise((done) => setTimeout(done, ANSWER_WITHIN));
    alive = new Set(answers);
  }
  outline.adopt((tab) => !alive.has(tab));
}
const answers = new Set<string>();

// ---- syncing ----------------------------------------------------------------

let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | null = null;
let again = false;
let failures = 0;
let listening: AbortController | null = null;
/** The server that is known to understand all edits. Asked again after each interruption: it may be another version now. */
let checked: Api | null = null;
/** Since when edits are held back for those of another tab. */
let waitingSince = Infinity;
const afterSync = new Set<() => void>();

/** Called after each successful sync, for work that also needs the server. */
export function onSynced(fn: () => void) {
  afterSync.add(fn);
}

/**
 * The Android app, while something else is in front of it. Then it only sends what it still has: to go on asking takes from
 * the battery, and RefreshWorker looks after the reminders. In a browser, the page itself has to know of those.
 */
const isLeft = () => isNative && document.visibilityState !== 'visible';

/** Whether there is a server to sync with, reachable or not. */
export const connected = () => sync.get().state !== 'local' && sync.get().state !== 'signed-out';

function schedule(delay = 350) {
  if (!connected()) return;
  if (running) again = true;
  else {
    clearTimeout(timer);
    timer = setTimeout(() => void syncNow(), delay);
  }
}

/** Sends waiting edits and fetches everything new. */
export function syncNow(): Promise<void> {
  if (!connected()) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  clearTimeout(timer);
  running = exchange().finally(() => {
    running = null;
    if (again) {
      again = false;
      schedule(waitingSince === Infinity ? 50 : 250);
    }
  });
  return running;
}

/** What the server says about itself. If it is new enough to sync with, it is not asked again. */
export async function askServer() {
  const status = await api.status();
  if ((status.sync ?? 1) >= SYNC_VERSION) checked = api;
  return status;
}

async function exchange() {
  listening?.abort();
  // Only say "syncing" when it takes long enough to notice.
  const notice = setTimeout(() => sync.set({ state: 'syncing' }), 700);
  try {
    if (checked !== api) {
      const { version } = await askServer();
      if (checked !== api) throw new ApiError(426, `Your server still runs version ${version}. Update it; until then your edits stay on this device`);
    }
    await adoptClosedTabs();
    for (;;) {
      const confirmed = outline.confirmedSoFar();
      // Other tabs go first with what they typed first, but one that is asleep must not hold this one up for long.
      const request = outline.nextRequest(500, Date.now() - waitingSince < 5000);
      const waiting = !request.ops.length && outline.hasUnsent;
      const response = await api.json<SyncResponse>('/api/sync', { json: request, timeout: 60_000 });
      outline.receive(request, response, confirmed);
      if (response.more || response.reset) continue;
      if (!outline.hasUnsent) waitingSince = Infinity;
      else if (waiting) {
        if (waitingSince === Infinity) waitingSince = Date.now();
        again = true;
      } else continue;
      break;
    }
    failures = 0;
    clearTimeout(notice);
    sync.set({ state: 'synced', message: '' });
    for (const fn of afterSync) fn();
    void listen();
  } catch (error) {
    clearTimeout(notice);
    checked = null;
    if (error instanceof ApiError && error.status === 401) {
      sync.set({ state: 'signed-out', message: 'Sign in again to keep syncing' });
      return;
    }
    failures++;
    const unreachable = error instanceof ApiError && error.status === 0;
    if (!unreachable && !(error instanceof ApiError && error.status === 426)) console.error(error);
    sync.set({ state: unreachable ? 'offline' : 'error', message: messageOf(error) });
    if (isLeft() && !outline.hasUnsent) return;
    timer = setTimeout(() => void syncNow(), Math.min(60_000, 1500 * 2 ** failures));
  }
}

/** Keeps a request open that the server answers as soon as another device changes something. */
async function listen() {
  const mine = (listening = new AbortController());
  while (!mine.signal.aborted && connected() && !isLeft()) {
    try {
      const { changed } = await api.json<{ changed: boolean }>(`/api/wait?cursor=${outline.cursor}`, { signal: mine.signal, timeout: 60_000 });
      if (changed && !mine.signal.aborted) return void syncNow();
    } catch {
      if (mine.signal.aborted) return;
      checked = null;
      schedule(3000);
      return;
    }
  }
}

// ---- connecting -----------------------------------------------------------------

/** With a passkey, or with the code that the phone's browser brought. */
type Credentials = { password: string } | { passkey: unknown } | { code: string; verifier: string };

/** Signs in (or sets the first password, with the setup code) and starts syncing. */
export async function connect(url: string, credentials: Credentials, path: '/api/login' | '/api/setup' = '/api/login'): Promise<void> {
  const fresh = new Api(url);
  const { token } = await fresh.json<{ token?: string }>(path, { json: { ...credentials, device: deviceName(), token: isNative } });
  if (isNative) await disk.setMeta('server', { url, token });
  api = new Api(url, token ?? null);
  sync.set({ state: 'syncing', message: '' });
  await syncNow();
}

/** Signs out. The outline stays on the phone, but is removed from a browser, which may be shared. */
export async function disconnect(): Promise<void> {
  listening?.abort();
  clearTimeout(timer);
  await api.send('/api/logout', { json: {} }).catch(() => {});
  if (isNative) {
    await disk.setMeta('server', undefined);
    api = new Api();
    sync.set({ state: 'local', message: '' });
  } else {
    // The page itself stays as it is until it loads again: a form to sign in would lose what is typed there meanwhile.
    disk.stop();
    // Other tabs show the same outline; let them stop writing before everything is removed.
    channel?.postMessage({ signedOut: true } satisfies TabMessage);
    await new Promise((done) => setTimeout(done, 100));
    await disk.wipe();
    location.replace('/#/');
    location.reload();
  }
}
