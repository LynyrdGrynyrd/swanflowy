import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export const CLIENT = { id: '123-made-up.apps.googleusercontent.com', secret: 'made-up-secret-0123456789' };
const SCOPE = 'https://www.googleapis.com/auth/contacts.readonly';
const isForm = (req: IncomingMessage) => req.headers['content-type'] === 'application/x-www-form-urlencoded';

export const person = (displayName: string, more: object = {}) => ({ resourceName: `people/${displayName}`, names: [{ displayName, givenName: displayName.split(' ')[0] }], ...more });

/** Stands in for Google, and is as strict about what it is asked as its documentation says: one server for its pages, its keys and its contacts. */
export class MadeUpGoogle {
  url = '';
  /** The addresses that the owner entered there. */
  registered: string[] = [];
  people: unknown[] = [];
  /** How many of them it sends at a time. */
  pageSize = 1000;
  /** Whether the People API is on for the project, and whether the owner ticks the contacts. */
  isOn = true;
  isTicked = true;
  /** Another reason for the People API to say no. */
  reason = '';
  /** The contacts are only sent after this. */
  wait: Promise<void> = Promise.resolve();
  /** What it answers instead, to everything but the owner. */
  says: ((req: IncomingMessage, res: ServerResponse) => void) | null = null;
  asked: string[] = [];
  /** All keys and codes that it ever gave. */
  readonly secrets: string[] = [CLIENT.secret];
  readonly #codes = new Map<string, URLSearchParams>();
  readonly lasting = new Set<string>();
  readonly #short = new Set<string>();
  readonly server: Server = createServer((req, res) => void this.#answer(req, res));

  get at() {
    return { accounts: `${this.url}/o/oauth2/v2/auth`, keys: this.url, people: this.url };
  }

  #new(what: string): string {
    const made = `${what}-${randomBytes(12).toString('hex')}`;
    this.secrets.push(made);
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
    if (req.method === 'POST' && !isForm(req)) return say(400, { error: 'invalid_request' });
    if (url.pathname === '/token') {
      if (body.get('client_id') !== CLIENT.id || body.get('client_secret') !== CLIENT.secret) return say(401, { error: 'invalid_client', error_description: `Not ${body.get('client_secret')}` });
      const access_token = this.#new('short');
      if (body.get('grant_type') === 'refresh_token') {
        if (!this.lasting.has(body.get('refresh_token')!)) return say(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
        this.#short.add(access_token);
        return say(200, { access_token, expires_in: 3599, scope: SCOPE, token_type: 'Bearer' });
      }
      const given = this.#codes.get(body.get('code')!);
      this.#codes.delete(body.get('code')!);
      const isRight = given && body.get('grant_type') === 'authorization_code' && body.get('redirect_uri') === given.get('redirect_uri')
        && createHash('sha256').update(body.get('code_verifier') ?? '').digest('base64url') === given.get('code_challenge');
      if (!isRight) return say(400, { error: 'invalid_grant', error_description: 'Bad Request' });
      this.#short.add(access_token);
      // Without these two there is a key that lasts only the first time, or never.
      const lasts = given.get('access_type') === 'offline' && given.get('prompt') === 'consent';
      const refresh_token = this.#new('lasting');
      if (lasts) this.lasting.add(refresh_token);
      return say(200, { access_token, expires_in: 3599, ...(lasts && { refresh_token }), scope: this.isTicked ? SCOPE : '', token_type: 'Bearer' });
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
    if (!this.#short.has(req.headers.authorization?.replace(/^Bearer /, '') ?? '')) return say(401, { error: { code: 401, status: 'UNAUTHENTICATED' } });
    if (this.reason) return say(403, { error: { code: 403, status: 'PERMISSION_DENIED', details: [{ reason: this.reason }] } });
    if (!this.isOn) return say(403, { error: { code: 403, status: 'PERMISSION_DENIED', message: 'People API has not been used in project 123', details: [{ reason: 'SERVICE_DISABLED' }] } });
    if (!url.searchParams.get('personFields')) return say(400, { error: { code: 400, status: 'INVALID_ARGUMENT' } });
    const from = Number(url.searchParams.get('pageToken') ?? 0);
    const to = from + Math.min(this.pageSize, Number(url.searchParams.get('pageSize')));
    return say(200, { ...(this.people.length && { connections: this.people.slice(from, to) }), totalItems: this.people.length, ...(to < this.people.length && { nextPageToken: String(to) }) });
  }

  /** Where the owner says yes or no. What is wrong is said here, and never brings them back. */
  #page(asked: URLSearchParams, res: ServerResponse) {
    const back = asked.get('redirect_uri') ?? '';
    const wrong = asked.get('client_id') !== CLIENT.id ? 'invalid_client' : !this.registered.includes(back) ? 'redirect_uri_mismatch'
      : asked.get('response_type') !== 'code' || asked.get('scope') !== SCOPE || asked.get('code_challenge_method') !== 'S256' || !asked.get('code_challenge') ? 'invalid_request' : '';
    if (wrong) return res.writeHead(400).end(wrong);
    const code = this.#new('code');
    this.#codes.set(code, asked);
    const to = (what: Record<string, string>) => `${back}?${new URLSearchParams({ state: asked.get('state') ?? '', ...what })}`.replaceAll('&', '&amp;');
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Google</title><a href="${to({ code, scope: SCOPE })}">Allow</a> <a href="${to({ error: 'access_denied' })}">Cancel</a>`);
  }
}
