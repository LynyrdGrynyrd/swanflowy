import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  finishReminder, MIN_PASSWORD, parseDate, readAnswered, readOp, SYNC_VERSION, waitsFor, type AgentList, type BackupStatus, type Op, type ServerStatus, type Services, type Session, type SessionList,
} from '@swanflowy/core';
import { Agents, isAccess } from './agents.ts';
import { Auth } from './auth.ts';
import type { Backups } from './backups.ts';
import { Calendars } from './calendar.ts';
import type { Database } from './db.ts';
import { Desk } from './desk.ts';
import { Files } from './files.ts';
import { bearerOf, HttpError, isSecure, json, readBody, readJson, takesGzip } from './http.ts';
import { Links, type LinkOptions } from './links.ts';
import { LubeLogger, type LubeLoggerOptions } from './lubelogger.ts';
import { answer } from './mcp.ts';
import { OAuth, type Proof } from './oauth.ts';
import { openApi } from './openapi.ts';
import { Passkeys } from './passkeys.ts';
import { PhoneSignIn } from './phone.ts';
import { readTodoist } from './todoist.ts';
import { runTool, ToolError } from './tools.ts';
import { MAX_AUDIO, Voice } from './voice.ts';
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
}

/** Where the Android app's pages run. They sign in with a token, never with cookies. */
const APP_ORIGINS = new Set(['https://localhost', 'capacitor://localhost']);
const COOKIE = 'swanflowy';
const COOKIE_DAYS = 180;
const MAX_JSON = 32 * 1024 * 1024;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

const CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data:", "media-src 'self' blob:", "font-src 'self'",
  "connect-src 'self'", "manifest-src 'self'", "worker-src 'self'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

export function createApp(options: AppOptions): Server {
  const { db } = options;
  const auth = new Auth(db);
  const agents = new Agents(db);
  const desk = new Desk(db);
  const files = new Files(db.dir);
  const voice = new Voice(db.dir);
  const calendars = new Calendars(db.dir);
  const links = new Links(db, desk, voice, options.links);
  const passkeys = new Passkeys(db);
  const proof: Proof = {
    ways: (req) => ({ passkey: passkeys.isAt(addressAsked(req)), password: !passkeys.only }), challenge: (purpose) => passkeys.challenge(purpose), check: checkOwner,
  };
  const signIns = { proof, isSetUp: () => auth.isSetUp, passwordMark: () => auth.passwordMark };
  const oauth = new OAuth({ agents, ...signIns });
  const phone = new PhoneSignIn(signIns);
  const weather = new Weather(db, desk, options.weather);
  const lubelogger = new LubeLogger(db, desk, options.lubelogger);
  const services = (): Services => ({ ...links.settings, weather: weather.settings, lubelogger: lubelogger.settings });
  let toldAboutProxy = false;
  const statics = new Map<string, { mtime: number; body: Buffer; zipped: Buffer | null; etag: string }>();

  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      if (res.headersSent) return res.destroy();
      if (error instanceof HttpError) return json(req, res, error.status, { error: error.message }, error.headers);
      console.error(`${req.method} ${req.url} failed:`, error);
      json(req, res, 500, { error: 'Something went wrong on the server. Its log has the details.' });
    });
  });
  // Slow uploads over a phone connection are fine; the default would cut them off after 5 minutes.
  server.requestTimeout = 60 * 60 * 1000;
  server.on('listening', () => void links.run().catch((error: unknown) => console.error('Looking up links stopped:', error)));
  server.on('close', () => links.stop());
  server.on('listening', () => void weather.run().catch((error: unknown) => console.error('Looking up the weather stopped:', error)));
  server.on('close', () => weather.stop());
  server.on('listening', () => void lubelogger.run().catch((error: unknown) => console.error('Handing on fill-ups stopped:', error)));
  server.on('close', () => lubelogger.stop());
  return server;

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname;
    const method = req.method ?? 'GET';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (path === '/healthz') return json(req, res, 200, { ok: true });
    if (path === '/mcp' || path.startsWith('/api/v1/')) return handleAgent(req, res, method, path);
    if (await oauth.handle(req, res, method, url, publicAddress(req))) return;
    if (await phone.handle(req, res, method, url, addressAsked(req))) return;
    if (!path.startsWith('/api/')) return serveStatic(req, res, path);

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

    switch (`${method} ${path}`) {
      case 'GET /api/status':
        // An app sends its edits only to a server with the same or a higher "sync".
        return json(req, res, 200, {
          app: 'swanflowy', version: options.version, sync: SYNC_VERSION, setUp: auth.isSetUp, signedIn: session !== null,
          passkey: passkeys.isAt(addressAsked(req)), onlyPasskeys: passkeys.only,
        } satisfies ServerStatus);
      case 'POST /api/setup': {
        const body = await readJson(req, 10_000);
        if (auth.isSetUp) throw new HttpError(409, 'This server already has a password');
        const password = goodPassword(body.password);
        await guard(req, () => auth.checkSetupCode(String(body.code ?? '')), 'That setup code is not right');
        if (auth.isSetUp) throw new HttpError(409, 'This server already has a password');
        await auth.setPassword(password);
        // The `reset-password` of an older server leaves them.
        passkeys.removeAll();
        return signIn(req, res, body);
      }
      case 'GET /api/login/challenge':
        return json(req, res, 200, { challenge: passkeys.challenge('sign-in') });
      case 'POST /api/login': {
        const body = await readJson(req, 10_000);
        if (!auth.isSetUp) throw new HttpError(409, 'This server has no password yet');
        if (body.verifier === undefined) await checkOwner(req, body, 'sign-in');
        else await guard(req, () => phone.redeem(body.code, body.verifier), 'That took too long. Sign in again.');
        return signIn(req, res, body);
      }
    }

    if (!session) throw new HttpError(401, 'Not signed in');
    auth.sawOwner(addressOf(req));
    return handleSignedIn(req, res, method, path, url, session);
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
    const ctx = { desk, files, agent, address };
    const body = await readJson(req, 2 * 1024 * 1024);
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

  async function handleSignedIn(
    req: IncomingMessage, res: ServerResponse, method: string, path: string, url: URL, session: Session,
  ): Promise<void> {
    switch (`${method} ${path}`) {
      case 'POST /api/sync': {
        const body = await readJson(req, MAX_JSON);
        const list = Array.isArray(body.ops) ? body.ops : [];
        const ops: Op[] = [];
        const refused: string[] = [];
        const missing = new Set<string>();
        for (const raw of list as (Op | null)[]) {
          const op = readOp(raw);
          if (!op) console.error(`Did not accept an edit from "${session.name}":`, JSON.stringify(raw)?.slice(0, 2000));
          if (typeof raw?.op === 'string' && waitsFor(op ?? raw, missing, !op)) refused.push(raw.op);
          else if (op) ops.push(op);
        }
        const cursor = Number.isSafeInteger(body.cursor) ? (body.cursor as number) : 0;
        const epoch = typeof body.epoch === 'string' ? body.epoch : null;
        return json(req, res, 200, db.sync({ epoch, cursor }, ops, refused));
      }
      case 'GET /api/wait': {
        const abort = new AbortController();
        res.on('close', () => abort.abort());
        const changed = await db.waitForChange(Number(url.searchParams.get('cursor')), options.waitMs ?? 25_000, abort.signal);
        if (!abort.signal.aborted) json(req, res, 200, { changed });
        return;
      }
      case 'GET /api/backups':
        return json(req, res, 200, (options.backups?.status() ?? null) satisfies BackupStatus | null);
      case 'GET /api/reminders':
        return json(req, res, 200, db.reminders());
      case 'POST /api/reminders': {
        const body = await readJson(req, 100_000);
        for (const d of readAnswered(body.done)) desk.edit((o) => finishReminder(o, d, parseDate(d.now), d.time));
        return json(req, res, 200, db.reminders());
      }
      case 'POST /api/logout':
        auth.endSession(session.id);
        res.setHeader('Set-Cookie', cookie(req, '', 0));
        return json(req, res, 200, {});
      case 'POST /api/password': {
        const body = await readJson(req, 10_000);
        const password = goodPassword(body.password);
        await checkOwner(req, { password: body.current, passkey: body.passkey }, confirming(session), 403);
        await auth.setPassword(password);
        auth.endOtherSessions(session.id);
        if (body.keepAgents !== true) agents.removeAll();
        return json(req, res, 200, {});
      }
      case 'GET /api/passkeys':
        return json(req, res, 200, passkeys.list());
      case 'GET /api/passkeys/challenge':
        return json(req, res, 200, { challenge: passkeys.challenge(confirming(session)) });
      case 'POST /api/passkeys/new':
        await checkOwner(req, await readJson(req, 10_000), confirming(session), 403);
        return json(req, res, 200, passkeys.invite(addressAsked(req), `add ${session.id}`));
      case 'POST /api/passkeys': {
        const body = await readJson(req, 20_000);
        return json(req, res, 201, passkeys.add(String(body.name ?? ''), body.passkey, addressAsked(req), `add ${session.id}`));
      }
      case 'POST /api/passkeys/only': {
        const { only, passkey = null } = await readJson(req, 10_000);
        if (typeof only !== 'boolean') throw new HttpError(400, 'Say whether only passkeys are allowed');
        if (only && !passkeys.hasWorked()) throw new HttpError(409, 'Sign in with a passkey once first');
        await checkOwner(req, { passkey }, confirming(session), 403);
        passkeys.setOnly(only);
        return json(req, res, 200, passkeys.list());
      }
      case 'GET /api/voice':
        return json(req, res, 200, voice.settings);
      case 'POST /api/voice':
        voice.change(await readJson(req, 10_000));
        links.again();
        return json(req, res, 200, voice.settings);
      case 'GET /api/services':
        return json(req, res, 200, services());
      case 'POST /api/services': {
        const body = await readJson(req, 10_000);
        if (body.titles !== undefined || body.tags !== undefined) links.change(body);
        if (body.weather !== undefined) weather.change(body.weather);
        if (body.lubelogger !== undefined) await lubelogger.change(body.lubelogger);
        return json(req, res, 200, services());
      }
      case 'GET /api/services/places':
        return json(req, res, 200, await weather.places(url.searchParams.get('name') ?? ''));
      case 'GET /api/calendars':
        return json(req, res, 200, calendars.list);
      case 'POST /api/calendars':
        return json(req, res, 200, await calendars.change(await readJson(req, 10_000)));
      case 'GET /api/appointments':
        return json(req, res, 200, await calendars.appointments(url.searchParams.get('from') ?? '', url.searchParams.get('to') ?? ''));
      case 'POST /api/transcribe':
        return json(req, res, 200, { text: await voice.transcribe(await readBody(req, MAX_AUDIO), req.headers['content-type'] ?? '') });
      case 'POST /api/import/todoist':
        return json(req, res, 200, await readTodoist(String((await readJson(req, 10_000)).token ?? '').trim(), options.todoist));
      case 'GET /api/sessions':
        return json(req, res, 200, auth.sessions().map((s) => ({ ...s, current: s.id === session.id })) satisfies SessionList);
    }
    if (path === '/api/agents') {
      if (method === 'GET') return json(req, res, 200, { agents: agents.list(), log: desk.log(), runs: desk.runs() } satisfies AgentList);
      if (method === 'POST') {
        const body = await readJson(req, 10_000);
        if (!isAccess(body.access)) throw new HttpError(400, 'Choose what it may do');
        return json(req, res, 201, agents.create(String(body.name ?? ''), body.access));
      }
    }
    if (path === '/api/agents/undo' && method === 'POST') {
      const { agent, from, to } = await readJson(req, 10_000);
      if (typeof agent !== 'string' || !Number.isInteger(from) || !Number.isInteger(to)) throw new HttpError(400, 'Say what to undo');
      return json(req, res, 200, { undone: desk.undoRun({ agent, from: from as number, to: to as number }) });
    }
    const agent = path.match(/^\/api\/agents\/([0-9a-f]{16})$/)?.[1];
    if (agent && method === 'POST') {
      const body = await readJson(req, 10_000);
      if (body.access !== undefined && !isAccess(body.access)) throw new HttpError(400, 'Choose what it may do');
      if (body.access !== undefined) agents.setAccess(agent, body.access);
      if (typeof body.journal === 'boolean') agents.showJournal(agent, body.journal);
      return json(req, res, 200, {});
    }
    if (agent && method === 'DELETE') {
      agents.remove(agent);
      return json(req, res, 200, {});
    }
    const logged = path.match(/^\/api\/agents\/log\/(\d+)\/undo$/)?.[1];
    if (logged && method === 'POST') {
      if (!desk.undo(Number(logged))) throw new HttpError(409, 'That was undone already');
      return json(req, res, 200, {});
    }
    const ended = path.match(/^\/api\/sessions\/([0-9a-f]+)$/);
    if (ended && method === 'DELETE') {
      auth.endSession(ended[1]!);
      return json(req, res, 200, {});
    }
    const passkey = path.match(/^\/api\/passkeys\/([\w-]+)$/)?.[1];
    if (passkey && method === 'DELETE') return json(req, res, 200, passkeys.remove(passkey));
    const bullet = path.match(/^\/api\/versions\/([^/]+)$/)?.[1];
    if (bullet && method === 'GET') return json(req, res, 200, db.versions(bullet));
    const file = path.match(/^\/api\/files\/([0-9a-f]{64})$/);
    if (file) {
      if (method === 'GET' || method === 'HEAD') return files.send(req, res, file[1]!);
      if (method === 'PUT') return files.receive(req, res, file[1]!, options.maxUpload);
    }
    throw new HttpError(404, 'Not found');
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
    await guard(req, () => auth.checkPassword(String(given.password ?? '').slice(0, 1000)), 'Wrong password', status);
  }

  /** What a passkey is asked for in place of the password by somebody who is signed in. */
  function confirming(session: Session): string {
    return `confirm ${session.id}`;
  }

  function signIn(req: IncomingMessage, res: ServerResponse, body: Record<string, unknown>) {
    const token = auth.createSession(String(body.device ?? ''));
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

  // ---- plumbing -------------------------------------------------------------------

  function serveStatic(req: IncomingMessage, res: ServerResponse, path: string) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Not allowed');
    let wanted: string;
    try {
      wanted = decodeURIComponent(path);
    } catch {
      throw new HttpError(400, 'Bad address');
    }
    let file = normalize(join(options.staticDir, wanted));
    if (!file.startsWith(options.staticDir + sep) || wanted.includes('\0') || !existsSync(file) || !statSync(file).isFile()) {
      if (extname(wanted)) throw new HttpError(404, 'Not found');
      file = join(options.staticDir, 'index.html');
      if (!existsSync(file)) throw new HttpError(503, 'The web app has not been built. Run: npm run build');
    }
    const mtime = statSync(file).mtimeMs;
    let hit = statics.get(file);
    if (!hit || hit.mtime !== mtime) {
      const body = readFileSync(file);
      const type = TYPES[extname(file)] ?? '';
      hit = {
        mtime, body, zipped: /text|javascript|json|svg/.test(type) ? gzipSync(body) : null,
        etag: `"${createHash('sha256').update(body).digest('base64url').slice(0, 20)}"`,
      };
      statics.set(file, hit);
    }
    const zip = hit.zipped !== null && takesGzip(req);
    const headers: Record<string, string | number> = {
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': wanted.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'Content-Security-Policy': CSP, 'X-Frame-Options': 'DENY', 'Cross-Origin-Opener-Policy': 'same-origin',
      ETag: hit.etag, Vary: 'Accept-Encoding',
    };
    if (req.headers['if-none-match'] === hit.etag) return void res.writeHead(304, headers).end();
    const body = zip ? hit.zipped! : hit.body;
    res.writeHead(200, { ...headers, 'Content-Length': body.length, ...(zip ? { 'Content-Encoding': 'gzip' } : {}) });
    res.end(req.method === 'HEAD' ? undefined : body);
  }
}
