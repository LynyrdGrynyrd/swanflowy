import { lookup } from 'node:dns';
import { request as askPlain, type IncomingMessage } from 'node:http';
import { request as askSecure } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { pipeline } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import { unescapeXml } from '@swanflowy/core';

/** Opens pages on the internet that the owner saved, and reads what they are called and what they say. */

/** YouTube has the title behind 800 KB of other things. */
const MOST = 2 * 1024 * 1024;
const REDIRECTS = 5;
/** Enough to know what a page is about. */
const WORDS = 8000;

export interface WebPage {
  /** Null when it does not say, or not to us. */
  title: string | null;
  /** How it describes itself, and its first words. Only when asked for. */
  text: string;
}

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

interface Opening {
  headers: Record<string, string>;
  /** What to send there, and to nobody else. */
  body?: Buffer;
  method?: string;
  signal: AbortSignal;
  /** Only tests open others than public addresses. */
  allowed?: typeof isPublic;
  /** The owner chose this one, so it may be at home. But it can't lead to another one there. */
  chosen?: boolean;
  /** With a key among the headers, false: that is for nobody else. Then the answer only says that it leads elsewhere. */
  follow?: boolean;
}

/** Opens an address on the internet, and follows where it leads. `host` is where it ended up. */
export async function open(address: string, { headers: asked, body, method = body ? 'POST' : 'GET', signal, allowed = isPublic, chosen = false, follow = !body }: Opening): Promise<{ response: IncomingMessage; host: string }> {
  let url = new URL(address);
  const own = chosen ? url.hostname : null;
  for (let left = REDIRECTS; ; left--) {
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error('It can’t be opened');
    const isOwn = url.hostname === own;
    // For a number there is nothing to look up.
    if (!isOwn && isIP(url.hostname.replace(/^\[|\]$/g, '')) && !allowed(url.hostname)) throw new Error('It is not on the internet');
    const ask = url.protocol === 'https:' ? askSecure : askPlain;
    const response = await new Promise<IncomingMessage>((done, fail) => {
      ask(url, { method, ...(isOwn ? {} : { lookup: lookupOnly(allowed) }), signal, agent: false, headers: { ...asked, 'Accept-Encoding': 'gzip, br' } }, done).on('error', fail).end(body);
    });
    const { statusCode = 0, headers } = response;
    if (!follow || statusCode < 300 || statusCode > 399 || !headers.location) return { response, host: url.hostname };
    response.destroy();
    if (!left) throw new Error('It leads from one address to the next');
    url = new URL(headers.location, url);
  }
}

/** What it answers, unpacked, until that is enough. One of more than `most` bytes is cut off after them. */
export async function fileIn(response: IncomingMessage, most: number, isEnough = (_part: Buffer) => false): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of bodyOf(response)) {
    parts.push(part);
    size += part.length;
    if (size > most || isEnough(part)) break;
  }
  response.destroy();
  return Buffer.concat(parts);
}

function bodyOf(response: IncomingMessage): AsyncIterable<Buffer> {
  const unpack = { gzip: createGunzip, br: createBrotliDecompress, deflate: createInflate }[response.headers['content-encoding'] ?? ''];
  // Without a listener, what goes wrong when we stop reading would stop the server.
  return unpack ? pipeline(response, unpack(), () => {}) : response;
}

/** Nothing here says who asks. */
const ASKED = { 'User-Agent': 'Mozilla/5.0 (compatible; LinkTitle/1.0)', Accept: 'text/html', 'Accept-Language': 'en-US,en;q=0.8' };

/** Reads its head, or all of it for the words too; null when there is no page for us. */
export async function readPage(address: string, withText: boolean, signal: AbortSignal, allowed = isPublic): Promise<WebPage | null> {
  const { response, host } = await open(address, { headers: ASKED, signal, allowed });
  const type = response.headers['content-type'] ?? '';
  if (response.statusCode !== 200 || !/^text\/html|^application\/xhtml/i.test(type)) {
    response.destroy();
    return null;
  }
  const html = decode(await fileIn(response, MOST, (part) => !withText && part.includes('</head')), type);
  return { title: titleIn(html, host), text: withText ? textIn(html) : '' };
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
export const titleIn = (html: string, host: string): string | null => clean(metaIn(html, 'og:title'), host) ?? clean(usualTitle(html), host);

// These look at a bounded piece at a time: a page can be made to keep a clever expression busy for minutes.
function metaIn(html: string, name: string): string {
  const isIt = new RegExp(`\\b(?:property|name)\\s*=\\s*["']?${name}\\b`, 'i');
  const start = /<meta\s/gi;
  for (let n = 0; n < 300; n++) {
    const at = start.exec(html)?.index;
    if (at === undefined) break;
    const tag = html.slice(at, at + 3000).split(/(?!^)<meta\s/i, 1)[0]!;
    if (isIt.test(tag)) return tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i)?.slice(1).find(Boolean) ?? '';
  }
  return '';
}

function usualTitle(html: string): string {
  const at = html.search(/<title[\s>]/i);
  return at < 0 ? '' : (html.slice(at, at + 3000).match(/^<title[^>]*>([\s\S]*?)<\/title/i)?.[1] ?? '');
}

/** On one line, and null when it does not say what the page is about. */
function clean(written: string, host: string): string | null {
  const title = onOneLine(unescapeXml(written));
  // Some sites ask a visitor they don't know to prove something first.
  if (/^(just a moment|attention required|access denied|robot or human|are you (a )?(human|robot)|verify(ing)? (that )?you are|security check)/i.test(title)) return null;
  // Others only tell their own name. The address says more than that.
  const bare = title.toLowerCase().replace(/[^\p{L}\p{N}.]/gu, '');
  if (!bare || host.toLowerCase().includes(bare)) return null;
  return title.length > 200 ? `${title.slice(0, 199).trimEnd()}…` : title;
}

/** Without what can't be seen, such as marks that turn the order of the letters around. Two are kept: some scripts and emoji are joined with them. */
export const onOneLine = (text: string) => text.replace(/(?![\u200c\u200d])\p{Cf}/gu, '').replace(/[\s\p{Cc}]+/gu, ' ').trim();

/** What is not what the page says. */
const AROUND = /^<(script|style|svg|nav|footer|aside|template|noscript|iframe|select|button)\b/i;

/** How a page describes itself, and the first words of what it says. */
export function textIn(html: string): string {
  const main = html.search(/<(?:article|main)[\s>]/i);
  const words = (main < 0 ? '' : wordsFrom(html, main)) || wordsFrom(html, Math.max(0, html.search(/<body[\s>]/i)));
  return onOneLine(unescapeXml(`${metaIn(html, '(?:og:)?description')}\n${words}`)).slice(0, WORDS);
}

function wordsFrom(html: string, start: number): string {
  let words = '';
  for (let at = start; at < html.length && words.length < 2 * WORDS;) {
    const tag = html.indexOf('<', at);
    words += `${html.slice(at, tag < 0 ? undefined : tag).slice(0, 2 * WORDS)} `;
    if (tag < 0) break;
    const around = html.slice(tag, tag + 12).match(AROUND)?.[1];
    const end = around ? new RegExp(`</${around}`, 'gi') : html.startsWith('<!--', tag) ? /--(?=>)/g : />/g;
    end.lastIndex = tag;
    const found = end.exec(html);
    if (!found) break;
    // At the end of what was left out there still is a tag to close.
    at = html.indexOf('>', found.index) + 1 || html.length;
  }
  return onOneLine(words);
}
