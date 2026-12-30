import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  finishReminder, LOOK_UP_IDS, MIN_PASSWORD, parseDate, readAnswered, readOp, SYNC_VERSION, waitsFor, type AgentList, type BackupStatus, type LookUpId, type Op, type ServerStatus, type Services, type Session, type SessionList,
} from '@swanflowy/core';
import { Agents, isAccess } from './agents.ts';
import { Auth } from './auth.ts';
import type { Backups } from './backups.ts';
import { Calendars } from './calendar.ts';
import { FULL, isFull, type Database } from './db.ts';
import { Desk } from './desk.ts';
import { Files } from './files.ts';
import { Google, type GoogleOptions } from './google.ts';
import { bearerOf, HttpError, isSecure, json, readBody, readJson, textOf } from './http.ts';
import { Keys } from './keys.ts';
import { Links, type LinkOptions } from './links.ts';
import { LookUp } from './lookups.ts';
import { LubeLogger, type LubeLoggerOptions } from './lubelogger.ts';
import { answer } from './mcp.ts';
import { OAuth, type Proof } from './oauth.ts';
import { openApi } from './openapi.ts';
import { Passkeys } from './passkeys.ts';
import { PhoneSignIn } from './phone.ts';
import { Push, type PushOptions } from './push.ts';
import { Static } from './static.ts';
import { readTodoist } from './todoist.ts';
import { runTool, ToolError } from './tools.ts';
import { MAX_AUDIO, transcribe } from './voice.ts';
import { Weather, type WeatherOptions } from './weather.ts';

export interface AppOptions {
  db: Database;
  staticDir: string;
  version: string;
  backups?: Backups;
  /** Believe X-Forwarded-* headers. Only right when every request comes through a proxy. */
  trustProxy: boolean;
  maxUpload: number;
  /** How long a device's "anything new?" request may stay open. */
  waitMs?: number;
  /** The address people use, when it cannot be told from the request. */
  publicUrl?: string;
  /** For tests. */
  todoist?: string;
  links?: LinkOptions;
  weather?: WeatherOptions;
  lubelogger?: LubeLoggerOptions;
  google?: GoogleOptions;
  push?: PushOptions;
}

/** Where the Android app's pages run. They sign in with a token, never with cookies. */
const APP_ORIGINS = new Set(['https://localhost', 'capacitor://localhost']);
const COOKIE = 'swanflowy';
const COOKIE_DAYS = 180;
const MAX_JSON = 32 * 1024 * 1024;
/** Where Google sends the owner back to. They entered that there, so it can't change. */
const GOOGLE_BACK = '/api/google/back';

/** What a request brings to its route. `id` is what the address has in place of the parentheses. */
interface Visit<S> { req: IncomingMessage; res: ServerResponse; url: URL; session: S; id: string }
/** By method and address, as a pattern. What a route returns is sent as JSON; one that has answered by itself returns nothing. */
type Routes<S> = Record<string, (visit: Visit<S>) => unknown>;

/** Has the route for this request answer it, if there is one. */
async function answered<S>(routes: Routes<S>, visit: Omit<Visit<S>, 'id'>): Promise<boolean> {
  const { req, res, url } = visit;
  const asked = `${req.method} ${url.pathname}`;
  for (const [pattern, route] of Object.entries(routes)) {
    const found = asked.match(`^(?:${pattern})$`);
    if (!found) continue;
    const answer = await route({ ...visit, id: found[1] ?? '' });
    if (answer !== undefined) json(req, res, 200, answer);
    return true;
  }
  return false;
}

export function createApp(options: AppOptions): Server {
  const { db } = options;
  const web = new Static(options.staticDir);
  const auth = new Auth(db);
  const agents = new Agents(db);
  const desk = new Desk(db);
  const files = new Files(db.dir);
  const keys = new Keys(db.dir);
  const calendars = new Calendars(db.dir);
  const google = new Google(db.dir, options.google);
  const links = new Links(db, desk, keys, options.links);
  const passkeys = new Passkeys(db);
  const proof: Proof = {
    ways: (req) => ({ passkey: passkeys.isAt(addressAsked(req)), password: !passkeys.only }), challenge: (purpose) => passkeys.challenge(purpose), check: checkOwner,
  };
  const signIns = { proof, isSetUp: () => auth.isSetUp, passwordMark: () => auth.passwordMark };
  const oauth = new OAuth({ agents, ...signIns });
  const phone = new PhoneSignIn(signIns);
  const weather = new Weather(db, desk, options.weather);
  const lubelogger = new LubeLogger(db, desk, options.lubelogger);
  const lookUps = Object.fromEntries(LOOK_UP_IDS.map((id) => [id, new LookUp(db.dir, id)])) as Record<LookUpId, LookUp>;
  const push = new Push(db, auth, options.push);
  const services = (): Services => ({ ...links.settings, weather: weather.settings, lubelogger: lubelogger.settings, ...Object.fromEntries(LOOK_UP_IDS.map((id) => [id, lookUps[id].settings])) });
  let toldAboutProxy = false;

  /** What everybody may ask. A new route belongs in `signedIn`, where it is only for the owner. */
  const open: Routes<Session | null> = {
    // An app sends its edits only to a server with the same or a higher "sync".
    'GET /api/status': ({ req, session }) => ({
      app: 'swanflowy', version: options.version, sync: SYNC_VERSION, setUp: auth.isSetUp, signedIn: session !== null,
      passkey: passkeys.isAt(addressAsked(req)), onlyPasskeys: passkeys.only,
    } satisfies ServerStatus),
    'POST /api/setup': async ({ req, res }) => {
      const body = await readJson(req);
      if (auth.isSetUp) throw new HttpError(409, 'This server already has a password');
      const password = goodPassword(body.password);
      await guard(req, () => auth.checkSetupCode(textOf(body.code)), 'That setup code is not right');
      if (auth.isSetUp) throw new HttpError(409, 'This server already has a password');
      await auth.setPassword(password);
      // The `reset-password` of an older server leaves them.
      passkeys.removeAll();
      return signIn(req, res, body);
    },
    'GET /api/login/challenge': () => ({ challenge: passkeys.challenge('sign-in') }),
    'POST /api/login': async ({ req, res }) => {
      const body = await readJson(req);
      if (!auth.isSetUp) throw new HttpError(409, 'This server has no password yet');
      if (body.verifier === undefined) await checkOwner(req, body, 'sign-in');
      else await guard(req, () => phone.redeem(body.code, body.verifier), 'That took too long. Sign in again.');
      return signIn(req, res, body);
    },
    // Coming from Google, the browser leaves the cookie out. What it brings along instead says that this is the owner.
    [`GET ${GOOGLE_BACK}`]: ({ res, url }) => google.back(res, url.searchParams, (id) => auth.sessions().some((s) => s.id === id)),
  };

  /** What the owner's devices may ask. */
  const signedIn: Routes<Session> = {
    'POST /api/sync': async ({ req, session }) => {
      const body = await readJson(req, MAX_JSON);
      const list = Array.isArray(body.ops) ? body.ops : [];
      const ops: Op[] = [];
      const refused: string[] = [];
      const missing = new Set<string>();
      for (const raw of list as (Op | null)[]) {
        const op = readOp(raw);
        // Only what kind it is and what it is about: the words in it are nobody's business, and the log goes to more places.
        if (!op) console.error(`Did not accept an edit from "${session.name}":`, JSON.stringify(raw, ['t', 'f', 'id', 'op'])?.slice(0, 200));
        if (typeof raw?.op === 'string' && waitsFor(op ?? raw, missing, !op)) refused.push(raw.op);
        else if (op) ops.push(op);
      }
      const cursor = Number.isSafeInteger(body.cursor) ? (body.cursor as number) : 0;
      const epoch = typeof body.epoch === 'string' ? body.epoch : null;
      return db.sync({ epoch, cursor }, ops, refused);
    },
    'GET /api/wait': async ({ res, url }) => {
      const abort = new AbortController();
      res.on('close', () => abort.abort());
      const changed = await db.waitForChange(Number(url.searchParams.get('cursor')), options.waitMs ?? 25_000, abort.signal);
      return abort.signal.aborted ? undefined : { changed };
    },
    'GET /api/backups': () => (options.backups?.status() ?? null) satisfies BackupStatus | null,
    'GET /api/versions/([^/]+)': ({ id }) => db.versions(id),
    'GET /api/reminders': () => db.reminders(),
    'POST /api/reminders': async ({ req }) => {
      const body = await readJson(req, 100_000);
      for (const d of readAnswered(body.done)) desk.edit((o) => finishReminder(o, d, parseDate(d.now), d.time));
      return db.reminders();
    },
    'GET /api/push': ({ session }) => push.status(session.id),
    'POST /api/push': async ({ req, session }) => push.add(session.id, await readJson(req, 10_000)),
    '(?:GET|HEAD) /api/files/([0-9a-f]{64})': ({ req, res, id }) => files.send(req, res, id),
    'PUT /api/files/([0-9a-f]{64})': ({ req, res, id }) => files.receive(req, res, id, options.maxUpload),

    'POST /api/logout': ({ req, res, session }) => {
      auth.endSession(session.id);
      res.setHeader('Set-Cookie', cookie(req, '', 0));
      return {};
    },
    'GET /api/sessions': ({ session }) => auth.sessions().map((s) => ({ ...s, current: s.id === session.id })) satisfies SessionList,
    'DELETE /api/sessions/([0-9a-f]+)': ({ id }) => {
      auth.endSession(id);
      return {};
    },
    'POST /api/password': async ({ req, session }) => {
      const body = await readJson(req);
      const password = goodPassword(body.password);
      await checkOwner(req, { password: body.current, passkey: body.passkey }, confirming(session), 403);
      await auth.setPassword(password);
      auth.endOtherSessions(session.id);
      if (body.keepAgents !== true) agents.removeAll();
      return {};
    },
    'GET /api/passkeys': () => passkeys.list(),
    'GET /api/passkeys/challenge': ({ session }) => ({ challenge: passkeys.challenge(confirming(session)) }),
    'POST /api/passkeys/new': async ({ req, session }) => {
      await checkOwner(req, await readJson(req), confirming(session), 403);
      return passkeys.invite(addressAsked(req), `add ${session.id}`);
    },
    'POST /api/passkeys': async ({ req, res, session }) => {
      const body = await readJson(req, 20_000);
      return json(req, res, 201, passkeys.add(textOf(body.name), body.passkey, addressAsked(req), `add ${session.id}`));
    },
    'POST /api/passkeys/only': async ({ req, session }) => {
      const { only, passkey = null } = await readJson(req);
      if (typeof only !== 'boolean') throw new HttpError(400, 'Say whether only passkeys are allowed');
      if (only && !passkeys.hasWorked()) throw new HttpError(409, 'Sign in with a passkey once first');
      await checkOwner(req, { passkey }, confirming(session), 403);
      passkeys.setOnly(only);
      return passkeys.list();
    },
    'DELETE /api/passkeys/([\\w-]+)': ({ id }) => passkeys.remove(id),

    'GET /api/agents': () => ({ agents: agents.list(), log: desk.log(), runs: desk.runs() }) satisfies AgentList,
    'POST /api/agents': async ({ req, res }) => {
      const body = await readJson(req);
      if (!isAccess(body.access)) throw new HttpError(400, 'Choose what it may do');
      return json(req, res, 201, agents.create(textOf(body.name), body.access));
    },
    'POST /api/agents/([0-9a-f]{16})': async ({ req, id }) => {
      const body = await readJson(req);
      if (body.access !== undefined && !isAccess(body.access)) throw new HttpError(400, 'Choose what it may do');
      if (body.access !== undefined) agents.setAccess(id, body.access);
      if (typeof body.journal === 'boolean') agents.showJournal(id, body.journal);
      return {};
    },
    'DELETE /api/agents/([0-9a-f]{16})': ({ id }) => {
      agents.remove(id);
      return {};
    },
    'POST /api/agents/undo': async ({ req }) => {
      const { agent, from, to } = await readJson(req);
      if (typeof agent !== 'string' || !Number.isInteger(from) || !Number.isInteger(to)) throw new HttpError(400, 'Say what to undo');
      return { undone: desk.undoRun({ agent, from: from as number, to: to as number }) };
    },
    'POST /api/agents/log/(\\d+)/undo': ({ id }) => {
      const problem = desk.undo(Number(id));
      if (problem) throw new HttpError(409, problem);
      return {};
    },

    'GET /api/voice': () => keys.settings,
    'POST /api/voice': async ({ req }) => {
      keys.change(await readJson(req));
      links.again();
      return keys.settings;
    },
    'POST /api/transcribe': async ({ req }) => ({ text: await transcribe(keys, await readBody(req, MAX_AUDIO), req.headers['content-type'] ?? '') }),
    'GET /api/services': services,
    'POST /api/services': async ({ req }) => {
      const body = await readJson(req);
      if (body.titles !== undefined || body.tags !== undefined) links.change(body);
      if (body.weather !== undefined) weather.change(body.weather);
      if (body.lubelogger !== undefined) await lubelogger.change(body.lubelogger);
      for (const id of LOOK_UP_IDS) if (body[id] !== undefined) await lookUps[id].change(body[id]);
      return services();
    },
    'GET /api/services/places': ({ url }) => weather.places(url.searchParams.get('name') ?? ''),
    'GET /api/services/documents': ({ url }) => {
      const id = url.searchParams.get('in') ?? 'paperless';
      if (!Object.hasOwn(lookUps, id)) throw new HttpError(400, 'Nothing can be looked up there');
      return lookUps[id as LookUpId].find(url.searchParams.get('q') ?? '');
    },
    'GET /api/calendars': () => calendars.list,
    'POST /api/calendars': async ({ req }) => calendars.change(await readJson(req)),
    'GET /api/appointments': async ({ url }) => {
      const [from, to] = [url.searchParams.get('from') ?? '', url.searchParams.get('to') ?? ''];
      return google.addTo(await calendars.appointments(from, to), from, to, (uid) => calendars.has(uid));
    },
    'GET /api/google': ({ req }) => google.settings(addressAsked(req) + GOOGLE_BACK),
    'POST /api/google': async ({ req, session }) => google.start(await readJson(req), addressAsked(req) + GOOGLE_BACK, session.id),
    'DELETE /api/google': async ({ req }) => {
      await google.disconnect();
      return google.settings(addressAsked(req) + GOOGLE_BACK);
    },
    'POST /api/google/events': async ({ req }) => {
      await google.addEvent(await readJson(req));
      return { ok: true };
    },
    'GET /api/contacts': () => google.contacts(),
    'POST /api/import/todoist': async ({ req }) => readTodoist(textOf((await readJson(req)).token).trim(), options.todoist),
  };

  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      if (res.headersSent) return res.destroy();
      if (error instanceof HttpError) return json(req, res, error.status, { error: error.message }, error.headers);
      // Without what is behind the "?": that can be what somebody looked for, or the code of a sign-in.
      const asked = `${req.method} ${req.url?.split('?')[0]}`;
      if (isFull(error)) {
        console.error(`${asked} failed: the disk is full. Make room where ${db.dir} is.`);
        return json(req, res, 507, { error: FULL });
      }
      console.error(`${asked} failed:`, error);
      json(req, res, 500, { error: 'Something went wrong on the server. Its log has the details.' });
    });
  });
  // Slow uploads over a phone connection are fine; the default would cut them off after 5 minutes.
  server.requestTimeout = 60 * 60 * 1000;
  for (const [job, what] of [[links, 'Looking up links'], [weather, 'Looking up the weather'], [lubelogger, 'Handing on fill-ups'], [push, 'Sending reminders']] as const) {
    server.on('listening', () => void job.run().catch((error: unknown) => console.error(`${what} stopped:`, error)));
    server.on('close', () => job.stop());
  }
  return server;

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = URL.parse(req.url ?? '/', 'http://x');
    if (!url) throw new HttpError(400, 'Bad address');
    const path = url.pathname;
    const method = req.method ?? 'GET';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (path === '/healthz') return json(req, res, 200, { ok: true });
    if (path === '/mcp' || path.startsWith('/api/v1/')) return handleAgent(req, res, method, path);
    if (await oauth.handle(req, res, method, url, publicAddress(req))) return;
    if (await phone.handle(req, res, method, url, addressAsked(req))) return;
    if (!path.startsWith('/api/')) return web.send(req, res, path);

    res.setHeader('Cache-Control', 'no-store');
    const origin = req.headers.origin;
    const fromApp = origin !== undefined && APP_ORIGINS.has(origin);
    res.setHeader('Vary', 'Origin, Accept-Encoding');
    if (fromApp) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      if (method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, DELETE',
          'Access-Control-Allow-Headers': 'authorization, content-type, x-swanflowy',
          'Access-Control-Max-Age': '86400',
        }).end();
        return;
      }
    }
    // Other websites cannot add this header to a request, so they cannot act with the browser's cookie.
    if (method !== 'GET' && method !== 'HEAD' && req.headers['x-swanflowy'] === undefined) {
      throw new HttpError(403, 'Missing X-Swanflowy header');
    }
    const session = auth.session(tokenOf(req));

    if (await answered(open, { req, res, url, session })) return;
    if (!session) throw new HttpError(401, 'Not signed in');
    auth.sawOwner(addressOf(req));
    if (!await answered(signedIn, { req, res, url, session })) throw new HttpError(404, 'Not found');
  }

  /** Programs that work with the outline. They always bring their own token; a browser's cookie does not count. */
  async function handleAgent(req: IncomingMessage, res: ServerResponse, method: string, path: string): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    const address = publicAddress(req);
    const whoAsks = () => agents.find(bearerOf(req) ?? (typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'] : undefined));
    if (method === 'GET' && path === '/api/v1/openapi.json') return json(req, res, 200, openApi(address, options.version, whoAsks()));
    const lent = path.match(/^\/api\/v1\/files\/([\w-]+)$/)?.[1];
    if (lent && method === 'GET') {
      const { hash, name } = files.collect(lent);
      return files.send(req, res, hash, name);
    }
    // Another website has no business here. Some programs on a computer send an origin of their own, such as "vscode-file://…".
    const { origin } = req.headers;
    if (origin !== undefined && /^(https?:|null$)/i.test(origin) && origin !== address) throw new HttpError(403, 'Requests from other websites are not allowed');
    const agent = whoAsks();
    if (!agent) {
      const invalid = req.headers.authorization === undefined ? '' : 'error="invalid_token", ';
      throw new HttpError(401, 'A valid key is needed. Create one in Swanflowy under Settings, Agents.', {
        'WWW-Authenticate': `Bearer ${invalid}resource_metadata="${address}/.well-known/oauth-protected-resource/mcp"`,
      });
    }
    if (method !== 'POST') throw new HttpError(405, 'Use POST', { Allow: 'POST' });
    const ctx = { desk, files, agent, address, agentNow: () => agents.list().find((a) => a.id === agent.id) };
    const body = await readJson(req, 2 * 1024 * 1024, '{}');
    if (path === '/mcp') {
      const { status, body: reply } = answer(body, req.headers, ctx, options.version);
      if (reply === undefined) return void res.writeHead(status).end();
      return json(req, res, status, reply);
    }
    try {
      const { text, data, file } = runTool(path.slice('/api/v1/'.length), body, ctx);
      if (file) return await files.send(req, res, file.hash, file.name);
      return json(req, res, 200, { ...data, text: 'text' in data ? data.text : text });
    } catch (error) {
      if (error instanceof ToolError) throw new HttpError(error.status, error.message);
      throw error;
    }
  }

  // ---- signing in -------------------------------------------------------------

  async function guard(req: IncomingMessage, check: () => Promise<boolean> | boolean, message: string, status = 401) {
    const result = await auth.attempt(addressOf(req), check);
    if (result === true) return;
    if (result === false) throw new HttpError(status, message);
    throw new HttpError(429, `Too many tries. Wait ${result.wait} seconds.`, { 'Retry-After': String(result.wait) });
  }

  /** The one place that decides who is the owner: with a passkey that answered a challenge for this purpose, or with the password. */
  async function checkOwner(req: IncomingMessage, given: { password?: unknown; passkey?: unknown }, purpose: string, status = 401) {
    if (given.passkey !== undefined) return guard(req, () => passkeys.check(given.passkey, purpose), 'That passkey did not work. It may be for another address, or removed here.', status);
    if (passkeys.only) throw new HttpError(403, 'Only passkeys are allowed. In the Android app, that needs the newest version of it.');
    await guard(req, () => auth.checkPassword(textOf(given.password).slice(0, 1000)), 'Wrong password', status);
  }

  /** What a passkey is asked for in place of the password by somebody who is signed in. */
  function confirming(session: Session): string {
    return `confirm ${session.id}`;
  }

  function signIn(req: IncomingMessage, res: ServerResponse, body: Record<string, unknown>) {
    const token = auth.createSession(textOf(body.device));
    if (body.token === true) return json(req, res, 200, { token });
    res.setHeader('Set-Cookie', cookie(req, token, COOKIE_DAYS));
    return json(req, res, 200, {});
  }

  function goodPassword(value: unknown): string {
    if (typeof value !== 'string' || value.length < MIN_PASSWORD) throw new HttpError(400, `Use at least ${MIN_PASSWORD} characters`);
    if (value.length > 1000) throw new HttpError(400, 'That password is too long');
    return value;
  }

  function tokenOf(req: IncomingMessage): string | undefined {
    return bearerOf(req) ?? req.headers.cookie?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`))?.[1];
  }

  function cookie(req: IncomingMessage, value: string, days: number): string {
    // Read regardless of trustProxy: a forged value could only make the cookie stricter.
    const secure = isSecure(req) ? '; Secure' : '';
    return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${days * 86400}${secure}`;
  }

  /** The address for links and for signing in agents. */
  function publicAddress(req: IncomingMessage): string {
    return options.publicUrl ?? addressAsked(req);
  }

  /**
   * The address this request came to. The headers can be made up, but only by whoever gets the answer. A passkey keeps the
   * address that its maker's browser signed, and what it signs later is compared with that one.
   */
  function addressAsked(req: IncomingMessage): string {
    return URL.parse(`${isSecure(req) ? 'https' : 'http'}://${req.headers.host}`)?.origin ?? 'http://localhost';
  }

  function addressOf(req: IncomingMessage): string {
    if (!options.trustProxy && !toldAboutProxy && req.headers['x-forwarded-for'] !== undefined) {
      toldAboutProxy = true;
      console.error('Requests come through a reverse proxy, but TRUST_PROXY is not set. All visitors look the same now, so one who guesses passwords can keep you out too.');
    }
    // The last entry is the one our own proxy added; earlier ones can be made up by the sender.
    const forwarded = options.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim() : '';
    return forwarded || (req.socket.remoteAddress ?? '');
  }
}
