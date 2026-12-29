import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { HttpError, takesGzip } from './http.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

const CSP = [
  // A tag has its color in an attribute. A whole stylesheet has to be one of ours.
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "style-src-attr 'unsafe-inline'", "img-src 'self' blob: data:", "media-src 'self' blob:", "font-src 'self'",
  "connect-src 'self'", "manifest-src 'self'", "worker-src 'self'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

/** The files of the web app, which anyone may have. They stay in memory until they change. */
export class Static {
  private readonly dir: string;
  private readonly read = new Map<string, { mtime: number; body: Buffer; zipped: Buffer | null; etag: string }>();

  constructor(dir: string) {
    this.dir = dir;
  }

  send(req: IncomingMessage, res: ServerResponse, path: string): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Not allowed');
    let wanted: string;
    try {
      wanted = decodeURIComponent(path);
    } catch {
      throw new HttpError(400, 'Bad address');
    }
    let file = normalize(join(this.dir, wanted));
    if (!file.startsWith(this.dir + sep) || wanted.includes('\0') || !existsSync(file) || !statSync(file).isFile()) {
      if (extname(wanted)) throw new HttpError(404, 'Not found');
      file = join(this.dir, 'index.html');
      if (!existsSync(file)) throw new HttpError(503, 'The web app has not been built. Run: npm run build');
    }
    const mtime = statSync(file).mtimeMs;
    let hit = this.read.get(file);
    if (!hit || hit.mtime !== mtime) {
      const body = readFileSync(file);
      const type = TYPES[extname(file)] ?? '';
      hit = {
        // Once for each file, so it can be made as small as it gets.
        mtime, body, zipped: /text|javascript|json|svg/.test(type) ? gzipSync(body, { level: 9 }) : null,
        etag: `"${createHash('sha256').update(body).digest('base64url').slice(0, 20)}"`,
      };
      this.read.set(file, hit);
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
