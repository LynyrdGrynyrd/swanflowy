import { formatDate, VOICE_NOTE, type VoiceSettings } from '@swanflowy/core';
import { ApiError, isNative, messageOf } from './data/api.ts';
import { api } from './data/engine.ts';
import { hush } from './music.ts';
import { phone } from './phone.ts';
import { save, saved } from './ui.ts';

/** Speech that is being turned into text. */
export interface Listening {
  /** Finish: the text follows. */
  stop(): void;
  cancel(): void;
  /** Speaking is over, but the text may take a moment. */
  recorded: Promise<void>;
  text: Promise<string>;
}

export class VoiceError extends Error {
  /** What was said, when it could not be written down. It must not get lost. */
  readonly recording: File | null;
  readonly setUp: boolean;
  constructor(message: string, recording: File | null = null, setUp = false) {
    super(message);
    this.recording = recording;
    this.setUp = setUp;
  }
}

const canPhone = isNative ? phone.speech().then((s) => s.available, () => false) : Promise.resolve(false);
export const phoneCanListen = () => canPhone;

/** Which of the two this device uses. The phone needs no connection and sends nothing anywhere. */
export const usesPhone = async () => (await canPhone) && saved('voice') !== 'server';
export const usePhone = (on: boolean) => save('voice', on ? 'phone' : 'server');

/** Whether there is something that turns speech into text. What was found last is remembered: speaking works without a connection too. */
export async function canListen(): Promise<boolean> {
  if (await usesPhone()) return true;
  await api.json<VoiceSettings>('/api/voice', { timeout: 5000 }).then(({ ready }) => save('speech', ready ? 'yes' : 'no'), () => {});
  return saved('speech') === 'yes';
}

/** Whether what is said can be kept as a sound. Unlike turning it into text, that takes nothing but a microphone. */
export const canRecord = () => !!navigator.mediaDevices && typeof MediaRecorder !== 'undefined';

/**
 * `heard` gets the text so far while someone speaks, where that is possible. With `keep` the recording is wanted too, so
 * it is made here, where Android itself would only give the text; without a service there is just the recording. The
 * music waits until speaking is over: the microphone would hear it too.
 */
export async function listen(heard: (text: string) => void, keep?: (recording: File) => void): Promise<Listening> {
  const over = hush();
  try {
    const listening = !keep && (await usesPhone()) ? await listenOnPhone(heard) : await record(keep);
    void listening.recorded.then(over);
    return { ...listening, cancel: () => { listening.cancel(); over(); } };
  } catch (error) {
    over();
    throw error;
  }
}

async function listenOnPhone(heard: (text: string) => void): Promise<Listening> {
  let end: (result: { text: string; problem?: string }) => void;
  const ended = new Promise<{ text: string; problem?: string }>((resolve) => { end = resolve; });
  const handles = await Promise.all([phone.addListener('words', ({ text }) => heard(text)), phone.addListener('ended', (r) => end(r))]);
  const clear = () => { for (const h of handles) void h.remove(); };
  try {
    await phone.listen({ language: navigator.language });
  } catch (error) {
    clear();
    throw new VoiceError(messageOf(error, 'The microphone is not available'));
  }
  const text = ended.then(({ text, problem }) => {
    clear();
    if (text || !problem) return text;
    throw new VoiceError(problem === 'language'
      ? 'Android is getting your language ready for speech. Try again in a minute, or choose the service in the settings.' : problem, null, problem === 'language');
  });
  return { stop: () => void phone.stop(), cancel: () => { clear(); void phone.cancel(); }, recorded: ended.then(() => {}, () => {}), text };
}

const TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];

async function record(keep?: (recording: File) => void): Promise<Listening> {
  const settings = await api.json<VoiceSettings>('/api/voice', { timeout: 5000 }).catch((error: unknown) => {
    // Without a connection the recording can still be made; it is attached, or written down later.
    if (keep || (error instanceof ApiError && error.status === 0)) return null;
    throw error;
  });
  if (!keep && settings && !settings.ready) throw new VoiceError('To turn speech into text, Swanflowy needs a service that does it.', null, true);
  if (!canRecord()) {
    throw new VoiceError('Browsers only allow the microphone on https addresses. The Android app can always use it.');
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, noiseSuppression: true, autoGainControl: true } }).catch((error: DOMException) => {
    throw new VoiceError(error.name === 'NotFoundError' ? 'There is no microphone' : 'Swanflowy is not allowed to use the microphone');
  });
  const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  // Speech needs no more than this, and an hour stays well below what services accept. A voice to keep may sound better.
  const recorder = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: keep ? 64_000 : 32_000 });
  const parts: Blob[] = [];
  const recorded = new Promise<void>((resolve) => {
    recorder.ondataavailable = (e) => e.data.size && parts.push(e.data);
    recorder.onstop = () => {
      for (const track of stream.getTracks()) track.stop();
      resolve();
    };
  });
  let cancelled = false;
  recorder.start(1000);
  const stop = () => { if (recorder.state !== 'inactive') recorder.stop(); };
  const text = recorded.then(async () => {
    if (cancelled || !parts.length) return '';
    const kind = (recorder.mimeType || 'audio/webm').split(';')[0]!;
    const time = formatDate(new Date(), true).replace(':', '.');
    const recording = new File(parts, `${VOICE_NOTE} ${time}.${kind === 'audio/mp4' ? 'm4a' : kind.slice(6)}`, { type: kind });
    const said = keep && !settings?.ready ? '' : await transcribe(recording);
    keep?.(recording);
    return said;
  });
  return { stop, cancel: () => { cancelled = true; stop(); }, recorded, text };
}

export async function transcribe(recording: File): Promise<string> {
  try {
    const { text } = await api.json<{ text: string }>('/api/transcribe', { method: 'POST', body: recording, timeout: 200_000 });
    if (text) return text;
  } catch (error) {
    throw new VoiceError(messageOf(error), recording);
  }
  throw new VoiceError('No words were understood', recording);
}
