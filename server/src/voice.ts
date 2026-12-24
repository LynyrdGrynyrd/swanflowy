import { HttpError } from './http.ts';
import { ask, tryEach, type Keys } from './keys.ts';

/** What OpenAI accepts, and more than an hour and a half of speech. */
export const MAX_AUDIO = 25 * 1024 * 1024;
/** All answers have to come before the app stops waiting. */
const PATIENCE = 180_000;

/** The service goes by the name of the file. */
const ENDINGS: Record<string, string> = {
  'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/flac': 'flac',
};

/** Turns speech into text. */
export async function transcribe(keys: Keys, audio: Buffer, type: string): Promise<string> {
  const services = keys.forSpeech;
  if (!services.length) throw new HttpError(409, 'Voice notes are not set up yet. Add a key in the settings.');
  const kind = type.split(';')[0]!.trim().toLowerCase();
  if (!ENDINGS[kind]) throw new HttpError(415, 'This is not a recording');
  if (!audio.length) throw new HttpError(400, 'The recording is empty');
  const until = AbortSignal.timeout(PATIENCE);
  const text = await tryEach(services, (service) => {
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(audio)], { type: kind }), `note.${ENDINGS[kind]}`);
    form.set('model', service.model);
    form.set('response_format', 'json');
    return ask(service, '/audio/transcriptions', form, (answer) => (answer as { text?: unknown }).text, until);
  }, keys.problems);
  return text.trim();
}
