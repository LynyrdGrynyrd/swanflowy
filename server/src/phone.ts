import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpError, textOf } from './http.ts';
import { esc, page, proofFields, proofIn, readForm, type Proof } from './oauth.ts';
import { sha256 } from './webauthn.ts';

/**
 * Signs the Android app in through the phone's browser, where passkeys work. The app opens our page there with the hash
 * of a secret, and the page hands it a code; with the code and the secret it gets its session. Much like what oauth.ts
 * does for agents, but apart from it: a code from here is of no use there, nor the other way round.
 */

const CODE_MS = 120_000;
const hash = (s: string) => sha256(s).toString('base64url');

export class PhoneSignIn {
  private options: { proof: Proof; isSetUp: () => boolean; passwordMark: () => string };
  private codes = new Map<string, { challenge: string; expires: number; passwordMark: string }>();

  constructor(options: PhoneSignIn['options']) {
    this.options = options;
  }

  /** Handles the request if it is for the page. A form can't send our header, so it does not go the way of the other addresses. */
  async handle(req: IncomingMessage, res: ServerResponse, method: string, url: URL, address: string): Promise<boolean> {
    if (url.pathname !== '/api/app/sign-in') return false;
    if (method === 'GET') this.ask(req, res, url.searchParams);
    else if (method === 'POST') await this.decide(req, res, await readForm(req, address));
    else throw new HttpError(405, 'Not allowed');
    return true;
  }

  private ask(req: IncomingMessage, res: ServerResponse, params: URLSearchParams, problem?: HttpError) {
    if (!this.options.isSetUp()) return page(res, 409, '<h1>Not set up yet</h1><p>Open Swanflowy and choose a password first.</p>');
    const asked = read(params);
    if (!asked) return page(res, 400, '<h1>Cannot sign in</h1><p>Start again in the app.</p>');
    page(res, problem?.status ?? 200, `<h1>Sign in the app?</h1>
<p>The Swanflowy app on this phone will have your whole outline, and stay signed in.</p>
<form method="post" action="/api/app/sign-in"><input type="hidden" name="code_challenge" value="${asked.challenge}"><input type="hidden" name="state" value="${asked.state}">
${proofFields(req, this.options.proof, purposeOf(asked), problem?.message)}
${this.options.proof.ways(req).password ? '<div><button>Sign in</button></div>' : ''}
</form><p class="hint">Only continue if you just came here from the app.</p>`);
  }

  private async decide(req: IncomingMessage, res: ServerResponse, form: URLSearchParams) {
    const asked = read(form);
    if (!asked) return this.ask(req, res, form);
    try {
      await this.options.proof.check(req, proofIn(form), purposeOf(asked));
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      return this.ask(req, res, form, error);
    }
    const code = randomBytes(32).toString('base64url');
    for (const [key, { expires }] of this.codes) if (expires < Date.now()) this.codes.delete(key);
    this.codes.set(hash(code), { challenge: asked.challenge, expires: Date.now() + CODE_MS, passwordMark: this.options.passwordMark() });
    // Any app can say that it opens such addresses. Browsers give this one only to the app with our name, which no other on the phone can have.
    const link = `intent://signed-in?${new URLSearchParams({ code, state: asked.state })}#Intent;scheme=app.swanflowy;package=app.swanflowy;end`;
    page(res, 200, `<h1>You are signed in</h1><p>Go back to the app within two minutes to finish.</p><a class="button" href="${esc(link)}">Open Swanflowy</a>`);
  }

  /** Whether the app that asked is back with its code. */
  redeem(code: unknown, verifier: unknown): boolean {
    const key = hash(textOf(code));
    const found = this.codes.get(key);
    // One try only, right or wrong.
    this.codes.delete(key);
    return found !== undefined && found.expires >= Date.now() && found.passwordMark === this.options.passwordMark() && hash(textOf(verifier)) === found.challenge;
  }
}

interface Asked { challenge: string; state: string }

/** Both end up in a link, so they are nothing but letters and digits. */
function read(params: URLSearchParams): Asked | null {
  const [challenge, state] = [params.get('code_challenge') ?? '', params.get('state') ?? ''];
  return /^[\w-]{43}$/.test(challenge) && /^[\w-]{43}$/.test(state) ? { challenge, state } : null;
}

const purposeOf = (asked: Asked) => `app ${asked.challenge} ${asked.state}`;
