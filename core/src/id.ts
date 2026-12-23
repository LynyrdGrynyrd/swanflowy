import type { Node } from './types.ts';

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

export function blankNode(id: string, parent: string, order: string, init: Partial<Node> = {}): Node {
  const now = Date.now();
  return {
    text: '', note: '', files: [], done: null, collapsed: false, starred: null, kind: 'bullet', view: 'list',
    deleted: null, mirrorOf: null, created: now, updated: now, st: {}, seq: 0, ...init, id, parent, order,
  };
}

/** Whether nothing was written in it. It may have other bullets inside. */
export const isBlank = (n: Node) => !n.text && !n.note && !n.files.length;
