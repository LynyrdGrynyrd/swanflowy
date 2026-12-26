import { join } from 'node:path';
import { isDay, isObject, type FoundDocument, type PaperlessSettings } from '@swanflowy/core';
import { HttpError } from './http.ts';
import { isService, keepSecret, readAddress, readKey, readSecret } from './secrets.ts';
import { bodyOf, onOneLine, open } from './webpage.ts';

const PATIENCE = 20_000;
/** An answer has the numbers of all that was found, but the rest of only a few. */
const MOST = 2 * 1024 * 1024;
/** As many as fit in the list that is shown. */
const SHOWN = 8;

interface Kept { url: string; key: string }

/**
 * Looks up documents in the owner's Paperless-ngx, so that a bullet can have a link to one. They stay there, and nothing is
 * kept of what was found. The token is in a file of its own, so that it is not part of the backups. Agents have no way to
 * this.
 */
export class Paperless {
  readonly #file: string;
  #kept: Kept | null;

  constructor(dir: string) {
    this.#file = join(dir, 'paperless.json');
    this.#kept = readSecret<Kept>(this.#file, 'set up Paperless again', (it) => isService(it) && !!it.url);
  }

  /** Never includes the token. */
  get settings(): PaperlessSettings {
    const { url = '', key = '' } = this.#kept ?? {};
    return { url, hasKey: key !== '' };
  }

  /** Another address or token, which is only kept when it works; nothing any more with null. */
  async change(to: unknown): Promise<void> {
    if (to === null) return this.#keep(null);
    const { url: typed, key: given } = isObject(to) ? to : {};
    const at = readAddress(typed);
    // It may be copied from one of its pages.
    const url = (at.origin + at.pathname).replace(/\/(dashboard|documents|view|settings|accounts|api)(\/.*)?$/i, '').replace(/\/+$/, '');
    const kept = { url, key: readKey(given, at, this.#kept) };
    await ask(kept, { page_size: '1', fields: 'id' });
    this.#keep(kept);
  }

  #keep(to: Kept | null): void {
    keepSecret(this.#file, to);
    this.#kept = to;
  }

  async find(words: string): Promise<FoundDocument[]> {
    const kept = this.#kept;
    if (!kept) throw new HttpError(409, 'Paperless is not set up yet. Add it in the settings.');
    const query = words.trim();
    if (!query) return [];
    // There is a newer "text" that finds parts of words too, but a version that does not know it answers with everything.
    const found = await ask(kept, { query, page_size: String(SHOWN), fields: 'id,title,created' });
    // What it says is not ours: the number becomes part of an address, and the title part of a text.
    return found.filter(isObject).filter(({ id }) => Number.isSafeInteger(id) && (id as number) > 0).slice(0, SHOWN).map(({ id, title, created }) => {
      const name = onOneLine(typeof title === 'string' ? title : '');
      const day = typeof created === 'string' ? created.slice(0, 10) : '';
      return { title: name.length > 200 ? `${name.slice(0, 199).trimEnd()}…` : name || 'Untitled', created: isDay(day) ? day : '', url: `${kept.url}/documents/${id as number}` };
    });
  }
}

/** The documents in its answer. What it says went wrong is not passed on: it could have anything in it. */
async function ask({ url, key }: Kept, what: Record<string, string>): Promise<unknown[]> {
  const { host } = new URL(url);
  const wrong = (why: string) => new HttpError(424, why);
  const notUnderstood = `${host} answers, but not like Paperless`;
  const headers = { Accept: 'application/json', ...(key ? { Authorization: `Token ${key}` } : {}) };
  const { response } = await open(`${url}/api/documents/?${new URLSearchParams(what)}`, { headers, signal: AbortSignal.timeout(PATIENCE), chosen: true, follow: false }).catch(() => {
    throw wrong(`The server can’t reach ${host}`);
  });
  const { statusCode: status = 0 } = response;
  if (status !== 200) {
    response.destroy();
    if (status >= 300 && status < 400) throw wrong(`${host} sends on to another address. Enter that one`);
    if (status === 400 && what.query) throw wrong('Paperless does not understand that search. Try it with words only');
    if (status === 401) throw wrong(key ? `${host} does not accept the token` : `${host} asks for a token`);
    if (status === 403) throw wrong(`${host} does not let this token see documents`);
    throw wrong(status === 404 ? notUnderstood : `${host} answered with error ${status}`);
  }
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for await (const part of bodyOf(response)) {
      parts.push(part);
      if ((size += part.length) > MOST) break;
    }
  } catch {
    throw wrong(`The answer from ${host} broke off`);
  }
  response.destroy();
  try {
    const { results } = JSON.parse(Buffer.concat(parts).toString()) as { results: unknown };
    if (Array.isArray(results)) return results;
  } catch { /* neither is this */ }
  throw wrong(notUnderstood);
}
