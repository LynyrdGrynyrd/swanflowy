import { isDay } from './dates.ts';
import { OWN, type Node } from './types.ts';

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** Random base62 id, about 95 bits. */
export function newId(length = 16): string {
  let out = '';
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (byte < 248 && out.length < length) out += ALPHABET[byte % 62];
    }
  }
  return out;
}

/** Whether every device gives this id to the same thing, so that it is one thing when they meet: a fixed list, or a day. */
export const isShared = (id: string) => Object.hasOwn(OWN, id) || isDay(id);

/** What the log of something that repeats says about a day has an id that is made of both. */
export const lineId = (log: string, day: string) => `${log}-${day}`.slice(-64);

/** The plan of a day is a bullet in that day of the journal, and has such an id too: however it was made, there is one. */
export const planOf = (day: string) => lineId('plan', day);
/** The day that a bullet is the plan of, if it is one. */
export const dayPlanned = (id: string): string | null => (isDay(id.slice(-10)) && id === planOf(id.slice(-10)) ? id.slice(-10) : null);
export const isPlan = (id: string) => dayPlanned(id) !== null;

/** Whether two devices can both have made it: also such a line, and a plan. Unlike a list or a day, those go when they are taken back. */
export const isMadeAlike = (id: string) => isShared(id) || isDay(id.slice(-10));

// An id can already be 64 characters, and a replacement can itself be replaced.
// FNV-1a keeps the same row and cell on two devices within that limit.
export function replacementId(row: string, cell: string): string {
  let key = 0x6c62272e07bb014262b821756295c58dn;
  for (const c of row + '/' + cell) key = BigInt.asUintN(128, (key ^ BigInt(c.charCodeAt(0))) * 0x1000000000000000000013bn);
  return 'cell_' + key.toString(36);
}
export const isReplacement = (id: string) => id.startsWith('cell_');

export function blankNode(id: string, parent: string, order: string, init: Partial<Node> = {}): Node {
  const now = Date.now();
  return {
    text: '', note: '', files: [], done: null, collapsed: false, starred: null, kind: 'bullet', view: 'list',
    deleted: null, mirrorOf: null, created: now, updated: now, st: {}, seq: 0, ...init, id, parent, order,
  };
}

/** Whether nothing was written in it. It may have other bullets inside. */
export const isBlank = (n: Node) => !n.text && !n.note && !n.files.length;
