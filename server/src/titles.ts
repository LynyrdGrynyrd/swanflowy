import { lookup } from 'node:dns';
import { get as getPlain, type IncomingMessage } from 'node:http';
import { get as getSecure } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { pipeline } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { link, unescapeXml, type Node, type Services } from '@swanflowy/core';
import type { Database } from './db.ts';
import type { Desk } from './desk.ts';

/** An address may still be being typed: it is only looked at when nothing has changed for this long. */
const QUIET = 5000;
const PATIENCE = 10_000;
/** YouTube has the title behind 800 KB of other things. */
const MOST = 2 * 1024 * 1024;
const REDIRECTS = 5;

export interface TitleOptions { quiet?: number; read?: (address: string, signal: AbortSignal) => Promise<string | null> }

/**
 * Ideas that are nothing but an address get the title of the page, also those that were saved while a phone was offline.
 * Every page is tried once, and again when the server has restarted.
 */
export class Titles {
  readonly #db: Database;
  readonly #desk: Desk;
  readonly #quiet: number;
  readonly #read: NonNullable<TitleOptions['read']>;
  readonly #tried = new Set<string>();
  readonly #stop = new AbortController();
  /** How far it has looked. */
  #seen = 0;

  constructor(db: Database, desk: Desk, { quiet = QUIET, read = titleAt }: TitleOptions = {}) {
    this.#db = db;
    this.#desk = desk;
    this.#quiet = quiet;
    this.#read = read;
  }

  get settings(): Services {
    return { titles: this.#db.meta('titles') !== 'off' };
  }

  change(to: Record<string, unknown>): Services {
    if (typeof to.titles === 'boolean' && to.titles !== this.settings.titles) {
      this.#db.setMeta('titles', to.titles ? null : 'off');
      // What was saved in the meantime gets its turn.
      this.#seen = -1;
      this.#db.wake();
    }
    return this.settings;
  }

  async run(): Promise<void> {
    const { signal } = this.#stop;
    while (!signal.aborted) {
      await this.#db.waitForChange(this.#seen, 60 * 60_000, signal);
      while (!signal.aborted && await this.#db.waitForChange(this.#db.latest, this.#quiet, signal));
      if (signal.aborted) return;
      const from = this.#seen;
      this.#seen = this.#db.latest;
      if (!this.settings.titles) continue;
      for (const { id, text } of this.#db.ideasAfter(from)) {
        if (signal.aborted || !this.settings.titles) break;
        await this.#lookUp(id, text, signal).catch((error: unknown) => {
          if (!signal.aborted) console.error(`No title for a page at ${URL.parse(text)?.host}: ${(error as Error).message}`);
        });
      }
    }
  }

  stop(): void {
    this.#stop.abort();
  }

  async #lookUp(id: string, address: string, signal: AbortSignal): Promise<void> {
    const key = `${id} ${address}`;
    if (this.#tried.has(key)) return;
    this.#tried.add(key);
    // What agents don't see is nobody else's business either.
    const open = this.#desk.readFor({ journal: false });
    if (!isBare(open.get(id), address) || open.isDeleted(id)) return;
    const title = await this.#read(address, AbortSignal.any([signal, AbortSignal.timeout(PATIENCE)]));
    if (!title || signal.aborted) return;
    this.#desk.edit((o) => (isBare(o.get(id), address) ? [{ t: 'text', id, f: 'text', base: address, v: link(title, address) }] : []));
  }
}

const isBare = (n: Node | undefined, address: string) => n?.text === address && n.done === null;

// ---- opening a page ----------------------------------------------------------------

/** Networks that are not the internet: this machine, the home, its Docker, a tailnet. */
const INSIDE = new BlockList();
for (const net of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
]) {
  const [address, bits] = net.split('/') as [string, string];
  INSIDE.addSubnet(address, Number(bits));
}

/** Only the old kind of address counts: with the new kind, the devices at home have public ones too. */
export const isPublic = (ip: string) => isIP(ip) === 4 && !INSIDE.check(ip);

/** Asks what a name stands for, and does not go there when that is inside. The connection uses this answer, so it can't change in between. */
const lookupOnly = (allowed: typeof isPublic): LookupFunction => (host, options, done) =>
  lookup(host, { family: 4, all: true }, (error, found) => {
    if (error) return done(error, '');
    if (!found.length || !found.every((a) => allowed(a.address))) return done(new Error('It is not on the internet'), '');
    if (options.all) done(null, found);
    else done(null, found[0]!.address, 4);
  });

/** Opens a page, without anything that says who asks. `host` is where it ended up. */
async function open(address: string, signal: AbortSignal, allowed: typeof isPublic): Promise<{ response: IncomingMessage; host: string }> {
  let url = new URL(address);
  for (let left = REDIRECTS; ; left--) {
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error('It can’t be opened');
    // For a number there is nothing to look up.
    if (isIP(url.hostname.replace(/^\[|\]$/g, '')) && !allowed(url.hostname)) throw new Error('It is not on the internet');
    const get = url.protocol === 'https:' ? getSecure : getPlain;
    const response = await new Promise<IncomingMessage>((done, fail) => {
      get(url, {
        lookup: lookupOnly(allowed), signal, agent: false,
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LinkTitle/1.0)', Accept: 'text/html', 'Accept-Encoding': 'gzip, br', 'Accept-Language': 'en-US,en;q=0.8' },
      }, done).on('error', fail);
    });
    const { statusCode = 0, headers } = response;
    if (statusCode < 300 || statusCode > 399 || !headers.location) return { response, host: url.hostname };
    response.destroy();
    if (!left) throw new Error('It leads from one address to the next');
    url = new URL(headers.location, url);
  }
}

/** What a page is called; null when it does not say, or not to us. Only tests open others than public addresses. */
export async function titleAt(address: string, signal: AbortSignal, allowed = isPublic): Promise<string | null> {
  const { response, host } = await open(address, signal, allowed);
  const type = response.headers['content-type'] ?? '';
  if (response.statusCode !== 200 || !/^text\/html|^application\/xhtml/i.test(type)) {
    response.destroy();
    return null;
  }
  const unpack = { gzip: createGunzip, br: createBrotliDecompress, deflate: createInflate }[response.headers['content-encoding'] ?? ''];
  // Without a listener, what goes wrong when we stop reading would stop the server.
  const body = unpack ? pipeline(response, unpack(), () => {}) : response;
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of body as AsyncIterable<Buffer>) {
    parts.push(part);
    size += part.length;
    if (size > MOST || part.includes('</head')) break;
  }
  response.destroy();
  return titleIn(decode(Buffer.concat(parts), type), host);
}

function decode(html: Buffer, type: string): string {
  const said = type.match(/charset=["']?([\w-]+)/i) ?? html.toString('latin1', 0, 2048).match(/<meta[^>]{1,200}charset=["']?([\w-]+)/i);
  try {
    return new TextDecoder(said?.[1]).decode(html);
  } catch {
    return new TextDecoder().decode(html);
  }
}

/** The title in the head of a page: the one meant for sharing, which often is without the name of the site, or else the usual one. */
export const titleIn = (html: string, host: string): string | null => clean(sharedTitle(html), host) ?? clean(usualTitle(html), host);

// These look at a bounded piece at a time: a page can be made to keep a clever expression busy for minutes.
function sharedTitle(html: string): string {
  const start = /<meta\s/gi;
  for (let n = 0; n < 300; n++) {
    const at = start.exec(html)?.index;
    if (at === undefined) break;
    const tag = html.slice(at, at + 3000).split(/(?!^)<meta\s/i, 1)[0]!;
    if (/\b(?:property|name)\s*=\s*["']?og:title\b/i.test(tag)) return tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i)?.slice(1).find(Boolean) ?? '';
  }
  return '';
}

function usualTitle(html: string): string {
  const at = html.search(/<title[\s>]/i);
  return at < 0 ? '' : (html.slice(at, at + 3000).match(/^<title[^>]*>([\s\S]*?)<\/title/i)?.[1] ?? '');
}

/** On one line, and null when it does not say what the page is about. */
function clean(written: string, host: string): string | null {
  // eslint-disable-next-line no-control-regex
  const title = unescapeXml(written).replace(/[\s\u0000-\u001f\u200b-\u200f\u2028-\u202e]+/g, ' ').trim();
  // Some sites ask a visitor they don't know to prove something first.
  if (/^(just a moment|attention required|access denied|robot or human|are you (a )?(human|robot)|verify(ing)? (that )?you are|security check)/i.test(title)) return null;
  // Others only tell their own name. The address says more than that.
  const bare = title.toLowerCase().replace(/[^\p{L}\p{N}.]/gu, '');
  if (!bare || host.toLowerCase().includes(bare)) return null;
  return title.length > 200 ? `${title.slice(0, 199).trimEnd()}…` : title;
}
