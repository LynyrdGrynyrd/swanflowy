import { useMemo, useSyncExternalStore } from 'react';
import { journal, Outline, SYNC_VERSION, type Pending, type SyncResponse } from '@swanflowy/core';
import { forgetRecent, recentKey } from '../recent.ts';
import { createStore } from '../store.ts';
import { Api, ApiError, deviceName, isNative, messageOf } from './api.ts';
import { Disk } from './disk.ts';
import { Drafts } from './drafts.ts';
import { handover } from './handover.ts';
import { left } from './left.ts';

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
  /** Attachments a restored copy could not provide. They have nothing to upload. */
  missingAfterRestore: new Map<string, string>(),
  restoreWarningSaved: true,
});

type TabMessage = { ops: Pending[]; confirmed: string[]; readDisk?: boolean } | { ask: 'who' } | { tab: string } | { signedOut: true };
const channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel('swanflowy') : null;

// A tab can finish writing and close before its message arrives. Never replace newer
// typing with the older version of an edit still on disk under the same key.
async function readMissedEdits() {
  // Until the disk catches up, even edits that were sent may still be in its queue.
  if (sync.get().diskProblem) return;
  // Avoid cloning the whole queue of a busy tab for every check.
  if (outline.pendingCount && !(await disk.journalKeys()).some((id) => !outline.hasPending(id))) return;
  // What pages left behind comes last: by then what was confirmed or stored meanwhile is gone from there.
  const missed = [...await disk.journal(), ...left()].filter((p) => p.tab !== outline.tab && !outline.hasPending(p.op.op));
  if (missed.length) outline.importPending(missed);
}

function tellOthers(ops: Pending[], confirmed: string[]) {
  if (!channel) return;
  try {
    channel.postMessage({ ops, confirmed } satisfies TabMessage);
  } catch {
    // A large message may not fit. Its failure must not interrupt Undo or retry the import.
    try {
      channel.postMessage({ ops: [], confirmed, readDisk: true } satisfies TabMessage);
    } catch { /* A closed channel leaves the next sync to find the edits. */ }
  }
}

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
  // The outline and the to-do sheet both keep each keystroke. Wait for a pause before updating links.
  let timer: ReturnType<typeof setTimeout>;
  const finish = () => { clearTimeout(timer); outline.finishRename(); };
  document.addEventListener('input', (e) => {
    clearTimeout(timer);
    if (!(e instanceof InputEvent && e.isComposing)) timer = setTimeout(finish, 1000);
  });
  document.addEventListener('focusout', finish);
  addEventListener('pagehide', finish);
  disk = await Disk.open();
  localDrafts = new Drafts(disk, outline.tab);
  disk.onError = (error) => {
    const name = error instanceof Error ? error.name : '';
    // Chromium can abort a transaction with an empty message. Still show the warning.
    const fallback = name === 'QuotaExceededError' ? 'Storage is full. Keep this page open and free up space.'
      : 'Keep this page open while Swanflowy tries again.';
    sync.set({ diskProblem: name === 'VersionError' ? 'Swanflowy was updated. Reload this page.' : messageOf(error).trim() || fallback });
  };
  disk.onRecovered = () => sync.set({ diskProblem: '' });
  disk.whole = () => outline.snapshot();
  void navigator.storage?.persist?.();

  // Held for as long as this tab lives, so that others can tell.
  void navigator.locks?.request(`tab:${outline.tab}`, () => untilClosed);
  const loaded = disk.load().then((stored) => {
    outline.load(stored);
    // Not before: an edit that another tab got confirmed meanwhile would be merged into the newer words.
    outline.importPending(left());
  });
  outline.onChange = (change) => {
    if (adopting) {
      const putOps = change.putOps.filter(adopting);
      if (putOps.length) disk.save({ ...change, putOps });
    } else if (!change.saved) disk.save(change);
    if (change.saved !== 'alone' && (change.putOps.length || change.delOps.length)) {
      tellOthers(change.putOps, change.delOps);
    }
    if (!change.putOps.length) return;
    // Without either way to tell we are alive, another tab may send this edit at any time.
    if (!navigator.locks && !channel) outline.closePending();
    onEdit();
    schedule();
  };
  const signedOut = () => {
    forgetRecent(true);
    localDrafts.leave();
    disk.stop();
    setTimeout(() => location.reload(), 500);
  };
  if (channel) {
    channel.onmessage = async ({ data }: MessageEvent<TabMessage>) => {
      fromDisk = false;
      // It can be about the edits that are being read right now.
      await loaded;
      if ('signedOut' in data) return signedOut();
      if ('ask' in data) {
        // After a tab was asleep, the answer comes too late.
        outline.closePending();
        return channel.postMessage({ tab: outline.tab } satisfies TabMessage);
      }
      if ('tab' in data) return void answers.add(data.tab);
      if (data.readDisk) await readMissedEdits().catch(() => {});
      if (data.ops.length) outline.importPending(data.ops);
      outline.noteConfirmedElsewhere(data.confirmed);
      disk.forget(data.confirmed);
      // With nothing in it, it says that another tab waits for this one.
      if (data.confirmed.length || !data.ops.length) schedule();
    };
  } else {
    addEventListener('storage', ({ key, oldValue, newValue }) => {
      if (key === recentKey && oldValue === '[]' && newValue === null) signedOut();
    });
  }

  await loaded;
  void disk.uploadCount().then((files) => sync.set({ files }), () => {});
  await adoptClosedTabs('startup');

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
function adopt(isGone: (tab: string) => boolean, needsWrite: (entry: Pending) => boolean) {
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

async function hold(owner: string, signal?: AbortSignal): Promise<boolean> {
  // Another edit of that owner can still arrive in a late message.
  if (held.has(owner)) return true;
  return new Promise<boolean>((done, fail) => {
    void navigator.locks.request(`tab:${owner}`, signal ? { signal } : { ifAvailable: true }, (lock) => {
      if (!lock) return done(false);
      held.add(owner);
      done(true);
      return untilClosed;
    }).catch((error) => signal?.aborted ? done(false) : fail(error));
  });
}

/** Sends what a closed tab left behind. The edits of a tab that is still open are its own to send. */
async function adoptClosedTabs(when: 'startup' | 'before' | 'after') {
  const others = [...outline.pendingTabs()].filter((t) => t !== outline.tab);
  if (!others.length) return;
  const gone = new Set<string>();
  if (navigator.locks && channel && (when !== 'startup' || (others.length === 1 && fromDisk))) {
    // Keep each previous owner's lock as well as our own. Another tab may be taking over too.
    // WebKit can release the lock a little after the tab closes. At the end of an
    // exchange, allow that handover without waiting indefinitely for a live writer.
    const signal = when === 'after' ? AbortSignal.timeout(ANSWER_MS) : undefined;
    await Promise.all(others.map(async (tab) => { if (await hold(tab, signal)) gone.add(tab); }));
  } else {
    let alive: Set<string>;
    if (navigator.locks) {
      alive = new Set((await navigator.locks.query()).held?.map((l) => l.name!.replace('tab:', '')));
    } else {
      answers.clear();
      channel?.postMessage({ ask: 'who' } satisfies TabMessage);
      await new Promise((done) => setTimeout(done, ANSWER_MS));
      alive = new Set(answers);
    }
    for (const tab of others) if (!alive.has(tab)) gone.add(tab);
  }
  if (!gone.size) return;

  // Read only after taking ownership. The writer could have closed with one more edit.
  const { entries, needsWrite } = handover(gone, held, await disk.journal(), left());
  outline.importPending(entries);
  if (when !== 'startup') outline.rememberOriginals(await disk.beforeHandover(outline.cursor, outline.epoch));
  adopt((tab) => gone.has(tab), needsWrite);
  return true;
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
  checked = (status.sync ?? 1) >= SYNC_VERSION ? api : null;
  return status;
}

async function checkVersion() {
  const { version } = await askServer();
  if (checked !== api) throw new ApiError(426, `Your server still runs version ${version}. Update it. Until then your edits stay on this device`);
}

async function exchange() {
  listening?.abort();
  // Only say "syncing" when it takes long enough to notice.
  const notice = setTimeout(() => sync.set({ state: 'syncing' }), 700);
  try {
    if (checked !== api) await checkVersion();
    await adoptClosedTabs('before');
    for (;;) {
      const confirmed = outline.confirmedSoFar();
      // Other tabs go first with what they typed first, but one that is asleep must not hold this one up for long.
      const patient = Date.now() - waitingSince < 5000;
      const request = outline.nextRequest(500, patient);
      const waiting = !request.ops.length && outline.hasUnsent;
      const response = await api.json<SyncResponse>('/api/sync', { json: request, timeout: 60_000 });
      // A server replaced since the last check may not understand the ZIP. Keep
      // the whole batch queued for the upgrade instead of marking it refused.
      if (response.refused?.length && request.ops[0]?.t === 'restore') await checkVersion();
      outline.receive(request, response, confirmed);
      if (response.more || response.reset) continue;
      if (!outline.hasUnsent) waitingSince = Infinity;
      else if (waiting) {
        if (waitingSince === Infinity) waitingSince = Date.now();
        // The other tab may be taking a break after it failed a few times.
        if (patient) tellOthers([], []);
        // What still waits after that is about a bullet that the server did not have yet.
        again ||= patient || response.rows.length > 0;
      } else continue;
      // Even the last request may have been in flight when another tab saved and closed.
      await readMissedEdits();
      // An owner we already knew about could have closed during that request too.
      if (outline.pendingCount && await adoptClosedTabs('after') && outline.hasUnsent) continue;
      break;
    }
    failures = 0;
    clearTimeout(notice);
    // The tab that queued an attachment may already have closed.
    const files = await disk.uploadCount();
    sync.set({ state: 'synced', message: '', files, ...(!files && { fileProblem: '' }) });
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
      await localDrafts.clear({ leaving: true });
      forgetRecent();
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
      : [...await disk.journal(), ...left()].some((p) => p.tab !== outline.tab);
    if (elsewhere || files > expected || (outline.pendingCount && outline.version !== before)) {
      sync.set({ files, ...(ended && { state: 'signed-out' as const, message: 'Sign in again to keep syncing' }) });
      if (elsewhere) throw new Error('Another tab has unsynced edits. Swanflowy kept the copy in this browser. Close the other tab, reload here and sync before signing out again.');
      throw new Error('New work arrived. Swanflowy kept the copy in this browser. Sync it before signing out again.');
    }
  }
  if (isNative) {
    await localDrafts.clear({ leaving: true });
    forgetRecent();
    await disk.setMeta('server', undefined);
    api = new Api();
    sync.set({ state: 'local', message: '' });
  } else {
    // The page itself stays as it is until it loads again: a form to sign in would lose what is typed there meanwhile.
    localDrafts.leave();
    disk.stop();
    // Other tabs show the same outline; let them stop writing before everything is removed.
    if (channel) channel.postMessage({ signedOut: true } satisfies TabMessage);
    else {
      // Only this removal means sign-out, even when there were no recent places.
      try { localStorage.setItem(recentKey, '[]'); } catch { /* Storage may be unavailable. */ }
      forgetRecent(true);
    }
    await new Promise((done) => setTimeout(done, 100));
    await disk.wipe();
    forgetRecent(true);
    // Only now: a browser may never answer that, and the WebKit of the tests loses the page over it.
    await Promise.race([endPush().catch(() => {}), new Promise((done) => setTimeout(done, 1000))]);
    location.replace('/#/');
    location.reload();
  }
}
