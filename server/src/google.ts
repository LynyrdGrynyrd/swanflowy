import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { join } from 'node:path';
import { BIRTHDAYS, birthdaysIn, DAY, isDay, isObject, JUST_ADDED, type Appointment, type Appointments, type Contact, type Contacts, type GoogleMay, type GoogleSettings, type NewEvent, type Reach } from '@swanflowy/core';
import { HttpError, textOf } from './http.ts';
import { challengeOf, esc, page } from './oauth.ts';
import { Once } from './once.ts';
import { keepSecret, readSecret } from './secrets.ts';
import { askService } from './service.ts';
import { onOneLine } from './webpage.ts';

const GOOGLE = { accounts: 'https://accounts.google.com/o/oauth2/v2/auth', keys: 'https://oauth2.googleapis.com', people: 'https://people.googleapis.com', calendar: 'https://www.googleapis.com' };
export type GoogleOptions = typeof GOOGLE;
/** All that it asks for: to look at the contacts, and to add events to the calendars that are the owner's. */
const SCOPES: Record<GoogleMay, string> = {
  contacts: 'https://www.googleapis.com/auth/contacts.readonly', events: 'https://www.googleapis.com/auth/calendar.events.owned',
};
/** For how long the owner can take at Google. */
const TIME = 10 * 60_000;
/** After this long the contacts are read again, once somebody asks; and after a problem. */
const OLD = 60 * 60_000;
const SOON = 5 * 60_000;
/** For all pages of them together, and for all that adding an event takes. */
const PATIENCE = 20_000;
/** What to do when a key is worth nothing any more; and in the log when it can't be read. */
const AGAIN = 'Google does not accept the key any more. Sign in again';
const START_OVER = 'sign in with Google again';

interface Client { id: string; secret: string }
/** With the key once the owner has signed in, the address that Google sent them back to, and what they allowed there. */
interface Kept extends Client { key?: string; back?: string; may?: GoogleMay[] }

/** A sign-in that is under way. */
interface Begun extends Client { back: string; verifier: string; session: string; turn: number }

/** What is known of the contacts since the server started. */
interface Known { contacts: Contact[]; read: number | null; tried: number; problem?: string; reading?: Promise<void> }
const nothing = (): Known => ({ contacts: [], read: null, tried: 0 });

/**
 * The owner's contacts at Google, only to look at, and new events for the calendar there. The owner makes a client of their own there and signs in with it (OAuth 2.0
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
  /** Events that were added here, as long as no calendar that is read has them. */
  #added: { uid: string; at: number; event: Appointment }[] = [];
  #adding: Promise<void> = Promise.resolve();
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
    return { back, connected: this.#kept?.key && this.#kept.back, hasClient: this.#kept !== null, count: contacts.length, read, problem, may: this.#may };
  }

  /** What the owner allowed. Before version 0.23 they were only asked for the contacts. */
  get #may(): GoogleMay[] {
    return this.#kept?.key ? this.#kept.may ?? ['contacts'] : [];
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
    [this.#kept, this.#known, this.#added] = [kept, known, []];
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
      client_id: id, redirect_uri: back, response_type: 'code', scope: Object.values(SCOPES).join(' '), state: this.#asked.give({ id, secret, back, verifier, session, turn: this.#turn }),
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
      const { problem, contacts, may } = await this.#finish(asked, given.get('code')).catch((error) => {
        title = this.#kept?.key ? 'Google is connected as before' : 'Google is not connected';
        throw error;
      });
      title = 'Google is connected';
      text = [
        !may.includes('contacts') ? 'The contacts are off, because they were not ticked at Google.'
          : problem ? `But the contacts can’t be read yet. ${problem}.` : `It has ${contacts.length} ${contacts.length === 1 ? 'contact' : 'contacts'}.`,
        may.includes('events') ? 'You can add events to your calendar.' : 'Adding events to your calendar is off, because it was not ticked at Google.',
      ].join(' ');
      status = 200;
    } catch (error) {
      text = error instanceof HttpError ? error.message : 'Something went wrong on the server. Its log has the details.';
      if (!(error instanceof HttpError)) console.error('Could not connect Google:', error);
    }
    page(res, status, `<h1>${title}</h1><p>${esc(text.replace(/\.?$/, '.'))}</p><a class="button" href="/#/settings">Back to Swanflowy</a>`);
  }

  async #finish({ id, secret, back, verifier, turn }: Begun, code: string | null): Promise<Known & { may: GoogleMay[] }> {
    const check = () => { if (this.#turn !== turn) throw new HttpError(409, 'The connection was changed meanwhile. Start again in the settings.'); };
    check();
    if (!code) throw new HttpError(400, 'Google was not allowed to share anything, so nothing has changed. To retry, open Google in Settings and choose Sign in again.');
    const { refresh_token: key, scope } = await this.#askForKey({ id, secret }, { grant_type: 'authorization_code', code, redirect_uri: back, code_verifier: verifier }, 'That took too long. Start again in the settings');
    // What is asked for can be unticked there, and then that part is off.
    const given = textOf(scope).split(' ');
    const may = (['contacts', 'events'] as const).filter((it) => given.includes(SCOPES[it]));
    if (!may.length) throw new HttpError(400, 'Nothing was ticked at Google, so nothing has changed. Start again in the settings, and tick what Swanflowy may do.');
    if (!textOf(key)) throw new HttpError(424, 'Google gave no key that lasts. Start again in the settings.');
    const kept = { id, secret, back, key: textOf(key), may };
    const known = nothing();
    if (may.includes('contacts')) await this.#read(kept, known);
    check();
    // One of another project has to work first. In the same one, the old key can do no more than this one.
    // The new key is not taken back at Google: that would take the old one along.
    if (this.#kept?.key && this.#kept.id !== id && known.problem) throw new HttpError(424, known.problem);
    this.#keep(kept, known);
    return { ...known, may };
  }

  /** Forgets everything here, and has Google forget the key. */
  async disconnect(): Promise<void> {
    const key = this.#kept?.key;
    [this.#key, this.#kept, this.#known, this.#added] = [null, null, nothing(), []];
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
    return this.#may.includes('contacts') ? { read: this.#known.read, contacts: this.#known.contacts } : null;
  }

  /** Adds to what is in the calendars: the birthdays, as one more of them, and the events that were just added here. `isRead` says whether one of the calendars has an event by now. */
  async addTo(all: Appointments, from: string, to: string, isRead: (uid: string) => boolean): Promise<Appointments> {
    await this.#look();
    const may = this.#may;
    if (!may.length) return all;
    // By the next day a calendar has it, or its owner took it away there, or that calendar is not read here.
    this.#added = this.#added.filter(({ uid, at }) => Date.now() - at < DAY && !isRead(uid));
    const { contacts, read, problem } = this.#known;
    const hasContacts = may.includes('contacts');
    // As roughly as with the calendars: where a day begins, only the device knows.
    const momentOf = (at: number | string) => (typeof at === 'number' ? at : Date.parse(at));
    const added = this.#added.map(({ event }) => event).filter(({ start, end }) => momentOf(end) >= Date.parse(from) - DAY && momentOf(start) < Date.parse(to) + 2 * DAY);
    return {
      calendars: [...all.calendars, ...(hasContacts ? [{ id: BIRTHDAYS, name: 'Birthdays', host: 'google.com', read, problem }] : [])],
      appointments: [...all.appointments, ...(hasContacts ? birthdaysIn(contacts, from, to) : []), ...added],
      adds: may.includes('events'),
    };
  }

  /**
   * Adds an event to the owner's main calendar. When the answer to that gets lost and it is asked for again, Google says that
   * it has one with this id, which only the device can have made. That one then becomes what is asked for now.
   */
  async addEvent(typed: Record<string, unknown>): Promise<void> {
    const event = eventIn(typed);
    const [kept, signal] = [this.#kept, AbortSignal.timeout(PATIENCE)];
    // One after the other, so that what was asked for last counts.
    const adding = this.#adding.then(() => this.#add(event, kept, signal));
    this.#adding = adding.catch(() => {});
    await adding;
  }

  async #add({ id, title, start, end, zone }: NewEvent, kept: Kept | null, signal: AbortSignal): Promise<void> {
    // It could be another account by now.
    if (kept !== this.#kept) throw new HttpError(409, 'Google was connected anew or disconnected meanwhile. Try again');
    if (!kept || !this.#may.includes('events')) throw new HttpError(409, 'Sign in with Google in the settings, and allow the calendar there');
    const headers = await this.#signedIn(kept, signal);
    const at = (time: number | string) => (typeof time === 'number' ? { dateTime: new Date(time).toISOString(), timeZone: zone } : { date: time });
    const body = { id, summary: title, start: at(start), end: at(end), status: 'confirmed' };
    const ask = (method: string, path: string) =>
      askService(`${this.#at.calendar}/calendar/v3/calendars/primary/events${path}`, headers, { method, body, signal });
    let { status, answer } = await ask('POST', '');
    if (status === 409) ({ status, answer } = await ask('PUT', `/${id}`));
    if (status !== 200 || !isObject(answer)) throw new HttpError(424, whyNot(status, answer, 'Google Calendar API', 'add events to your calendar'));
    const uid = textOf(answer.iCalUID);
    // What comes after disconnecting or signing in anew belongs to the connection before.
    if (this.#kept === kept) this.#added = [...this.#added.filter((it) => it.uid !== uid), { uid, at: Date.now(), event: { calendar: JUST_ADDED, title, start, end } }];
  }

  /** Reads the contacts when they are old. */
  async #look(): Promise<void> {
    const [kept, known] = [this.#kept, this.#known];
    if (!kept || !this.#may.includes('contacts')) return;
    if (Date.now() - known.tried > (known.problem ? SOON : OLD)) known.reading = this.#read(kept, known).finally(() => delete known.reading);
    await known.reading;
  }

  /** When that does not work, what was known still counts. */
  async #read(kept: Kept, known: Known): Promise<void> {
    known.tried = Date.now();
    try {
      const signal = AbortSignal.timeout(PATIENCE);
      const headers = await this.#signedIn(kept, signal);
      const contacts: Contact[] = [];
      let next = '';
      do {
        const what = new URLSearchParams({ personFields: 'names,phoneNumbers,emailAddresses,birthdays', pageSize: '1000', ...(next && { pageToken: next }) });
        const { status, answer } = await askService(`${this.#at.people}/v1/people/me/connections?${what}`, headers, { signal });
        if (status !== 200 || !isObject(answer)) throw new HttpError(424, whyNot(status, answer, 'People API', 'see the contacts'));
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

  /** The headers for asking on behalf of the owner, with a new key from the one that lasts. */
  async #signedIn(kept: Kept, signal: AbortSignal): Promise<{ Authorization: string }> {
    const { access_token: key } = await this.#askForKey(kept, { grant_type: 'refresh_token', refresh_token: kept.key! }, AGAIN, signal);
    return { Authorization: `Bearer ${textOf(key)}` };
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

/** Why it did not work, in words for the owner: which of Google's services was asked, and what for. What Google says itself is not passed on. */
function whyNot(status: number, answer: unknown, api: string, what: string): string {
  if (status === 401) return AGAIN;
  const says = (reason: RegExp) => status === 403 && reason.test(JSON.stringify(answer));
  if (says(/SERVICE_DISABLED|accessNotConfigured/)) return `The ${api} is off for your project at Google. Turn it on there, and wait a few minutes`;
  // It says 403 too when it was asked too often.
  return says(/SCOPE_INSUFFICIENT|insufficientPermissions/) ? `Google does not let this key ${what}. Sign in again` : failed(status);
}

/** The event that a device wants to add. */
function eventIn({ id, title, start, end, zone }: Record<string, unknown>): NewEvent {
  const event = { id: textOf(id), title: onOneLine(textOf(title)), zone: textOf(zone) };
  // As the app makes them, so that it can't be another event of the owner that is changed.
  if (!/^[0-9a-f]{32}$/.test(event.id) || !event.title || event.title.length > 1000 || !isZone(event.zone)) throw new HttpError(400, 'An event needs an id, a title and a time zone');
  const isMoment = (at: unknown): at is number => typeof at === 'number' && Number.isInteger(at) && at >= 0 && at < Date.UTC(10_000, 0);
  const isDate = (at: unknown): at is string => typeof at === 'string' && isDay(at);
  if (!((isDate(start) && isDate(end)) || (isMoment(start) && isMoment(end))) || start >= end) throw new HttpError(400, 'An event has to end after it begins');
  return { ...event, start, end };
}

function isZone(name: string): boolean {
  try {
    return !!new Intl.DateTimeFormat('en-US', { timeZone: name });
  } catch {
    return false;
  }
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
  const main = all('names')[0];
  const name = text(main?.displayName);
  if (!name) return null;
  const birthday = all('birthdays').map(({ date }) => date).filter(isObject).flatMap(({ year, month, day }) => {
    const [y, m, d] = [year, month, day].map(Number) as [number, number, number];
    if (!isDay(`2024-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`)) return [];
    // Some programs write 1604 when nobody told the year.
    const age = new Date().getFullYear() - y;
    return [{ ...(age >= 0 && age < 130 && { year: y }), month: m, day: d }];
  })[0];
  const first = text(main?.givenName);
  return { name, ...(first && { first }), phones: reach('phoneNumbers'), mails: reach('emailAddresses'), ...(birthday && { birthday }) };
}
