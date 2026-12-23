import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { VoiceSettings } from '@swanflowy/core';
import { HttpError } from './http.ts';

/** What OpenAI accepts, and more than an hour and a half of speech. */
export const MAX_AUDIO = 25 * 1024 * 1024;
const OPENAI = 'https://api.openai.com/v1';
const MODEL = 'gpt-transcribe';

/** The provider goes by the name of the file. */
const ENDINGS: Record<string, string> = {
  'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/flac': 'flac',
};

interface Settings { url: string; model: string; key: string }

/**
 * Turns speech into text with OpenAI, or with any service that has the same
 * address for it, such as a Whisper server on the same NAS. The key stays on
 * the server: in a file of its own, so that it is not part of the backups.
 */
export class Voice {
  readonly #file: string;
  #settings: Settings;

  constructor(dir: string) {
    this.#file = join(dir, 'voice.json');
    this.#settings = { url: OPENAI, model: MODEL, key: '' };
    try {
      this.#settings = { ...this.#settings, ...(JSON.parse(readFileSync(this.#file, 'utf8')) as Partial<Settings>) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`Could not read ${this.#file}; set up voice notes again.`, error);
    }
  }

  /** Never includes the key. */
  get settings(): VoiceSettings {
    const { url, model, key } = this.#settings;
    return { url, model, hasKey: key !== '', ready: key !== '' || url !== OPENAI };
  }

  change(to: Record<string, unknown>) {
    const old = this.#settings;
    const url = URL.parse(String(to.url || OPENAI).trim());
    if (!url || !/^https?:$/.test(url.protocol) || url.username) throw new HttpError(400, 'The address has to start with https:// or http://');
    const next = {
      url: (url.origin + url.pathname).replace(/\/+$/, '').replace(/\/audio\/transcriptions$/, ''),
      model: String(to.model || MODEL).trim().slice(0, 200),
      key: typeof to.key === 'string' ? to.key.trim() : old.key,
    };
    // A key is only ever sent to the service it was entered for.
    if (typeof to.key !== 'string' && new URL(next.url).origin !== new URL(old.url).origin) next.key = '';
    if (!/^[\x21-\x7e]{0,1000}$/.test(next.key)) throw new HttpError(400, 'That does not look like a key');
    if (next.url === OPENAI && next.model === MODEL && !next.key) {
      rmSync(this.#file, { force: true });
    } else {
      const fresh = `${this.#file}.new`;
      rmSync(fresh, { force: true });
      writeFileSync(fresh, JSON.stringify(next), { mode: 0o600 });
      renameSync(fresh, this.#file);
    }
    this.#settings = next;
    return this.settings;
  }

  async transcribe(audio: Buffer, type: string): Promise<string> {
    const { url, model, key } = this.#settings;
    if (!this.settings.ready) throw new HttpError(409, 'Voice notes are not set up yet. Add a key in the settings.');
    const kind = type.split(';')[0]!.trim().toLowerCase();
    if (!ENDINGS[kind]) throw new HttpError(415, 'This is not a recording');
    if (!audio.length) throw new HttpError(400, 'The recording is empty');
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(audio)], { type: kind }), `note.${ENDINGS[kind]}`);
    form.set('model', model);
    form.set('response_format', 'json');
    const host = new URL(url).host;
    let response: Response;
    let body: string;
    try {
      response = await fetch(`${url}/audio/transcriptions`, {
        method: 'POST', body: form, headers: key ? { authorization: `Bearer ${key}` } : {}, redirect: 'error', signal: AbortSignal.timeout(180_000),
      });
      body = await response.text();
    } catch (error) {
      console.error(`Transcribing with ${host} failed:`, error);
      throw new HttpError(424, `The server can’t reach ${host}`);
    }
    type Answer = { text?: unknown; error?: { message?: unknown; code?: unknown } | string } | null;
    let answer = null as Answer;
    try {
      answer = JSON.parse(body) as Answer;
    } catch { /* handled below */ }
    if (response.ok && typeof answer?.text === 'string') return answer.text.trim();

    const problem = typeof answer?.error === 'object' ? answer.error : null;
    console.error(`Transcribing with ${host} failed: ${response.status} ${body.slice(0, 500)}`);
    if (response.status === 401) throw new HttpError(424, `${host} does not accept the key`);
    if (problem?.code === 'insufficient_quota') throw new HttpError(424, `The account at ${host} has no credit left`);
    if (response.status === 429) throw new HttpError(424, `${host} is getting too many requests. Try again in a minute.`);
    const reason = typeof problem?.message === 'string' ? `: ${problem.message.slice(0, 200)}` : response.ok ? ' without a text' : ` with error ${response.status}`;
    throw new HttpError(424, `${host} answered${reason}`);
  }
}
