import { DAY } from '@swanflowy/core';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, utimesSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { HttpError, json } from './http.ts';


/** The attachments. Each is stored once under its hash, in a folder named after the first two characters. */
export class Files {
  private readonly root: string;

  constructor(dataDir: string) {
    this.root = join(dataDir, 'files');
    mkdirSync(this.root, { recursive: true });
  }

  private path(hash: string): string {
    return join(this.root, hash.slice(0, 2), hash);
  }

  /** What is in there: folders with attachments, and uploads that are not finished. */
  private entries() {
    return readdirSync(this.root, { withFileTypes: true });
  }

  folders(): string[] {
    return this.entries().filter((e) => e.isDirectory()).map((e) => e.name);
  }

  async send(req: IncomingMessage, res: ServerResponse, hash: string): Promise<void> {
    const path = this.path(hash);
    if (!existsSync(path)) throw new HttpError(404, 'This file is not on the server');
    // Always a plain download: an uploaded web page must never run as part of this site.
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream', 'Content-Length': statSync(path).size, 'Content-Disposition': 'attachment',
      'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'private, max-age=31536000, immutable',
    });
    if (req.method === 'HEAD') return void res.end();
    await pipeline(createReadStream(path), res).catch(() => res.destroy());
  }

  async receive(req: IncomingMessage, res: ServerResponse, hash: string, maxSize: number): Promise<void> {
    const path = this.path(hash);
    if (existsSync(path)) {
      utimesSync(path, new Date(), new Date());
      req.resume();
      return json(req, res, 200, {});
    }
    const tooBig = new HttpError(413, `Files can be up to ${Math.floor(maxSize / 1024 / 1024)} MB`, { Connection: 'close' });
    if (Number(req.headers['content-length'] ?? 0) > maxSize) throw tooBig;
    const partial = join(this.root, `${randomUUID()}.partial`);
    const digest = createHash('sha256');
    let size = 0;
    const measure = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        digest.update(chunk);
        done(size > maxSize ? tooBig : null, chunk);
      },
    });
    try {
      await pipeline(req, measure, createWriteStream(partial, { flush: true }));
      if (digest.digest('hex') !== hash) throw new HttpError(400, 'The file was damaged on the way');
      mkdirSync(dirname(path), { recursive: true });
      renameSync(partial, path);
    } finally {
      rmSync(partial, { force: true });
    }
    return json(req, res, 201, {});
  }

  /** Deletes attachments that no bullet has referred to for longer than the oldest backup, which may still need them. */
  prune(used: ReadonlySet<string>): number {
    let removed = 0;
    const age = (path: string) => Date.now() - statSync(path).mtimeMs;
    for (const entry of this.entries()) {
      const at = join(this.root, entry.name);
      if (!entry.isDirectory()) {
        // An upload that the server did not live to finish.
        if (entry.name.endsWith('.partial') && age(at) > DAY) rmSync(at, { force: true });
        continue;
      }
      for (const name of readdirSync(at)) {
        const path = join(at, name);
        // The time of the file says when it was last in use.
        if (used.has(name) && age(path) > DAY) utimesSync(path, new Date(), new Date());
        if (used.has(name) || age(path) < 400 * DAY) continue;
        rmSync(path);
        removed++;
      }
    }
    return removed;
  }
}
