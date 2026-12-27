import { useMemo, useSyncExternalStore } from 'react';
import { journal, Outline, SYNC_VERSION, type Pending, type SyncResponse } from '@swanflowy/core';
import { createStore } from '../store.ts';
import { Api, ApiError, deviceName, isNative, messageOf } from './api.ts';
import { Disk } from './disk.ts';
import { Drafts } from './drafts.ts';

export type SyncState =
  /** Android app used without a server. */
  | 'local'
  | 'syncing'
  | 'synced'
  | 'offline'
  /** The server does not know this device (any more). */
  | 'signed-out'
  | 'error';

/** Browsers only have locks on https pages. Without, a tab that does not answer for this long is taken for closed. */
const ANSWER_MS = 300;
export const outline = new Outline({ closesAfter: navigator.locks ? Infinity : ANSWER_MS - 50 });
/** For what shows more than one bullet. */
export const useOutlineVersion = () => useSyncExternalStore(outline.subscribe, () => outline.version);
export const useJournal = () => {
  const version = useOutlineVersion();
  return useMemo(() => journal(outline), [version]);
};
/** How many edits the server does not have yet. */
export const usePendingCount = () => useSyncExternalStore(outline.subscribe, () => outline.pendingCount);
export let disk: Disk;
export let localDrafts: Drafts;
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

export async function saveImport(entries: Iterable<Pending>, signal: AbortSignal, progress: (queued: number) => void) {
  await disk.saveImport(entries, signal, progress);
  // Copying a large file into a tab message can itself take seconds. Check only after the transaction
  // committed, so any tab that starts after this check will already have the edits on disk.
  if (channel && navigator.locks) {
    const locks = await navigator.locks.query().catch(() => null);
    const tabs = locks?.held?.filter((l) => l.name?.startsWith('tab:'));
    if (tabs?.length === 1 && tabs[0]!.name === `tab:${outline.tab}` && !locks?.pending?.length) return 'alone';
  }
  return 'shared';
}

/** `onEdit` is called for what is edited in this tab, and not for what comes from elsewhere. */
export async function openEngine(onEdit: () => void): Promise<void> {
  disk = await Disk.open();
  localDrafts = new Drafts(disk, outline.tab);
  disk.onError = (error) => {
    const name = error instanceof Error ? error.name : '';
    // Chromium can abort a transaction with an empty message. An empty diskProblem means it is safe to close.
    const fallback = name === 'QuotaExceededError' ? 'Storage is full. Keep this page open and free up space.'
      : 'Keep this page open while Swanflowy tries again.';
    sync.set({ diskProblem: name === 'VersionError' ? 'Swanflowy was updated. Reload this page.' : messageOf(error).trim() || fallback });
  };
  disk.onRecovered = () => sync.set({ diskProblem: '' });
  disk.whole = () => outline.snapshot();
  void navigator.storage?.persist?.();

  // Held for as long as this tab lives, so that others can tell.
  void navigator.locks?.request(`tab:${outline.tab}`, () => untilClosed);
  const loaded = disk.load().then((stored) => outline.load(stored));
  outline.onChange = (change) => {
    if (adopting) {
      const putOps = change.putOps.filter(adopting);
      if (putOps.length) disk.save({ ...change, putOps });
    } else if (!change.saved) disk.save(change);
    if (change.saved !== 'alone' && (change.putOps.length || change.delOps.length)) {
      channel?.postMessage({ ops: change.putOps, confirmed: change.delOps } satisfies TabMessage);
    }
    if (!change.putOps.length) return;
    onEdit();
    schedule();
  };
  if (channel) {
    channel.onmessage = async ({ data }: MessageEvent<TabMessage>) => {
      fromDisk = false;
      // It can be about the edits that are being read right now.
      await loaded;
      if ('signedOut' in data) {
        localDrafts.leave();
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
      outline.noteConfirmedElsewhere(data.confirmed);
      // With nothing in it, it says that another tab waits for this one.
      if (data.confirmed.length || !data.ops.length) schedule();
    };
  }

  await loaded;
  void disk.uploadCount().then((files) => sync.set({ files }), () => {});
  await adoptClosedTabs(true);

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
    if (document.visibilityState !== 'visible') return;
    outline.retryRefused();
    void syncNow();
  });
}

const untilClosed = new Promise<never>(() => {});
/** Only for the synchronous change from outline.adopt. New edits always go to disk. */
let adopting: ((entry: Pending) => boolean) | undefined;
function adopt(isGone: (tab: string) => boolean, needsWrite = (_: Pending) => true) {
  adopting = needsWrite;
  try {
    outline.adopt(isGone);
  } finally {
    adopting = undefined;
  }
}

// Until a message arrives, all edits of other tabs came straight from the journal.
let fromDisk = true;
const held = new Set<string>();

async function hold(owner: string): Promise<boolean> {
  // Another edit of that owner can still arrive in a late message.
  if (held.has(owner)) return true;
  return new Promise<boolean>((done, fail) => {
    void navigator.locks.request(`tab:${owner}`, { ifAvailable: true }, (lock) => {
      if (!lock) return done(false);
      held.add(owner);
      done(true);
      return untilClosed;
    }).catch(fail);
  });
}

/** Sends what a closed tab left behind. The edits of a tab that is still open are its own to send. */
async function adoptClosedTabs(atStartup = false) {
  const others = [...outline.pendingTabs()].filter((t) => t !== outline.tab);
  if (!others.length) return;
  let alive: Set<string>;
  if (navigator.locks) {
    // Keep each previous owner's lock as well as our own. At startup we can wait for a
    // full handover. Once typing is possible, new words could be lost behind a long write.
    if (channel && (!atStartup || (others.length === 1 && fromDisk))) {
      const closed = await Promise.all(others.map(hold));
      if (!closed.some(Boolean)) return;
      const gone = (tab: string) => held.has(tab);
      if (fromDisk) return adopt(gone, () => false);
      // A broadcast can get here before the write finishes. Even the same edit may have
      // new text under its old key. Write only what the owner did not leave on disk.
      const saved = new Map<string, Pending>();
      for (const p of await disk.journal().catch(() => [])) if (held.has(p.tab)) saved.set(p.op.op, p);
      return adopt(gone, ({ n, op }) => {
        const was = saved.get(op.op);
        return was?.n !== n || JSON.stringify(was.op) !== JSON.stringify(op);
      });
    }
    alive = new Set((await navigator.locks.query()).held?.map((l) => l.name!.replace('tab:', '')));
  } else {
    // Ask around.
    answers.clear();
    channel?.postMessage({ ask: 'who' } satisfies TabMessage);
    await new Promise((done) => setTimeout(done, ANSWER_MS));
    alive = new Set(answers);
  }
  adopt((tab) => !alive.has(tab));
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
      const patient = Date.now() - waitingSince < 5000;
      const request = outline.nextRequest(500, patient);
      const waiting = !request.ops.length && outline.hasUnsent;
      const response = await api.json<SyncResponse>('/api/sync', { json: request, timeout: 60_000 });
      outline.receive(request, response, confirmed);
      if (response.more || response.reset) continue;
      if (!outline.hasUnsent) waitingSince = Infinity;
      else if (waiting) {
        if (waitingSince === Infinity) waitingSince = Date.now();
        // The other tab may be taking a break after it failed a few times.
        if (patient) channel?.postMessage({ ops: [], confirmed: [] } satisfies TabMessage);
        // What still waits after that is about a bullet that the server did not have yet.
        again ||= patient || response.rows.length > 0;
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
    timer = setTimeout(() => void syncNow(), Math.min(60_000, 1500 * 2 ** failures));
  }
}

/** Keeps a request open that the server answers as soon as another device changes something. */
async function listen() {
  const mine = (listening = new AbortController());
  while (!mine.signal.aborted && connected()) {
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
  if (isNative) {
    if (api.url && api.url !== url) {
      await localDrafts.enable(false);
      localDrafts.leave();
    }
    await disk.setMeta('server', { url, token });
  }
  api = new Api(url, token ?? null);
  sync.set({ state: 'syncing', message: '' });
  await syncNow();
}

/** Or reminders would go on coming to this browser when the server could not be told that it is signed out. */
async function endPush() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const worker = await navigator.serviceWorker?.getRegistration();
  await (await worker?.pushManager?.getSubscription())?.unsubscribe();
}

/** Signs out. The outline stays on the phone, but is removed from a browser, which may be shared. */
export async function disconnect(): Promise<void> {
  listening?.abort();
  clearTimeout(timer);
  const before = outline.version;
  const expected = sync.get().files;
  const ended = await api.send('/api/logout', { json: {} }).then(() => true, () => false);
  if (!isNative) {
    // The request can take half a minute. The owner never agreed to lose work added in the meantime.
    const files = await disk.uploadCount();
    // A tab can have saved a file without having had time to announce it yet.
    const elsewhere = channel ? (await disk.journalKeys()).some((id) => !outline.hasPending(id))
      : (await disk.journal()).some((p) => p.tab !== outline.tab);
    if (elsewhere || files > expected || (outline.pendingCount && outline.version !== before)) {
      sync.set({ files, ...(ended && { state: 'signed-out' as const, message: 'Sign in again to keep syncing' }) });
      if (elsewhere) throw new Error('Another tab has unsynced edits. Swanflowy kept the copy in this browser. Close the other tab, reload here and sync before signing out again.');
      throw new Error('New work arrived. Swanflowy kept the copy in this browser. Sync it before signing out again.');
    }
  }
  localDrafts.leave();
  if (isNative) {
    await localDrafts.enable(false);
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
    // Only now: a browser may never answer that, and the WebKit of the tests loses the page over it.
    await Promise.race([endPush().catch(() => {}), new Promise((done) => setTimeout(done, 1000))]);
    location.replace('/#/');
    location.reload();
  }
}
