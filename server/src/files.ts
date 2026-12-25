import { DAY, type FileRef } from '@swanflowy/core';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  closeSync, createReadStream, createWriteStream, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync, statSync, utimesSync,
} from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { HttpError, json } from './http.ts';

/** Has a file, or the names in a folder, written to the disk now. Without that a power cut can undo a rename. */
export function flush(path: string): void {
  try {
    const fd = openSync(path, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // Not every file system can do this with a folder.
  }
}

/** Gives a file its name once all of it is on the disk, so that one with that name is never half a file. */
export function putInPlace(partial: string, file: string): void {
  flush(partial);
  renameSync(partial, file);
  flush(dirname(file));
}

/** For how long a file that was lent can be fetched. */
const LENT = 10 * 60_000;

/** The attachments. Each is stored once under its hash, in a folder named after the first two characters. */
export class Files {
  private readonly root: string;
  private readonly lent = new Map<string, { file: FileRef; until: number; mayHave: () => boolean }>();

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

  has(hash: string): boolean {
    return existsSync(this.path(hash));
  }

  /** The first bytes of a file, `most` of them, and whether that is all of it. */
  start(hash: string, most: number): { bytes: Buffer; isAll: boolean } {
    const path = this.path(hash);
    const { size } = statSync(path);
    const bytes = Buffer.alloc(Math.min(size, most));
    const fd = openSync(path, 'r');
    try {
      readSync(fd, bytes);
    } finally {
      closeSync(fd);
    }
    return { bytes, isAll: size <= most };
  }

  /** A key with which anyone can fetch this file, once and soon, if the agent may still have it then. For one that can't be handed the file itself. */
  lend(file: FileRef, mayHave: () => boolean): string {
    for (const [key, { until }] of this.lent) if (until < Date.now()) this.lent.delete(key);
    const key = randomBytes(32).toString('base64url');
    this.lent.set(key, { file, until: Date.now() + LENT, mayHave });
    return key;
  }

  /** What was lent with this key, which does not work again after that. */
  collect(key: string): FileRef {
    const lent = this.lent.get(key);
    this.lent.delete(key);
    if (!lent || lent.until < Date.now() || !lent.mayHave()) throw new HttpError(404, 'This link was used already, or it is too old. Ask for a new one.');
    return lent.file;
  }

  /** With a `name` it is for a program that does not know what it gets, and must not find it again without asking. */
  async send(req: IncomingMessage, res: ServerResponse, hash: string, name?: string): Promise<void> {
    const path = this.path(hash);
    if (!existsSync(path)) throw new HttpError(404, 'This file is not on the server');
    // Always a plain download: an uploaded web page must never run as part of this site.
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream', 'Content-Length': statSync(path).size,
      'Content-Disposition': name === undefined ? 'attachment' : `attachment; filename*=UTF-8''${inHeader(name)}`,
      'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': name === undefined ? 'private, max-age=31536000, immutable' : 'no-store',
    });
    if (req.method === 'HEAD') return void res.end();
    await pipeline(createReadStream(path), res).catch(() => res.destroy());
  }

  async receive(req: IncomingMessage, res: ServerResponse, hash: string, maxSize: number): Promise<void> {
    const path = this.path(hash);
    const length = Number(req.headers['content-length'] ?? 0);
    // One of another size is damaged, such as half of it after somebody copied the folder. This is the chance to replace it.
    if (existsSync(path) && statSync(path).size === length) {
      utimesSync(path, new Date(), new Date());
      req.resume();
      return json(req, res, 200, {});
    }
    const tooBig = new HttpError(413, `Files can be up to ${Math.floor(maxSize / 1024 / 1024)} MB`, { Connection: 'close' });
    if (length > maxSize) throw tooBig;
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
      const isNew = mkdirSync(dirname(path), { recursive: true });
      putInPlace(partial, path);
      if (isNew) flush(this.root);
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

/** A name as RFC 8187 wants it. It comes from a device, so it can have anything in it. */
const inHeader = (name: string) =>
  encodeURIComponent(name.replace(/[/\\]|\p{Cs}/gu, '_')).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
