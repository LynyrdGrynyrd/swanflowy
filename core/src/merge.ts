import { diff3Merge } from 'node-diff3';

const words = (s: string) => s.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];

/**
 * Three-way text merge, word by word. Both sides' changes are kept; where they
 * changed the same words differently, both versions stay, one after the other,
 * so nothing that was typed can disappear.
 */
export function merge3(base: string, current: string, incoming: string): string {
  if (current === base || current === incoming) return incoming;
  if (incoming === base) return current;
  let out = '';
  for (const part of diff3Merge(words(current), words(base), words(incoming))) {
    if (part.ok) {
      out += part.ok.join('');
      continue;
    }
    const a = part.conflict.a.join('');
    const b = part.conflict.b.join('');
    const needsSpace = a !== '' && b !== '' && !/\s$/.test(a) && !/^\s/.test(b);
    out += a + (needsSpace ? ' ' : '') + b;
  }
  return out;
}
