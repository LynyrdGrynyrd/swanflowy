import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Access } from '@swanflowy/core';
import { isAccess, type Agents, type Tokens } from './agents.ts';
import { HttpError, json, readBody, readJson, textOf } from './http.ts';

/**
 * Lets programs such as Claude and ChatGPT connect without copying a key: they
 * send the owner to a page of ours that asks for the password, and get tokens.
 * OAuth 2.1 with PKCE, as the MCP specification asks for.
 *
 * https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization
 */

interface Grant {
  clientId: string;
  client: string;
  name: string;
  redirect: string;
  challenge: string;
  access: Access;
  expires: number;
  passwordMark: string;
}

interface Asked {
  clientId: string;
  name: string;
  redirect: string;
  state: string | null;
  challenge: string;
}

const CODE_MS = 120_000;
const hash = (s: string) => createHash('sha256').update(s).digest('base64url');
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/;
/** Schemes that a browser acts on itself, instead of handing them to a program. */
const NEVER = /^(javascript|data|file|blob|vbscript|about|view-source|filesystem|ws|wss|ftp|intent|content):$/;

function parsed(uri: unknown): URL | null {
  if (typeof uri !== 'string' || uri.length > 2000 || /[\s"'<>\\]/.test(uri)) return null;
  const url = URL.parse(uri);
  if (!url || url.hash || uri.includes('#') || url.username || url.password || NEVER.test(url.protocol)) return null;
  if (url.protocol === 'http:' && !LOOPBACK.test(url.hostname)) return null;
  return url;
}

/** Programs on the owner's computer listen on whatever port is free, so there the port may differ. */
function sameRedirect(registered: string, given: string): boolean {
  if (registered === given) return true;
  const [a, b] = [parsed(registered), parsed(given)];
  if (!a || !b || a.protocol !== 'http:' || !LOOPBACK.test(a.hostname)) return false;
  a.port = b.port = '';
  return a.href === b.href;
}

/** Who receives the access, in a form that a person can check. */
function describe(redirect: string): string {
  const url = new URL(redirect);
  if (url.protocol === 'https:') return url.host;
  return url.protocol === 'http:' ? 'a program on this computer' : `an app on this device (${url.protocol})`;
}

export interface OAuthOptions {
  agents: Agents;
  isSetUp: () => boolean;
  /** Changes when the password does. */
  passwordMark: () => string;
  proof: Proof;
}

/** How somebody at a page of ours proves to be the owner. */
export interface Proof {
  /** What can be used at the address of this request. */
  ways: (req: IncomingMessage) => { passkey: boolean; password: boolean };
  /** For a passkey to sign, for this purpose. */
  challenge: (purpose: string) => string;
  /** Throws when it is not the owner, or when there were too many tries. */
  check: (req: IncomingMessage, given: { password: unknown; passkey?: unknown }, purpose: string) => Promise<void>;
}

export class OAuth {
  private options: OAuthOptions;
  private grants = new Map<string, Grant>();

  constructor(options: OAuthOptions) {
    this.options = options;
  }

  /** Handles the request if it is one of ours. */
  async handle(req: IncomingMessage, res: ServerResponse, method: string, url: URL, address: string): Promise<boolean> {
    const path = url.pathname;
    if (path.startsWith('/.well-known/')) {
      const found = this.metadata(path, address);
      if (!found || (method !== 'GET' && method !== 'HEAD')) throw new HttpError(404, 'Not found');
      json(req, res, 200, found);
      return true;
    }
    if (!path.startsWith('/oauth/')) return false;
    switch (`${method} ${path}`) {
      case 'POST /oauth/register': await this.register(req, res); return true;
      case 'GET /oauth/authorize': this.ask(req, res, url.searchParams, address); return true;
      case 'POST /oauth/authorize': await this.decide(req, res, address); return true;
      case 'POST /oauth/token': await this.token(req, res, address); return true;
    }
    throw new HttpError(404, 'Not found');
  }

  private metadata(path: string, address: string): object | null {
    switch (path) {
      case '/.well-known/oauth-protected-resource':
      case '/.well-known/oauth-protected-resource/mcp':
        return { resource: `${address}/mcp`, authorization_servers: [address], bearer_methods_supported: ['header'], scopes_supported: ['outline'], resource_name: 'Swanflowy' };
      case '/.well-known/oauth-authorization-server':
      case '/.well-known/oauth-authorization-server/mcp':
        return {
          issuer: address, authorization_endpoint: `${address}/oauth/authorize`, token_endpoint: `${address}/oauth/token`,
          registration_endpoint: `${address}/oauth/register`, response_types_supported: ['code'], response_modes_supported: ['query'],
          grant_types_supported: ['authorization_code', 'refresh_token'], token_endpoint_auth_methods_supported: ['none'],
          code_challenge_methods_supported: ['S256'], scopes_supported: ['outline', 'offline_access'], authorization_response_iss_parameter_supported: true,
        };
    }
    return null;
  }

  // ---- a program introduces itself ---------------------------------------------------

  private async register(req: IncomingMessage, res: ServerResponse) {
    const body = await readJson(req, 20_000);
    const uris = body.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(parsed)) {
      return json(req, res, 400, { error: 'invalid_redirect_uri', error_description: 'Give https addresses, http://localhost, or the address of an app' });
    }
    const name = textOf(body.client_name).replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 60) || describe(uris[0] as string);
    json(req, res, 201, {
      client_id: this.options.agents.sealClient({ name, redirects: uris as string[] }), client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: name, redirect_uris: uris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
    });
  }

  // ---- the owner is asked ---------------------------------------------------------------

  private read(params: URLSearchParams, address: string): { asked: Asked } | { problem: string } | { refuse: string; why: string; asked: Asked } {
    const clientId = params.get('client_id') ?? '';
    const client = this.options.agents.openClient(clientId);
    if (!client) return { problem: 'This program is not known here. Remove Swanflowy from it and connect again.' };
    const redirect = params.get('redirect_uri') ?? (client.redirects.length === 1 ? client.redirects[0]! : '');
    if (!parsed(redirect) || !client.redirects.some((r) => sameRedirect(r, redirect))) {
      return { problem: 'This program wants the answer sent to an address that it did not register.' };
    }
    const asked = { clientId, name: client.name, redirect, state: params.get('state'), challenge: params.get('code_challenge') ?? '' };
    if (params.get('response_type') !== 'code') return { asked, refuse: 'unsupported_response_type', why: 'Only "code" is supported' };
    if (params.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(asked.challenge)) {
      return { asked, refuse: 'invalid_request', why: 'A code_challenge with S256 is required' };
    }
    if (!isOurs(params.getAll('resource'), address)) return { asked, refuse: 'invalid_target', why: `The resource here is ${address}/mcp` };
    return { asked };
  }

  private ask(req: IncomingMessage, res: ServerResponse, params: URLSearchParams, address: string, problem?: { status: number; message: string; access: string }) {
    if (!this.options.isSetUp()) return page(res, 409, '<h1>Not set up yet</h1><p>Open Swanflowy and choose a password first. Then connect again.</p>');
    const read = this.read(params, address);
    if ('problem' in read) return page(res, 400, `<h1>Cannot connect</h1><p>${esc(read.problem)}</p>`);
    const { asked } = read;
    // Sending the visitor back at once would let anyone make a link to us that leads elsewhere.
    if ('refuse' in read) return page(res, 400, `<h1>Cannot connect</h1><p>${esc(read.why)} (${read.refuse}).</p>`);
    const kept = ['response_type', 'client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method', 'resource', 'scope']
      .flatMap((k) => params.getAll(k).map((v) => `<input type="hidden" name="${k}" value="${esc(v)}">`)).join('');
    const access = problem?.access;
    const choice = (value: Access, label: string, more: string) =>
      `<label><input type="radio" name="access" value="${value}" required${access === value ? ' checked' : ''}><span><b>${label}</b><small>${more}</small></span></label>`;
    page(res, problem?.status ?? 200, `<h1>Connect to your outline?</h1>
<p>A program that calls itself <b>${esc(asked.name)}</b> asks for access. The answer goes to <b>${esc(describe(asked.redirect))}</b>.</p>
<form method="post" action="/oauth/authorize">${kept}
<fieldset><legend>It may</legend>
${choice('write', 'Read and change everything', 'You can undo each change it makes')}
${choice('add', 'Read everything and add new things', 'It cannot touch what is there')}
${choice('read', 'Only read', 'It cannot change anything')}
</fieldset>
<p class="hint">It does not see your journal, unless you allow that later under Settings, Agents.</p>
${proofFields(req, this.options.proof, purposeOf(asked), problem?.message)}
<div>${this.options.proof.ways(req).password ? '<button name="answer" value="yes">Connect</button>' : ''}<button name="answer" value="no" class="plain" formnovalidate>Cancel</button></div>
</form><p class="hint">Only continue if you just started this yourself.</p>`, formTarget(asked.redirect));
  }

  private async decide(req: IncomingMessage, res: ServerResponse, address: string) {
    const form = await readForm(req, address);
    const access = form.get('access');
    const answer = form.get('answer');
    const read = this.read(form, address);
    if (!('asked' in read) || 'refuse' in read) return this.ask(req, res, form, address);
    const { asked } = read;
    if (answer === 'no') return this.sendBack(res, asked, address, { error: 'access_denied' });
    if (!isAccess(access)) throw new HttpError(400, 'Choose what it may do');
    try {
      await this.options.proof.check(req, proofIn(form), purposeOf(asked));
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      return this.ask(req, res, form, address, { status: error.status, message: error.message, access });
    }
    const code = randomBytes(32).toString('base64url');
    for (const [key, grant] of this.grants) if (grant.expires < Date.now()) this.grants.delete(key);
    this.grants.set(hash(code), {
      clientId: asked.clientId, client: describe(asked.redirect), name: asked.name, redirect: asked.redirect, challenge: asked.challenge, access,
      expires: Date.now() + CODE_MS, passwordMark: this.options.passwordMark(),
    });
    this.sendBack(res, asked, address, { code });
  }

  private sendBack(res: ServerResponse, asked: Asked, address: string, values: Record<string, string>) {
    const url = new URL(asked.redirect);
    for (const [k, v] of Object.entries({ ...values, ...(asked.state === null ? {} : { state: asked.state }), iss: address })) url.searchParams.set(k, v);
    res.writeHead(303, { Location: url.href, 'Cache-Control': 'no-store' }).end();
  }

  // ---- the program collects its tokens -----------------------------------------------------

  private async token(req: IncomingMessage, res: ServerResponse, address: string) {
    const form = new URLSearchParams((await readBody(req, 20_000)).toString('utf8'));
    const refuse = (error: string, why: string) => json(req, res, 400, { error, error_description: why });
    const give = (t: Tokens) => json(req, res, 200, {
      access_token: t.token, token_type: 'Bearer', expires_in: t.expiresIn, refresh_token: t.refresh, scope: 'outline',
    }, { 'Cache-Control': 'no-store' });
    if (!isOurs(form.getAll('resource'), address)) return refuse('invalid_target', `The resource here is ${address}/mcp`);
    switch (form.get('grant_type')) {
      case 'authorization_code': {
        const key = hash(form.get('code') ?? '');
        const grant = this.grants.get(key);
        // One try only, right or wrong.
        this.grants.delete(key);
        if (!grant || grant.expires < Date.now() || grant.passwordMark !== this.options.passwordMark()) return refuse('invalid_grant', 'This code is not valid any more');
        if (form.get('client_id') !== grant.clientId) return refuse('invalid_grant', 'This code is for another program');
        if ((form.get('redirect_uri') ?? grant.redirect) !== grant.redirect) return refuse('invalid_grant', 'redirect_uri is not the same as before');
        if (hash(form.get('code_verifier') ?? '') !== grant.challenge) return refuse('invalid_grant', 'code_verifier does not match');
        return give(this.options.agents.connect(grant.name, grant.access, grant.client, grant.clientId));
      }
      case 'refresh_token': {
        const tokens = this.options.agents.renew(form.get('refresh_token') ?? '', form.get('client_id'));
        return tokens ? give(tokens) : refuse('invalid_grant', 'This connection was removed. Connect again.');
      }
    }
    refuse('unsupported_grant_type', 'Use authorization_code or refresh_token');
  }
}

/** Whether what a program wants a token for is this server. */
function isOurs(resources: string[], address: string): boolean {
  const own = [address, `${address}/mcp`].map((a) => new URL(a).href.replace(/\/$/, ''));
  return resources.every((r) => own.includes((URL.parse(r)?.href ?? '').replace(/\/$/, '')));
}

/** A passkey that says yes to one program says it to no other. */
const purposeOf = (asked: Asked) => `connect ${asked.clientId} ${asked.redirect} ${asked.challenge}`;

// ---- pages of ours -------------------------------------------------------------------------

/** What a form of ours sent. Otherwise any website could make the owner's browser send wrong passwords, until the owner is kept out. */
export async function readForm(req: IncomingMessage, address: string): Promise<URLSearchParams> {
  const form = new URLSearchParams((await readBody(req, 50_000)).toString('utf8'));
  const site = req.headers['sec-fetch-site'];
  if (site === undefined ? ![undefined, address].includes(req.headers.origin) : site !== 'same-origin') {
    throw new HttpError(403, 'Requests from other websites are not allowed');
  }
  return form;
}

/** Where a form asks for a passkey or the password; `proofIn` reads the answer. */
export function proofFields(req: IncomingMessage, proof: Proof, purpose: string, problem = ''): string {
  const { passkey, password } = proof.ways(req);
  return `${passkey ? `<input type="hidden" name="passkey"><button type="button" class="passkey" data-challenge="${proof.challenge(purpose)}">Use a passkey</button>` : ''}
${password ? '<label class="password">Your Swanflowy password<input type="password" name="password" autocomplete="current-password" required autofocus></label>' : ''}
${passkey || password ? '' : '<p>Only passkeys are allowed here, and none of them belongs to this address.</p>'}
<p class="problem" role="alert">${esc(problem)}</p>`;
}

export function proofIn(form: URLSearchParams): { password: string; passkey?: unknown } {
  const password = form.get('password') ?? '';
  const passkey = form.get('passkey');
  if (!passkey) return { password };
  try {
    return { password, passkey: JSON.parse(passkey) as unknown };
  } catch {
    return { password, passkey: null };
  }
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Browsers apply form-action to the address that the form's answer redirects to as well. */
function formTarget(redirect: string): string {
  const url = new URL(redirect);
  return /^https?:$/.test(url.protocol) ? url.origin : url.protocol;
}

/** The Enter key presses the first button of a form, so the one that goes on comes first, and is shown last. */
const STYLE = `:root{color-scheme:light dark;--bg:#f3f6f7;--card:#fff;--ink:#1b272d;--soft:#566870;--line:#dfe6e9;--accent:#0d6b7e;--on:#fff;--bad:#b3261e}
@media(prefers-color-scheme:dark){:root{--bg:#11181c;--card:#182126;--ink:#dbe4e8;--soft:#93a5ad;--line:#2a373e;--accent:#5cc0d3;--on:#0c171b;--bad:#ff8a80}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:16px;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
main{width:100%;max-width:440px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:28px}h1{font-size:22px;margin:0 0 8px;line-height:1.25}p{margin:0 0 16px;overflow-wrap:anywhere}
fieldset{border:0;padding:0;margin:0 0 16px}legend{padding:0;margin-bottom:4px;color:var(--soft)}fieldset label{display:flex;gap:10px;padding:8px 0;cursor:pointer}
input[type=radio]{accent-color:var(--accent);width:18px;height:18px;margin:3px 0 0;flex:none}small{display:block;color:var(--soft);font-size:14px}
.password input{display:block;width:100%;margin:4px 0 16px;padding:10px 12px;font:inherit;color:inherit;background:var(--bg);border:1px solid var(--line);border-radius:8px}
form div{display:flex;flex-direction:row-reverse;gap:8px}button,.button{font:inherit;font-weight:600;padding:10px 18px;border-radius:8px;border:1px solid var(--accent);background:var(--accent);color:var(--on);cursor:pointer}
button.plain{background:none;border-color:var(--line);color:inherit;font-weight:400}:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.problem{color:var(--bad)}.problem:empty{display:none}.passkey{width:100%;margin:12px 0 16px}.button{display:block;text-align:center;text-decoration:none}.hint{color:var(--soft);font-size:14px;margin:16px 0 0}`;
const STYLE_HASH = createHash('sha256').update(STYLE).digest('base64');

/** Lets a passkey sign, and sends that with the form. The same as in app/src/passkey.ts. */
const SCRIPT = `const button = document.querySelector('[data-challenge]');
const write = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/[+]/g, '-').replace(/[/]/g, '_').replace(/=/g, '');
const read = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
if (button) button.onclick = async () => {
  const { form } = button;
  const choice = form.querySelector('[name=access]');
  if (choice && !choice.reportValidity()) return;
  button.disabled = true;
  try {
    const { rawId, response: r } = await navigator.credentials.get({ publicKey: { challenge: read(button.dataset.challenge), userVerification: 'required' } });
    form.elements.passkey.value = JSON.stringify({ id: write(rawId), clientDataJSON: write(r.clientDataJSON),
      authenticatorData: write(r.authenticatorData), signature: write(r.signature), userHandle: r.userHandle && write(r.userHandle) });
    form.submit();
  } catch {
    form.querySelector('.problem').textContent = 'No passkey was used. Try again when you are ready.';
    button.disabled = false;
  }
};`;
const SCRIPT_HASH = createHash('sha256').update(SCRIPT).digest('base64');

export function page(res: ServerResponse, status: number, body: string, form = '') {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY',
    // With "no-referrer" browsers would leave out where the form comes from.
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': `default-src 'none'; style-src 'sha256-${STYLE_HASH}'; script-src 'sha256-${SCRIPT_HASH}'; form-action 'self' ${form}; frame-ancestors 'none'; base-uri 'none'`,
  });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Connect to Swanflowy</title><style>${STYLE}</style></head><body><main>${body}</main><script>${SCRIPT}</script></body></html>`);
}
