import { join } from 'node:path';
import { isAddress, isDay, isObject, LOOK_UPS, type FoundThing, type LookUpId, type LookUpSettings } from '@swanflowy/core';
import { HttpError } from './http.ts';
import { isService, keepSecret, readAddress, readKey, readSecret } from './secrets.ts';
import { askService, homeOf } from './service.ts';
import { onOneLine } from './webpage.ts';

/** As many as fit in the list that is shown. */
const SHOWN = 8;

interface Kept { url: string; key: string }
type Thing = Record<string, unknown>;

interface App {
  /** What it calls its key, and how that is sent. */
  key: 'key' | 'token';
  scheme: 'Bearer' | 'Token';
  /** What is in it. */
  things: string;
  /** Its pages, for an address that was copied from one. */
  pages: RegExp;
  /**
   * Asks for what has these words, or for anything when there are none. Returns the list in its answer, and how to read a
   * thing in that: `at` is its page there, or another address, and false when it has none.
   */
  find: (ask: (path: string, query?: Record<string, string>) => Promise<Thing>, words: string, most: string)
    => Promise<[list: unknown, read: (it: Thing) => { title: unknown; created?: unknown; at: string | false }]>;
}

/** What an app says is not ours, and this becomes part of an address. */
const isName = (it: unknown): it is string => typeof it === 'string' && /^[\w-]+$/.test(it);

const APPS: Record<LookUpId, App> = {
  paperless: {
    key: 'token', scheme: 'Token', things: 'documents', pages: /\/(dashboard|documents|view|settings|accounts|api)(\/.*)?$/i,
    find: async (ask, query, page_size) => {
      // There is a newer "text" that finds parts of words too, but a version that does not know it answers with everything.
      const { results } = await ask('/api/documents/', { ...(query && { query }), page_size, fields: 'id,title,created' });
      return [results, ({ id, title, created }) => ({ title, created, at: Number.isSafeInteger(id) && (id as number) > 0 && `/documents/${id as number}` })];
    },
  },
  mealie: {
    key: 'token', scheme: 'Bearer', things: 'recipes', pages: /\/(g|r|recipe|login|user|household|group|shopping-lists|admin|api)(\/.*)?$/i,
    find: async (ask, search, perPage) => {
      // The page of a recipe is below the group. There is a shorter address, but not for who has to sign in first.
      const [{ groupSlug }, { items }] = await Promise.all([ask('/api/users/self'), ask('/api/recipes', { search, perPage })]);
      return [isName(groupSlug) && items, ({ name, slug }) => ({ title: name, at: isName(slug) && `/g/${groupSlug as string}/r/${slug}` })];
    },
  },
  homebox: {
    key: 'key', scheme: 'Bearer', things: 'things', pages: /\/(home|items?|locations?|tags?|search|templates?|maintenance|profile|collection|api)(\/.*)?$/i,
    find: async (ask, q, pageSize) => {
      const { items } = await ask('/api/v1/entities', { q, pageSize });
      return [items, ({ id, name }) => ({ title: name, at: isName(id) && `/item/${id}` })];
    },
  },
  linkding: {
    key: 'token', scheme: 'Token', things: 'bookmarks', pages: /\/(bookmarks|bundles|tags|settings|login|admin|api)(\/.*)?$/i,
    find: async (ask, q, limit) => {
      const { results } = await ask('/api/bookmarks/', { q, limit });
      return [results, ({ url, title, website_title }) => {
        const at = typeof url === 'string' && isAddress(url) && new URL(url).href;
        // An older one has what the page calls itself apart.
        return { title: title || website_title || (at && at.replace(/^https?:\/\/(www\.)?|\/$/g, '')), at };
      }];
    },
  },
};

/**
 * Looks things up in an app of the owner, so that a bullet can have a link to one. They stay there, and nothing is kept of
 * what was found. The key is in a file of its own, so that it is not part of the backups. Agents have no way to this.
 */
export class LookUp {
  readonly #name: string;
  readonly #app: App;
  readonly #file: string;
  #kept: Kept | null;
  #changes = 0;

  constructor(dir: string, id: LookUpId) {
    this.#name = LOOK_UPS[id];
    this.#app = APPS[id];
    this.#file = join(dir, `${id}.json`);
    this.#kept = readSecret<Kept>(this.#file, `set up ${this.#name} again`, (it) => isService(it) && !!it.url);
  }

  /** Never includes the key. */
  get settings(): LookUpSettings {
    const { url = '', key = '' } = this.#kept ?? {};
    return { url, hasKey: key !== '' };
  }

  /** Another address or key, which is only kept when it works; nothing any more with null. */
  async change(to: unknown): Promise<void> {
    if (to === null) return this.#keep(null);
    const { url: typed, key: given } = isObject(to) ? to : {};
    const at = readAddress(typed);
    const before = this.#changes;
    const kept = { url: homeOf(at, this.#app.pages), key: readKey(given, at, this.#kept) };
    await this.#look(kept, '', 1);
    // What was turned off meanwhile stays off.
    if (this.#changes !== before) throw new HttpError(409, `${this.#name} was changed somewhere else meanwhile. Try again`);
    this.#keep(kept);
  }

  #keep(to: Kept | null): void {
    keepSecret(this.#file, to);
    this.#kept = to;
    this.#changes++;
  }

  async find(typed: string): Promise<FoundThing[]> {
    if (!this.#kept) throw new HttpError(409, `${this.#name} is not set up yet. Add it in the settings.`);
    // For Paperless, a * is the rest of a word. The others don’t know it, and would look for the * itself.
    const words = (this.#app === APPS.paperless ? typed : typed.replaceAll('*', ' ')).trim();
    return words ? this.#look(this.#kept, words, SHOWN) : [];
  }

  async #look(kept: Kept, words: string, most: number): Promise<FoundThing[]> {
    const [list, read] = await this.#app.find((path, query) => this.#ask(kept, words, path, query), words, String(most));
    if (!Array.isArray(list)) throw this.#isOther(kept);
    return list.filter(isObject).flatMap((it) => {
      const { title, created, at } = read(it);
      if (!at) return [];
      const name = onOneLine(typeof title === 'string' ? title : '');
      const day = typeof created === 'string' ? created.slice(0, 10) : '';
      return { title: name.length > 200 ? `${name.slice(0, 199).trimEnd()}…` : name || 'Untitled', created: isDay(day) ? day : '', url: at.startsWith('/') ? kept.url + at : at };
    }).slice(0, most);
  }

  /** What it says went wrong is not passed on: it could have anything in it. */
  async #ask(kept: Kept, words: string, path: string, query?: Record<string, string>): Promise<Thing> {
    const { key: word, scheme, things } = this.#app;
    const { status, answer } = await askService(`${kept.url}${path}${query ? `?${new URLSearchParams(query)}` : ''}`, kept.key ? { Authorization: `${scheme} ${kept.key}` } : {});
    if (status === 200 && isObject(answer)) return answer;
    const { host } = new URL(kept.url);
    if (status === 200 || status === 404) throw this.#isOther(kept);
    throw new HttpError(424, status === 400 && words ? `${host} does not understand that search. Try it with words only`
      : status === 401 ? `${host} ${kept.key ? `does not accept the ${word}` : `asks for a ${word}`}`
      : status === 403 ? `${host} does not let this ${word} see ${things}`
      : `${host} answered with error ${status}`);
  }

  #isOther({ url }: Kept): HttpError {
    return new HttpError(424, `${new URL(url).host} answers, but not like ${this.#name}`);
  }
}
