import { Outline, type Change, type Pending, type SyncResponse } from '@swanflowy/core';
import { createStore } from '../store.ts';
import { Api, ApiError, deviceName, isNative } from './api.ts';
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

export const outline = new Outline();
export let disk: Disk;
export let api = new Api();

export const sync = createStore({
  state: 'offline' as SyncState,
  message: '',
  lastSynced: 0,
  /** Something could not be written to this device. */
  diskProblem: '',
});

type TabMessage = { ops: Pending[]; confirmed: string[] };
const channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel('swanflowy') : null;

export async function openEngine(): Promise<void> {
  disk = await Disk.open();
  disk.onError = (error) => sync.set({ diskProblem: error instanceof Error ? error.message : String(error) });
  void navigator.storage?.persist?.();

  // Held for as long as this tab lives, so that others can tell.
  void navigator.locks?.request(`tab:${outline.tab}`, () => new Promise(() => {}));
  outline.load(await disk.load());
  outline.onChange = (change) => {
    disk.save(change);
    if (change.clearRows) void disk.reuploadAll();
    if (change.putOps.length || change.delOps.length) {
      channel?.postMessage({ ops: change.putOps, confirmed: change.delOps } satisfies TabMessage);
    }
    if (change.putOps.length) schedule();
  };
  await adoptClosedTabs();
  if (channel) {
    channel.onmessage = ({ data }: MessageEvent<TabMessage>) => {
      if (data.ops.length) outline.importPending(data.ops);
      if (data.confirmed.length) {
        outline.noteConfirmedElsewhere(data.confirmed);
        schedule();
      }
    };
  }

  if (isNative) {
    const server = await disk.getMeta<{ url: string; token: string }>('server');
    if (server) api = new Api(server.url, server.token);
    else sync.set({ state: 'local' });
  }
  addEventListener('online', () => void syncNow());
  addEventListener('offline', () => sync.get().state !== 'local' && sync.set({ state: 'offline' }));
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void syncNow());
}

async function adoptClosedTabs() {
  if (![...outline.pendingTabs()].some((t) => t !== outline.tab)) return;
  const held = (await navigator.locks?.query())?.held ?? [];
  const alive = new Set(held.map((l) => l.name));
  outline.adopt((tab) => !alive.has(`tab:${tab}`));
}

// ---- syncing ----------------------------------------------------------------

let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | null = null;
let again = false;
let failures = 0;
let listening: AbortController | null = null;
const afterSync = new Set<() => void>();

/** Called after each successful sync, for work that also needs the server. */
export function onSynced(fn: () => void) {
  afterSync.add(fn);
}

const connected = () => sync.get().state !== 'local' && sync.get().state !== 'signed-out';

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
      schedule(50);
    }
  });
  return running;
}

async function exchange() {
  listening?.abort();
  // Only say "syncing" when it takes long enough to notice.
  const notice = setTimeout(() => sync.set({ state: 'syncing' }), 700);
  try {
    await adoptClosedTabs();
    for (;;) {
      const confirmed = outline.confirmedSoFar();
      const request = outline.nextRequest();
      const response = await api.json<SyncResponse>('/api/sync', { json: request, timeout: 60_000 });
      outline.receive(request, response, confirmed);
      if (!response.more && !response.reset && !outline.hasUnsent) break;
    }
    failures = 0;
    clearTimeout(notice);
    sync.set({ state: 'synced', message: '', lastSynced: Date.now() });
    for (const fn of afterSync) fn();
    void listen();
  } catch (error) {
    clearTimeout(notice);
    if (error instanceof ApiError && error.status === 401) {
      sync.set({ state: 'signed-out', message: 'Sign in again to keep syncing' });
      return;
    }
    failures++;
    const unreachable = error instanceof ApiError && error.status === 0;
    if (!unreachable) console.error(error);
    sync.set({ state: unreachable ? 'offline' : 'error', message: error instanceof Error ? error.message : String(error) });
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
      if (!mine.signal.aborted) schedule(3000);
      return;
    }
  }
}

// ---- connecting -----------------------------------------------------------------

export type Credentials = { password: string; code?: string };

/** Signs in (or sets the first password, when a setup code is given) and starts syncing. */
export async function connect(url: string, { password, code }: Credentials): Promise<void> {
  const fresh = new Api(url);
  const path = code === undefined ? '/api/login' : '/api/setup';
  const { token } = await fresh.json<{ token?: string }>(path, { json: { password, code, device: deviceName(), token: isNative } });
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
    sync.set({ state: 'signed-out' });
    await disk.wipe();
    location.replace('/#/');
    location.reload();
  }
}

export type { Change };
