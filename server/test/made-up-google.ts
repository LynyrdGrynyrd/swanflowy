import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export const CLIENT = { id: '123-made-up.apps.googleusercontent.com', secret: 'made-up-secret-0123456789' };
/** Of another project. */
export const OTHER = { id: '456-made-up.apps.googleusercontent.com', secret: 'made-up-secret-9876543210' };
const CLIENTS = [CLIENT, OTHER];
const [CONTACTS, EVENTS] = ['https://www.googleapis.com/auth/contacts.readonly', 'https://www.googleapis.com/auth/calendar.events.owned'];
const isForm = (req: IncomingMessage) => req.headers['content-type'] === 'application/x-www-form-urlencoded';

export const person = (displayName: string, more: object = {}) => ({ resourceName: `people/${displayName}`, names: [{ displayName, givenName: displayName.split(' ')[0] }], ...more });

/** Stands in for Google, and is as strict about what it is asked as its documentation says: one server for its pages, its keys, its contacts and its calendar. */
export class MadeUpGoogle {
  url = '';
  /** The addresses that the owner entered there. */
  registered: string[] = [];
  people: unknown[] = [];
  /** How many of them it sends at a time. */
  pageSize = 1000;
  /** The main calendar, by the ids of the events. */
  readonly events = new Map<string, Record<string, unknown>>();
  /** Whether the People API and the Google Calendar API are on for the project. */
  isOn = true;
  isCalendarOn = true;
  /** Another reason for either of them to say no. */
  reason = '';
  /** So many answers about events get lost, after it did what it was asked. */
  loses = 0;
  /** The contacts are only sent after this. */
  wait: Promise<void> = Promise.resolve();
  /** What it answers instead, to everything but the owner. */
  says: ((req: IncomingMessage, res: ServerResponse) => void) | null = null;
  asked: string[] = [];
  /** All keys and codes that it ever gave. */
  readonly secrets: string[] = CLIENTS.map(({ secret }) => secret);
  readonly #codes = new Map<string, URLSearchParams>();
  /** What each key and code is good for. */
  readonly #scopes = new Map<string, string>();
  readonly lasting = new Set<string>();
  readonly #short = new Set<string>();
  readonly server: Server = createServer((req, res) => void this.#answer(req, res));

  get at() {
    return { accounts: `${this.url}/o/oauth2/v2/auth`, keys: this.url, people: this.url, calendar: this.url };
  }

  #new(what: string, scope: string): string {
    const made = `${what}-${randomBytes(12).toString('hex')}`;
    this.secrets.push(made);
    this.#scopes.set(made, scope);
    return made;
  }

  async #answer(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url!, 'http://x');
    this.asked.push(`${req.method} ${url.pathname}`);
    let sent = '';
    for await (const part of req) sent += part;
    const body = new URLSearchParams(sent);
    const say = (status: number, answer: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
    if (url.pathname === '/o/oauth2/v2/auth') return this.#page(url.searchParams, res);
    if (this.says) return this.says(req, res);
    if (url.pathname.startsWith('/calendar/')) return this.#calendar(req, res, url.pathname, sent, say);
    if (req.method === 'POST' && !isForm(req)) return say(400, { error: 'invalid_request' });
    if (url.pathname === '/token') {
      if (!CLIENTS.some(({ id, secret }) => body.get('client_id') === id && body.get('client_secret') === secret)) return say(401, { error: 'invalid_client', error_description: `Not ${body.get('client_secret')}` });
      const scope = this.#scopes.get(body.get('refresh_token') ?? body.get('code') ?? '') ?? '';
      const access_token = this.#new('short', scope);
      if (body.get('grant_type') === 'refresh_token') {
        if (!this.lasting.has(body.get('refresh_token')!)) return say(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
        this.#short.add(access_token);
        return say(200, { access_token, expires_in: 3599, scope, token_type: 'Bearer' });
      }
      const given = this.#codes.get(body.get('code')!);
      this.#codes.delete(body.get('code')!);
      const isRight = given && body.get('grant_type') === 'authorization_code' && body.get('redirect_uri') === given.get('redirect_uri')
        && createHash('sha256').update(body.get('code_verifier') ?? '').digest('base64url') === given.get('code_challenge');
      if (!isRight) return say(400, { error: 'invalid_grant', error_description: 'Bad Request' });
      this.#short.add(access_token);
      // Without these two there is a key that lasts only the first time, or never.
      const lasts = given.get('access_type') === 'offline' && given.get('prompt') === 'consent';
      const refresh_token = this.#new('lasting', scope);
      if (lasts) this.lasting.add(refresh_token);
      return say(200, { access_token, expires_in: 3599, ...(lasts && { refresh_token }), scope, token_type: 'Bearer' });
    }
    if (url.pathname === '/revoke') {
      if (!this.lasting.has(body.get('token')!)) return say(400, { error: 'invalid_token' });
      // One key stands for all that the owner allowed to any client of the same project.
      this.lasting.clear();
      this.#short.clear();
      return say(200, {});
    }
    if (url.pathname !== '/v1/people/me/connections') return say(404, {});
    await this.wait;
    if (!this.#lets(req, CONTACTS!, this.isOn, say)) return;
    if (!url.searchParams.get('personFields')) return say(400, { error: { code: 400, status: 'INVALID_ARGUMENT' } });
    const from = Number(url.searchParams.get('pageToken') ?? 0);
    const to = from + Math.min(this.pageSize, Number(url.searchParams.get('pageSize')));
    return say(200, { ...(this.people.length && { connections: this.people.slice(from, to) }), totalItems: this.people.length, ...(to < this.people.length && { nextPageToken: String(to) }) });
  }

  /** Whether one of its services answers to this key at all. Otherwise it says why not. */
  #lets(req: IncomingMessage, scope: string, isOn: boolean, say: (status: number, answer: unknown) => unknown): boolean {
    const key = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
    const no = (reason: string) => say(403, { error: { code: 403, status: 'PERMISSION_DENIED', message: 'It has not been used in project 123, or so', details: [{ reason }] } });
    if (!this.#short.has(key)) say(401, { error: { code: 401, status: 'UNAUTHENTICATED' } });
    else if (this.reason) no(this.reason);
    else if (!isOn) no('SERVICE_DISABLED');
    else if (!this.#scopes.get(key)!.split(' ').includes(scope)) no('ACCESS_TOKEN_SCOPE_INSUFFICIENT');
    else return true;
    return false;
  }

  /** https://developers.google.com/workspace/calendar/api/v3/reference/events/insert and /update. */
  async #calendar(req: IncomingMessage, res: ServerResponse, path: string, sent: string, say: (status: number, answer: unknown) => unknown) {
    const [, id] = path.match(/^\/calendar\/v3\/calendars\/primary\/events(?:\/(\w+))?$/) ?? [];
    if (!this.#lets(req, EVENTS!, this.isCalendarOn, say)) return;
    const event = JSON.parse(sent) as { id: string; start: Record<string, string>; end: Record<string, string> };
    const isTime = ({ date, dateTime, timeZone }: Record<string, string>) =>
      (date ? /^\d{4}-\d\d-\d\d$/.test(date) && !dateTime : /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(dateTime!) && !!timeZone);
    if (req.headers['content-type'] !== 'application/json' || req.method !== (id ? 'PUT' : 'POST') || !/^[a-v0-9]{5,1024}$/.test(event.id) || ![event.start, event.end].every(isTime)) return say(400, { error: { code: 400 } });
    if (id ? !this.events.has(id) : this.events.has(event.id)) return say(id ? 404 : 409, { error: { code: id ? 404 : 409, message: 'The requested identifier already exists.', errors: [{ reason: 'duplicate' }] } });
    this.events.set(event.id, event);
    await this.wait;
    if (this.loses > 0) {
      this.loses--;
      return res.destroy();
    }
    return say(200, { ...event, iCalUID: `${event.id}@google.com` });
  }

  /** Where the owner says yes or no. What is wrong is said here, and never brings them back. */
  #page(asked: URLSearchParams, res: ServerResponse) {
    const back = asked.get('redirect_uri') ?? '';
    const wrong = !CLIENTS.some(({ id }) => asked.get('client_id') === id) ? 'invalid_client' : !this.registered.includes(back) ? 'redirect_uri_mismatch'
      : asked.get('response_type') !== 'code' || asked.get('scope') !== `${CONTACTS} ${EVENTS}` || asked.get('code_challenge_method') !== 'S256' || !asked.get('code_challenge') ? 'invalid_request' : '';
    if (wrong) return res.writeHead(400).end(wrong);
    const to = (what: Record<string, string>) => `${back}?${new URLSearchParams({ state: asked.get('state') ?? '', ...what })}`.replaceAll('&', '&amp;');
    const agree = (what: string, scope: string) => {
      const code = this.#new('code', scope);
      this.#codes.set(code, asked);
      return `<a href="${to({ code, scope })}">${what}</a> `;
    };
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Google</title>${agree('Allow', `${CONTACTS} ${EVENTS}`)}${agree('Only contacts', CONTACTS!)}${agree('Only events', EVENTS!)}${agree('Nothing ticked', '')}<a href="${to({ error: 'access_denied' })}">Cancel</a>`);
  }
}
