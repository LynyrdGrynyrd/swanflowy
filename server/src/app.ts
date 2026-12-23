import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { gzipSync } from 'node:zlib';
import type { Op } from '@swanflowy/core';
import { Auth, MIN_PASSWORD, type Session } from './auth.ts';
import type { Database } from './db.ts';
import { readOp } from './validate.ts';

export interface AppOptions {
  db: Database;
  staticDir: string;
  version: string;
  /** Believe X-Forwarded-* headers. Only right when every request comes through a proxy. */
  trustProxy: boolean;
  maxUpload: number;
  /** How long a device's "anything new?" request may stay open. */
  waitMs?: number;
}

class HttpError extends Error {
  readonly status: number;
  readonly headers: Record<string, string>;
  constructor(status: number, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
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
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data:", "font-src 'self'",
  "connect-src 'self'", "manifest-src 'self'", "worker-src 'self'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

export function createApp(options: AppOptions): Server {
  const { db, maxUpload } = options;
  const auth = new Auth(db);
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
  return server;

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname;
    const method = req.method ?? 'GET';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (path === '/healthz') return json(req, res, 200, { ok: true });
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
        return json(req, res, 200, { app: 'swanflowy', version: options.version, setUp: auth.isSetUp, signedIn: session !== null });
      case 'POST /api/setup': {
        const body = await readJson(req, 10_000);
        if (auth.isSetUp) throw new HttpError(409, 'This server already has a password');
        const password = goodPassword(body.password);
        await guard(req, () => auth.checkSetupCode(String(body.code ?? '')), 'That setup code is not right');
        if (auth.isSetUp) throw new HttpError(409, 'This server already has a password');
        await auth.setPassword(password);
        return signIn(req, res, body);
      }
      case 'POST /api/login': {
        const body = await readJson(req, 10_000);
        if (!auth.isSetUp) throw new HttpError(409, 'This server has no password yet');
        await guard(req, () => auth.checkPassword(String(body.password ?? '').slice(0, 1000)), 'Wrong password');
        return signIn(req, res, body);
      }
    }

    if (!session) throw new HttpError(401, 'Not signed in');
    return handleSignedIn(req, res, method, path, url, session);
  }

  async function handleSignedIn(
    req: IncomingMessage, res: ServerResponse, method: string, path: string, url: URL, session: Session,
  ): Promise<void> {
    switch (`${method} ${path}`) {
      case 'POST /api/sync': {
        const body = await readJson(req, MAX_JSON);
        const list = Array.isArray(body.ops) ? body.ops : [];
        const ops: Op[] = [];
        const ignored: string[] = [];
        for (const raw of list as { op?: unknown }[]) {
          const op = readOp(raw);
          if (op) ops.push(op);
          else {
            // Confirm it anyway, or it would block that device's queue for ever. The log keeps the content.
            console.error(`Ignored an invalid edit from "${session.name}":`, JSON.stringify(raw)?.slice(0, 2000));
            if (typeof raw?.op === 'string') ignored.push(raw.op);
          }
        }
        const cursor = Number.isSafeInteger(body.cursor) ? (body.cursor as number) : 0;
        const epoch = typeof body.epoch === 'string' ? body.epoch : null;
        return json(req, res, 200, db.sync({ epoch, cursor }, ops, ignored));
      }
      case 'GET /api/wait': {
        const abort = new AbortController();
        res.on('close', () => abort.abort());
        const changed = await db.waitForChange(Number(url.searchParams.get('cursor')), options.waitMs ?? 25_000, abort.signal);
        if (!abort.signal.aborted) json(req, res, 200, { changed });
        return;
      }
      case 'GET /api/reminders':
        return json(req, res, 200, db.reminders());
      case 'POST /api/logout':
        auth.endSession(session.id);
        res.setHeader('Set-Cookie', cookie(req, '', 0));
        return json(req, res, 200, {});
      case 'POST /api/password': {
        const body = await readJson(req, 10_000);
        const password = goodPassword(body.password);
        await guard(req, () => auth.checkPassword(String(body.current ?? '').slice(0, 1000)), 'Wrong password', 403);
        await auth.setPassword(password);
        auth.endOtherSessions(session.id);
        return json(req, res, 200, {});
      }
      case 'GET /api/sessions':
        return json(req, res, 200, auth.sessions().map((s) => ({ ...s, current: s.id === session.id })));
    }
    const ended = path.match(/^\/api\/sessions\/([0-9a-f]+)$/);
    if (ended && method === 'DELETE') {
      auth.endSession(ended[1]!);
      return json(req, res, 200, {});
    }
    const file = path.match(/^\/api\/files\/([0-9a-f]{64})$/);
    if (file) {
      if (method === 'GET' || method === 'HEAD') return sendFile(req, res, file[1]!);
      if (method === 'PUT') return receiveFile(req, res, file[1]!);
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
    const bearer = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    return bearer ?? req.headers.cookie?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`))?.[1];
  }

  function cookie(req: IncomingMessage, value: string, days: number): string {
    // Read regardless of trustProxy: a forged value could only make the cookie stricter.
    const secure = String(req.headers['x-forwarded-proto'] ?? '').startsWith('https') ? '; Secure' : '';
    return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${days * 86400}${secure}`;
  }

  function addressOf(req: IncomingMessage): string {
    // The last entry is the one our own proxy added; earlier ones can be made up by the sender.
    const forwarded = options.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim() : '';
    return forwarded || (req.socket.remoteAddress ?? '');
  }

  // ---- attachments --------------------------------------------------------------

  function filePath(hash: string): string {
    return join(db.dir, 'files', hash.slice(0, 2), hash);
  }

  async function sendFile(req: IncomingMessage, res: ServerResponse, hash: string) {
    const path = filePath(hash);
    if (!existsSync(path)) throw new HttpError(404, 'This file is not on the server');
    // Always a plain download: an uploaded web page must never run as part of this site.
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream', 'Content-Length': statSync(path).size, 'Content-Disposition': 'attachment',
      'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'private, max-age=31536000, immutable',
    });
    if (req.method === 'HEAD') return void res.end();
    await pipeline(createReadStream(path), res).catch(() => res.destroy());
  }

  async function receiveFile(req: IncomingMessage, res: ServerResponse, hash: string) {
    const path = filePath(hash);
    if (existsSync(path)) {
      req.resume();
      return json(req, res, 200, {});
    }
    const tooBig = new HttpError(413, `Files can be up to ${Math.floor(maxUpload / 1024 / 1024)} MB`, { Connection: 'close' });
    if (Number(req.headers['content-length'] ?? 0) > maxUpload) throw tooBig;
    const partial = join(db.dir, 'files', `${randomUUID()}.partial`);
    const digest = createHash('sha256');
    let size = 0;
    const measure = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        digest.update(chunk);
        done(size > maxUpload ? tooBig : null, chunk);
      },
    });
    try {
      await pipeline(req, measure, createWriteStream(partial));
      if (digest.digest('hex') !== hash) throw new HttpError(400, 'The file was damaged on the way');
      mkdirSync(dirname(path), { recursive: true });
      renameSync(partial, path);
    } finally {
      rmSync(partial, { force: true });
    }
    return json(req, res, 201, {});
  }

  // ---- plumbing -------------------------------------------------------------------

  async function readJson(req: IncomingMessage, limit: number): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > limit) throw new HttpError(413, 'Request is too large', { Connection: 'close' });
      chunks.push(chunk);
    }
    try {
      const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (typeof value === 'object' && value !== null) return value as Record<string, unknown>;
    } catch { /* reported below */ }
    throw new HttpError(400, 'Expected JSON');
  }

  function json(req: IncomingMessage, res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}) {
    let body = Buffer.from(JSON.stringify(value));
    const zip = body.length > 2000 && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
    if (zip) body = gzipSync(body, { level: 4 });
    res.writeHead(status, {
      'Content-Type': 'application/json', 'Content-Length': body.length, ...(zip ? { 'Content-Encoding': 'gzip' } : {}), ...headers,
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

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
    const zip = hit.zipped !== null && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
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
