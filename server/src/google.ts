import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { join } from 'node:path';
import { BIRTHDAYS, birthdaysIn, isDay, isObject, type Appointments, type Contact, type Contacts, type GoogleSettings, type Reach } from '@swanflowy/core';
import { HttpError, textOf } from './http.ts';
import { challengeOf, esc, page } from './oauth.ts';
import { Once } from './once.ts';
import { keepSecret, readSecret } from './secrets.ts';
import { askService } from './service.ts';
import { onOneLine } from './webpage.ts';

const GOOGLE = { accounts: 'https://accounts.google.com/o/oauth2/v2/auth', keys: 'https://oauth2.googleapis.com', people: 'https://people.googleapis.com' };
export type GoogleOptions = typeof GOOGLE;
/** All that it asks for: to look at the contacts. */
const SCOPE = 'https://www.googleapis.com/auth/contacts.readonly';
/** For how long the owner can take at Google. */
const TIME = 10 * 60_000;
/** After this long the contacts are read again, once somebody asks; and after a problem. */
const OLD = 60 * 60_000;
const SOON = 5 * 60_000;
/** For all pages of them together. */
const PATIENCE = 20_000;
/** What to do when a key is worth nothing any more; and in the log when it can't be read. */
const AGAIN = 'Google does not accept the key any more. Sign in again';
const START_OVER = 'sign in with Google again';

interface Client { id: string; secret: string }
/** With the key once the owner has signed in, and the address that Google sent them back to. */
interface Kept extends Client { key?: string; back?: string }

/** A sign-in that is under way. */
interface Begun extends Client { back: string; verifier: string; session: string; turn: number }

/** What is known of the contacts since the server started. */
interface Known { contacts: Contact[]; read: number | null; tried: number; problem?: string; reading?: Promise<void> }
const nothing = (): Known => ({ contacts: [], read: null, tried: 0 });

/**
 * The owner's contacts at Google, only to look at. The owner makes a client of their own there and signs in with it (OAuth 2.0
 * with PKCE, https://developers.google.com/identity/protocols/oauth2/web-server). What Google gave for that is encrypted in
 * google.json, as Google asks for, with the key in google.key. Neither is part of the backups; the contacts are only in
 * memory. Agents get to know nothing of this.
 */
export class Google {
  readonly #file: string;
  readonly #keyFile: string;
  readonly #at: GoogleOptions;
  /** Opens the file. Null until there is one. */
  #key: Buffer | null = null;
  #kept: Kept | null = null;
  #known = nothing();
  /** Goes up whenever the connection changes. A sign-in that was begun before that is worth nothing. */
  #turn = 0;
  /** The sign-ins that are under way, by what Google brings back. */
  readonly #asked = new Once<Begun>(TIME);

  constructor(dir: string, at: GoogleOptions = GOOGLE) {
    this.#file = join(dir, 'google.json');
    this.#keyFile = join(dir, 'google.key');
    this.#at = at;
    const it = readSecret<{ sealed: string }>(this.#file, START_OVER, (it) => isObject(it) && typeof it.sealed === 'string');
    const key = readSecret<{ key: string }>(this.#keyFile, START_OVER, (it) => isObject(it) && Buffer.from(textOf(it.key), 'base64url').length === 32);
    this.#key = key && Buffer.from(key.key, 'base64url');
    try {
      this.#kept = it && unseal(it.sealed, this.#key ?? '');
    } catch {
      console.error(`Could not read ${this.#file}; ${START_OVER}. It is damaged, or its key in ${this.#keyFile} is.`);
    }
    if (!this.#kept && existsSync(this.#file)) this.#known.problem = 'What your server kept for Google can’t be read. Sign in again';
  }

  /** Never includes the secret or the key. `back` is where Google would send the owner who is here now. */
  settings(back: string): GoogleSettings {
    const { contacts, read, problem } = this.#known;
    return { back, connected: this.#kept?.key && this.#kept.back, hasClient: this.#kept !== null, count: contacts.length, read, problem };
  }

  /** What was known goes with it: it can be another account now. */
  #keep(kept: Kept, known = nothing()): void {
    // Made with the first sign-in, and anew when it could not be read.
    if (!this.#key) {
      const key = randomBytes(32);
      keepSecret(this.#keyFile, { key: key.toString('base64url') });
      this.#key = key;
    }
    keepSecret(this.#file, { sealed: seal(kept, this.#key) });
    [this.#kept, this.#known] = [kept, known];
    if (kept.key) this.#turn++;
  }

  /** Where the owner says yes at Google. An empty field stands for what is there already. */
  start(typed: Record<string, unknown>, back: string, session: string): { address: string } {
    const id = textOf(typed.id).trim() || (this.#kept?.id ?? '');
    const secret = textOf(typed.secret).trim() || (id === this.#kept?.id ? this.#kept.secret : '');
    if (![id, secret].every((v) => /^[\x21-\x7e]{1,500}$/.test(v))) throw new HttpError(400, 'Enter the client ID and the client secret from Google');
    // Google shows the secret only once, so it must not get lost when the first try fails. A connection that works stays until the new one does.
    if (!this.#kept?.key) this.#keep({ id, secret });
    const verifier = randomBytes(32).toString('base64url');
    const asked = {
      client_id: id, redirect_uri: back, response_type: 'code', scope: SCOPE, state: this.#asked.give({ id, secret, back, verifier, session, turn: this.#turn }),
      code_challenge: challengeOf(verifier), code_challenge_method: 'S256',
      // Only with both is there a key that lasts, also the second time.
      access_type: 'offline', prompt: 'consent',
    };
    return { address: `${this.#at.accounts}?${new URLSearchParams(asked)}` };
  }

  /**
   * The owner comes back from Google. The browser does not say who that is, because it brings no cookie along from another
   * website. What counts is the state: only somebody who is signed in gets one, for one try, and it has to be the one of a
   * device that still is. This answers with a page, and nothing on it comes from the address.
   */
  async back(res: ServerResponse, given: URLSearchParams, isSignedIn: (session: string) => boolean): Promise<void> {
    // Only somebody who was asked gets to know more.
    let title = 'That did not work';
    let text: string;
    let status = 400;
    try {
      const asked = this.#asked.take(given.get('state') ?? '');
      if (!asked || !isSignedIn(asked.session)) throw new HttpError(400, 'This took too long, or it was done already. Start again in the settings.');
      const { problem, contacts } = await this.#finish(asked, given.get('code')).catch((error) => {
        title = this.#kept?.key ? 'Google is connected as before' : 'Google is not connected';
        throw error;
      });
      title = 'Google is connected';
      text = problem ? `But the contacts can’t be read yet. ${problem}` : `It has ${contacts.length} ${contacts.length === 1 ? 'contact' : 'contacts'}`;
      status = 200;
    } catch (error) {
      text = error instanceof HttpError ? error.message : 'Something went wrong on the server. Its log has the details.';
      if (!(error instanceof HttpError)) console.error('Could not connect Google:', error);
    }
    page(res, status, `<h1>${title}</h1><p>${esc(text.replace(/\.?$/, '.'))}</p><a class="button" href="/#/settings">Back to Swanflowy</a>`);
  }

  async #finish({ id, secret, back, verifier, turn }: Begun, code: string | null): Promise<Known> {
    const check = () => { if (this.#turn !== turn) throw new HttpError(409, 'The connection was changed meanwhile. Start again in the settings.'); };
    check();
    if (!code) throw new HttpError(400, 'Google was not allowed to share anything, so nothing has changed.');
    const { refresh_token: key, scope } = await this.#askForKey({ id, secret }, { grant_type: 'authorization_code', code, redirect_uri: back, code_verifier: verifier }, 'That took too long. Start again in the settings');
    // What is asked for can be unticked there.
    if (!textOf(scope).split(' ').includes(SCOPE)) throw new HttpError(400, 'The contacts were not ticked at Google, so nothing has changed. Start again in the settings, and tick them.');
    if (!textOf(key)) throw new HttpError(424, 'Google gave no key that lasts. Start again in the settings.');
    const kept = { id, secret, back, key: textOf(key) };
    const known = nothing();
    await this.#read(kept, known);
    check();
    // What there was stays until this one works. The new key is not taken back at Google: that would take the old one along.
    if (this.#kept?.key && known.problem) throw new HttpError(424, known.problem);
    this.#keep(kept, known);
    return known;
  }

  /** Forgets everything here, and has Google forget the key. */
  async disconnect(): Promise<void> {
    const key = this.#kept?.key;
    [this.#key, this.#kept, this.#known] = [null, null, nothing()];
    this.#turn++;
    // Google is told also when the files can't be removed.
    const told = key && askService(`${this.#at.keys}/revoke`, {}, { body: new URLSearchParams({ token: key }) }).catch(() => ({ status: 0, answer: null }));
    // One alone is worth nothing, so the second goes also when the first can't.
    try {
      keepSecret(this.#file, null);
    } finally {
      keepSecret(this.#keyFile, null);
    }
    if (!told) return;
    const { status, answer } = await told;
    // It may have been taken back there before.
    if (status !== 200 && !(isObject(answer) && answer.error === 'invalid_token')) throw new HttpError(424, 'It is off here, but Google could not be told. Take the access away at myaccount.google.com/connections too.');
  }

  async contacts(): Promise<Contacts> {
    await this.#look();
    return this.#kept?.key ? { read: this.#known.read, contacts: this.#known.contacts } : null;
  }

  /** Adds the birthdays to what is in the calendars, as one more of them. */
  async withBirthdays(all: Appointments, from: string, to: string): Promise<Appointments> {
    await this.#look();
    if (!this.#kept?.key) return all;
    const { contacts, read, problem } = this.#known;
    return { calendars: [...all.calendars, { id: BIRTHDAYS, name: 'Birthdays', host: 'google.com', read, problem }], appointments: [...all.appointments, ...birthdaysIn(contacts, from, to)] };
  }

  /** Reads the contacts when they are old. */
  async #look(): Promise<void> {
    const [kept, known] = [this.#kept, this.#known];
    if (!kept?.key) return;
    if (Date.now() - known.tried > (known.problem ? SOON : OLD)) known.reading = this.#read(kept, known).finally(() => delete known.reading);
    await known.reading;
  }

  /** When that does not work, what was known still counts. */
  async #read(kept: Kept, known: Known): Promise<void> {
    known.tried = Date.now();
    try {
      const signal = AbortSignal.timeout(PATIENCE);
      const { access_token: key } = await this.#askForKey(kept, { grant_type: 'refresh_token', refresh_token: kept.key! }, AGAIN, signal);
      const contacts: Contact[] = [];
      let next = '';
      do {
        const what = new URLSearchParams({ personFields: 'names,phoneNumbers,emailAddresses,birthdays', pageSize: '1000', ...(next && { pageToken: next }) });
        const { status, answer } = await askService(`${this.#at.people}/v1/people/me/connections?${what}`, { Authorization: `Bearer ${textOf(key)}` }, { signal });
        if (status !== 200 || !isObject(answer)) throw new HttpError(424, whyNot(status, answer));
        // Without contacts, there is no list either.
        if (Array.isArray(answer.connections)) contacts.push(...answer.connections.flatMap((it) => contactIn(it) ?? []));
        next = textOf(answer.nextPageToken);
      } while (next);
      Object.assign(known, { contacts, read: Date.now(), problem: undefined });
    } catch (error) {
      known.problem = error instanceof HttpError ? error.message : failed(200);
      console.error(`Could not read the contacts: ${known.problem}`);
    }
  }

  /** Asks for a key with a code, or with the key that lasts. `refused` says what to do when that one is worth nothing. */
  async #askForKey({ id, secret }: Client, what: Record<string, string>, refused: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const { status, answer } = await askService(`${this.#at.keys}/token`, {}, { body: new URLSearchParams({ client_id: id, client_secret: secret, ...what }), signal });
    if (status === 200 && isObject(answer)) return answer;
    const error = isObject(answer) ? answer.error : '';
    throw new HttpError(424, error === 'invalid_grant' ? refused
      : ['invalid_client', 'unauthorized_client', 'deleted_client'].includes(textOf(error)) ? 'Google does not know this client ID with this secret'
      : failed(status));
  }
}

/** Encrypted with AES-256-GCM: the nonce, which is never used twice, what it says, and the tag that shows whether it is whole. */
function seal(value: unknown, key: Buffer): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  return Buffer.concat([nonce, cipher.update(JSON.stringify(value)), cipher.final(), cipher.getAuthTag()]).toString('base64url');
}

/** Throws when it is not whole, or sealed with another key. */
function unseal(sealed: string, key: Buffer | string) {
  const all = Buffer.from(sealed, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, all.subarray(0, 12), { authTagLength: 16 }).setAuthTag(all.subarray(-16));
  return JSON.parse(Buffer.concat([decipher.update(all.subarray(12, -16)), decipher.final()]).toString());
}

const failed = (status: number) => (status === 200 ? 'Google’s answer was not understood' : `Google answered with error ${status}`);

/** Why there are no contacts, in words for the owner. What Google says itself is not passed on. */
function whyNot(status: number, answer: unknown): string {
  if (status === 401) return AGAIN;
  const says = (what: RegExp) => status === 403 && what.test(JSON.stringify(answer));
  if (says(/SERVICE_DISABLED|accessNotConfigured/)) return 'The People API is off for your project at Google. Turn it on there, and wait a few minutes';
  // It says 403 too when it was asked too often.
  return says(/SCOPE_INSUFFICIENT|insufficientPermissions/) ? 'Google does not let this key see the contacts. Sign in again' : failed(status);
}

/** What can be used of somebody; null without a name. It is shown, and becomes part of texts and links. */
function contactIn(person: unknown): Contact | null {
  if (!isObject(person)) return null;
  // Google sends them in any order, and marks the main one.
  const isMain = ({ metadata }: Record<string, unknown>) => Number(isObject(metadata) && metadata.primary === true);
  const all = (field: string) => (Array.isArray(person[field]) ? person[field].filter(isObject) : []).sort((a, b) => isMain(b) - isMain(a));
  const text = (it: unknown) => onOneLine(textOf(it)).slice(0, 200);
  const reach = (field: string): Reach[] => {
    const found = all(field).map((it) => ({ value: text(it.value), type: text(it.formattedType) })).filter(({ value }) => value);
    return found.filter(({ value }, i) => found.findIndex((other) => other.value === value) === i).slice(0, 20);
  };
  const name = text(all('names')[0]?.displayName);
  if (!name) return null;
  const birthday = all('birthdays').map(({ date }) => date).filter(isObject).flatMap(({ year, month, day }) => {
    const [y, m, d] = [year, month, day].map(Number) as [number, number, number];
    if (!isDay(`2024-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`)) return [];
    // Some programs write 1604 when nobody told the year.
    const age = new Date().getFullYear() - y;
    return [{ ...(age >= 0 && age < 130 && { year: y }), month: m, day: d }];
  })[0];
  const first = text(all('names')[0]?.givenName);
  return { name, ...(first && { first }), phones: reach('phoneNumbers'), mails: reach('emailAddresses'), ...(birthday && { birthday }) };
}
