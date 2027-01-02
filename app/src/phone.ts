import { App as NativeApp } from '@capacitor/app';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isPages, type Capture } from '@swanflowy/core';
import { go } from './address.ts';
import { isNative } from './data/api.ts';
import { connect, disk } from './data/engine.ts';
import type { Asked } from './passkey.ts';
import { PLACES } from './places.ts';
import { fail, openBox, openCapture, toast } from './ui.ts';

/** Something to add: from the home screen, the quick settings, or shared by another app. */
interface Add { as: Capture; voice: boolean; text: string; files: { path: string; name: string; type: string }[]; unreadable?: number }

/** What this phone lets us offer, instead of explaining how to do it by hand. */
export interface Ways { widget: boolean; tile: boolean }

export interface LockState { available: boolean; on: boolean }

/** Our own Android code (see android/app/src/main/java/app/swanflowy/PhonePlugin.java). */
interface PhonePlugin {
  /** Whether Android can turn speech into text by itself, without a connection. */
  speech(): Promise<{ available: boolean }>;
  /** Resolves when it is listening. */
  listen(options: { language: string }): Promise<void>;
  /** Finish what is being said; "ended" follows. */
  stop(): Promise<void>;
  cancel(): Promise<void>;
  /** The lock that asks for a fingerprint, a face or the PIN. `available`: the phone has a screen lock. */
  lock(): Promise<LockState>;
  /** Android asks first whether it is the owner. */
  setLock(options: { on: boolean }): Promise<LockState>;
  ways(): Promise<Ways>;
  /** Android asks where to put the bar for writing something down. */
  addWidget(): Promise<void>;
  /** Android asks whether to add the tile. `added`: it is there now. */
  addTile(): Promise<{ added: boolean }>;
  addListener(event: 'words', fn: (data: { text: string }) => void): Promise<PluginListenerHandle>;
  /** `problem`: "language" when Android still has to download it, or something to show. */
  addListener(event: 'ended', fn: (data: { text: string; problem?: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'today', fn: () => void): Promise<PluginListenerHandle>;
  addListener(event: 'add', fn: (data: Add) => void): Promise<PluginListenerHandle>;
}
export const phone = registerPlugin<PhonePlugin>('Phone');

/** Any app can send us an address like this one. It only counts when it answers what we asked last, and once. */
async function signedIn(link: string) {
  const answer = new URLSearchParams(link.slice(link.indexOf('?') + 1));
  const asked = await disk.getMeta<Asked>('signing-in');
  if (!asked || answer.get('state') !== asked.state) return;
  await disk.setMeta('signing-in', undefined);
  await connect(asked.url, { code: answer.get('code') ?? '', verifier: asked.verifier });
}

export function startPhone() {
  if (!isNative) return;
  void NativeApp.addListener('appUrlOpen', ({ url }) => void signedIn(url).catch(fail));
  void phone.addListener('today', () => {
    // Changing pages closes forms, including ones with unsaved words.
    if (openBox()) return toast('Finish here first, then tap Open Today again.');
    go(PLACES.today.to);
  });
  // Keep the order even when the first share takes longer to read.
  let pending = Promise.resolve();
  void phone.addListener('add', (addition) => {
    pending = pending.then(() => receive(addition)).catch(fail);
  });
}

async function receive({ as, voice, text, files, unreadable = 0 }: Add) {
  // The widget and tile open an ordinary draft. Only shares bring words or files.
  if (!text && !files.length && !unreadable) return openCapture({ as, voice });
  const results = await Promise.allSettled(files.map(async (f) => {
    const response = await fetch(Capacitor.convertFileSrc(f.path));
    if (!response.ok) throw new Error('Shared file unavailable');
    const blob = await response.blob();
    return new File([blob], f.name, { type: f.type || blob.type });
  }));
  const got = results.flatMap((r) => r.status === 'fulfilled' ? [r.value] : []);
  openCapture({ as: isPages(text) ? 'idea' : as, voice, text, files: got, unreadable: unreadable + files.length - got.length });
}
