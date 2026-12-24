import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isPages, type Capture } from '@swanflowy/core';
import { isNative } from './data/api.ts';
import { openCapture } from './ui.ts';

/** Something to add: from the home screen, the quick settings, or shared by another app. */
interface Add { as: Capture; voice: boolean; text: string; files: { path: string; name: string; type: string }[] }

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
  addListener(event: 'add', fn: (data: Add) => void): Promise<PluginListenerHandle>;
}
export const phone = registerPlugin<PhonePlugin>('Phone');

export function startPhone() {
  if (!isNative) return;
  void phone.addListener('add', async ({ as, voice, text, files }) => {
    const got = await Promise.all(files.map(async (f) => {
      const blob = await (await fetch(Capacitor.convertFileSrc(f.path))).blob();
      return new File([blob], f.name, { type: f.type || blob.type });
    }));
    openCapture({ as: isPages(text) ? 'idea' : as, voice, text, files: got });
  });
}
