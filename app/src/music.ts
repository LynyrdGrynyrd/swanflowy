import { nextTrack, tracksIn, type FileRef } from '@swanflowy/core';
import { disk, outline, sync } from './data/engine.ts';
import { loadFile } from './data/files.ts';
import { createStore } from './store.ts';
import { save, saved, toast } from './ui.ts';

/** Music for writing: the songs that the owner attached to a bullet. It goes on when another page is opened. */
export const music = createStore({
  /** That bullet, chosen on this device. */
  list: saved('music') ?? '',
  /** It is wanted. While something else has to be heard, it waits. */
  on: false,
  volume: Number(saved('volume') ?? 0.5),
});
export const songs = () => tracksIn(outline, music.get().list);

const audio = new Audio();
const played = new Set<string>();
let last = '';
/** Fetched while the one before it plays, so that there is no gap, also with the screen off. */
let coming: FileRef | undefined;
let title = '';
/** Goes up with each change, so that a song that was still loading for an earlier one is dropped. */
let turn = 0;
/** For how many reasons it waits. */
let holds = 0;
const isWanted = () => music.get().on && !holds;

/** Browsers allow no sound before the first tap, so this has to come from one. */
export function play() {
  if (music.get().on || !songs().length) return;
  music.set({ on: true });
  goOn();
}

export function pause() {
  turn++;
  music.set({ on: false });
  silence();
}

export function next() {
  music.set({ on: true });
  void change();
}

/** Plays what is attached to this bullet from now on, or nothing when there is none. */
export function chooseMusic(list: string) {
  pause();
  save('music', list);
  music.set({ list });
  played.clear();
  coming = undefined;
  if (list) next();
}

export function setVolume(volume: number) {
  save('volume', String(volume));
  music.set({ volume });
  setLoudness();
}

function goOn() {
  if (!isWanted()) return;
  if (!audio.src || audio.ended || audio.error) void change();
  else audio.play().catch(() => { if (isWanted()) void change(); });
}

/** Plays the next song that can be played. Each is tried once, so this ends when all of them are missing or broken. */
async function change() {
  const mine = ++turn;
  let left = songs();
  if (sync.get().state !== 'synced') {
    // A server that is out of reach can take minutes to not answer. So then it is about what is on this device, if anything is.
    const stored = await disk.storedBlobs();
    const here = left.filter((s) => stored.has(s.hash));
    if (here.length) left = here;
  }
  while (left.length) {
    const song = left.find((s) => s.hash === coming?.hash) ?? nextTrack(left, played, last)!;
    coming = undefined;
    try {
      const url = URL.createObjectURL(await loadFile(song));
      if (mine !== turn) return URL.revokeObjectURL(url);
      URL.revokeObjectURL(audio.src);
      audio.src = url;
      title = song.name.replace(/\.\w+$/, '');
      if (isWanted()) await audio.play();
      played.add((last = song.hash));
      coming = nextTrack(songs(), played, last);
      if (coming) void loadFile(coming).catch(() => {});
      return;
    } catch {
      if (mine !== turn || !isWanted()) return;
      left = left.filter((s) => s.hash !== song.hash);
    }
  }
  pause();
  toast('None of this music can be played right now');
}
audio.onended = () => void change();
// It broke off in the middle. One that does not even begin is noticed where it is started.
audio.onerror = () => audio.currentTime > 0 && isWanted() && void change();
// Android stops it for a phone call, and lets it go on after that.
audio.onpause = () => { if (audio.paused && !audio.ended && !holds) music.set({ on: false }); };
audio.onplay = () => music.set({ on: true });

// ---- how loud --------------------------------------------------------------------

/** From 0 to 1: it comes in softly. */
let risen = 0;
let rising: ReturnType<typeof setInterval>;
/** To the ear, half of this is about half as loud. */
const setLoudness = () => { audio.volume = risen * music.get().volume ** 2; };

audio.onplaying = () => {
  setButtons(true);
  clearInterval(rising);
  rising = setInterval(() => {
    risen = Math.min(1, risen + 0.05);
    setLoudness();
    if (risen === 1) clearInterval(rising);
  }, 100);
};

function silence() {
  audio.pause();
  clearInterval(rising);
  risen = 0;
  setLoudness();
}

// ---- something else has to be heard ------------------------------------------------

/** Silence for as long as the microphone listens, or something else plays. What this returns ends it. */
export function hush(): () => void {
  holds++;
  silence();
  setButtons(false);
  let isOver = false;
  return () => {
    if (isOver) return;
    isOver = true;
    holds--;
    goOn();
  };
}

/** For a recording or a video in a page, whatever shows it. It also pauses when it is taken off the page. */
export function watchSounds() {
  document.addEventListener('play', ({ target }) => {
    const over = hush();
    for (const type of ['pause', 'error']) target!.addEventListener(type, over, { once: true });
  }, true);
}

/** The buttons of a lock screen and a headset, for the music or for what else plays. The web view of the Android app has none of this. */
function setButtons(forMusic: boolean) {
  if (!navigator.mediaSession) return;
  navigator.mediaSession.metadata = forMusic ? new MediaMetadata({ title }) : null;
  for (const [button, act] of [['play', play], ['pause', pause], ['nexttrack', next]] as const) {
    navigator.mediaSession.setActionHandler(button, forMusic ? act : null);
  }
}
