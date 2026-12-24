import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newId, type VoiceSettings } from '@swanflowy/core';
import { HttpError } from './http.ts';

/** What OpenAI accepts, and more than an hour and a half of speech. */
export const MAX_AUDIO = 25 * 1024 * 1024;
const OPENAI = 'https://api.openai.com/v1';
const MODEL = 'gpt-transcribe';
/** The smallest one there is: a page costs a fortieth of a cent. */
const WRITER = 'gpt-6-luna';

/** The provider goes by the name of the file. */
const ENDINGS: Record<string, string> = {
  'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/flac': 'flac',
};

interface Service { id: string; name: string; url: string; model: string; key: string }

const works = ({ url, key }: Service) => key !== '' || url !== OPENAI;
/** All answers have to come before the app stops waiting. */
const PATIENCE = 180_000;

/**
 * Turns speech into text with OpenAI, or with any service that has the same
 * address for it, such as a Whisper server on the same NAS. There can be several,
 * or several keys for one: when the first does not work, the next is tried. The keys
 * stay on the server: in a file of their own, so that they are not part of the backups.
 * One from OpenAI can also have a text written.
 */
export class Voice {
  readonly #file: string;
  /** In the order in which they are tried. */
  #services: Service[] = [];
  /** What went wrong the last time, by the id of the service. */
  readonly #problems = new Map<string, string>();

  constructor(dir: string) {
    this.#file = join(dir, 'voice.json');
    try {
      const { more = [], ...first } = JSON.parse(readFileSync(this.#file, 'utf8')) as Partial<Service> & { more?: Partial<Service>[] };
      this.#services = [first, ...more].map((s) => ({ id: 'first', name: '', url: OPENAI, model: MODEL, key: '', ...s }));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`Could not read ${this.#file}; set up voice notes again.`, error);
    }
  }

  /** Never includes the keys. */
  get settings(): VoiceSettings {
    const services = this.#services.map(({ id, name, url, model, key }) => ({ id, name, url, model, hasKey: key !== '', problem: this.#problems.get(id) }));
    const { url, model, hasKey } = services[0] ?? { url: OPENAI, model: MODEL, hasKey: false };
    return { url, model, hasKey, ready: this.#services.some(works), services };
  }

  /** Adds a service with the id "new", changes the one with that id, or the first one, which is all that older apps know of. */
  change(to: Record<string, unknown>) {
    const all = this.#services;
    if (to.remove !== undefined || to.first !== undefined) {
      const it = all.find((s) => s.id === (to.remove ?? to.first));
      if (!it) throw new HttpError(404, 'That one is not there any more');
      return this.#keep([...(to.remove === undefined ? [it] : []), ...all.filter((s) => s !== it)]);
    }
    const old = to.id === undefined ? all[0] : all.find((s) => s.id === to.id);
    if (!old && to.id !== undefined && to.id !== 'new') throw new HttpError(404, 'That one is not there any more');
    const url = URL.parse(String(to.url || OPENAI).trim());
    if (!url || !/^https?:$/.test(url.protocol) || url.username) throw new HttpError(400, 'The address has to start with https:// or http://');
    const next = {
      id: old?.id ?? newId(6),
      name: String(to.name ?? old?.name ?? '').trim().slice(0, 60),
      url: (url.origin + url.pathname).replace(/\/+$/, '').replace(/\/audio\/transcriptions$/, ''),
      model: String(to.model || MODEL).trim().slice(0, 200),
      key: typeof to.key === 'string' ? to.key.trim() : (old?.key ?? ''),
    };
    // A key is only ever sent to the service it was entered for.
    if (old && typeof to.key !== 'string' && new URL(next.url).origin !== new URL(old.url).origin) next.key = '';
    if (!/^[\x21-\x7e]{0,1000}$/.test(next.key)) throw new HttpError(400, 'That does not look like a key');
    // Without a key, and with nothing that says otherwise, it is as if it was never set up.
    const kept = works(next) || next.model !== MODEL ? [next] : [];
    this.#problems.delete(next.id);
    return this.#keep(old ? all.flatMap((s) => (s === old ? kept : [s])) : [...all, ...kept]);
  }

  /** The first one is where an older version of the server looks for it. */
  #keep(services: Service[]) {
    if (!services.length) {
      rmSync(this.#file, { force: true });
    } else {
      const fresh = `${this.#file}.new`;
      rmSync(fresh, { force: true });
      const [first, ...more] = services;
      writeFileSync(fresh, JSON.stringify({ ...first, ...(more.length ? { more } : {}) }), { mode: 0o600 });
      renameSync(fresh, this.#file);
    }
    this.#services = services;
    return this.settings;
  }

  async transcribe(audio: Buffer, type: string): Promise<string> {
    const services = this.#services.filter(works);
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
    }, this.#problems);
    return text.trim();
  }

  /** The keys from OpenAI do more than speech. */
  get #writers(): Service[] {
    return this.#services.filter(({ url, key }) => key !== '' && url === OPENAI);
  }

  get canWrite(): boolean {
    return this.#writers.length > 0;
  }

  /** Has a language model at OpenAI answer in JSON of this shape; empty when it would rather not. */
  async write(instructions: string, input: string, schema: Record<string, unknown>, signal: AbortSignal): Promise<string> {
    const request = JSON.stringify({
      model: WRITER, reasoning_effort: 'none', store: false, max_completion_tokens: 500,
      messages: [{ role: 'developer', content: instructions }, { role: 'user', content: input }],
      response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema } },
    });
    type Answer = { choices?: { message?: { content?: string | null } }[] };
    return tryEach(this.#writers, (service) => ask(service, '/chat/completions', request, (answer) => {
      const message = (answer as Answer).choices?.[0]?.message;
      return message && (message.content ?? '');
    }, signal));
  }
}

/** The answer of the first service that works. When none does, the last reason is the cause. */
async function tryEach(services: Service[], use: (service: Service) => Promise<string>, problems = new Map<string, string>()): Promise<string> {
  const all: string[] = [];
  let last: unknown;
  for (const service of services) {
    try {
      const text = await use(service);
      problems.delete(service.id);
      return text;
    } catch (error) {
      last = error;
      const problem = (error as Error).message;
      problems.set(service.id, problem);
      all.push(service.name ? `${service.name}: ${problem}` : problem);
    }
  }
  throw Object.assign(new HttpError(424, all.join(' · ')), { cause: last });
}

/** Why a service gave no answer that can be used, in words for the owner. */
class Refused extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
/** Whether the service works, and only could not do anything with what it was given. */
export const isAboutInput = (error: unknown) => (error as Error).cause instanceof Refused && ((error as Error).cause as Refused).status === 400;

async function ask({ url, key }: Service, path: string, body: FormData | string, read: (answer: unknown) => unknown, signal: AbortSignal): Promise<string> {
  const { host } = new URL(url);
  let response: Response;
  let written: string;
  try {
    const headers = { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}) };
    response = await fetch(url + path, { method: 'POST', body, headers, redirect: 'error', signal });
    written = await response.text();
  } catch (error) {
    console.error(`Asking ${host}${path} failed:`, error);
    throw new Refused(0, `The server can’t reach ${host}`);
  }
  let answer = null as { error?: { message?: unknown; code?: unknown } | string } | null;
  try {
    answer = JSON.parse(written) as typeof answer;
  } catch { /* handled below */ }
  const text = response.ok && answer ? read(answer) : undefined;
  if (typeof text === 'string') return text;

  const problem = typeof answer?.error === 'object' ? answer.error : null;
  console.error(`Asking ${host}${path} failed: ${response.status} ${written.slice(0, 500)}`);
  const { status } = response;
  if (status === 401) throw new Refused(status, `${host} does not accept the key`);
  if (problem?.code === 'insufficient_quota') throw new Refused(status, `The account at ${host} has no credit left`);
  if (status === 429) throw new Refused(status, `${host} is getting too many requests. Try again in a minute.`);
  const reason = typeof problem?.message === 'string' ? `: ${problem.message.slice(0, 200)}` : response.ok ? ' without a text' : ` with error ${status}`;
  throw new Refused(status, `${host} answered${reason}`);
}
