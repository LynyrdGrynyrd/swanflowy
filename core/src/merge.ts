import { diff3Merge } from 'node-diff3';

// Not the pattern for dates in a text: that wants "09:00", and a "9:00" typed by hand has to stay in one piece as well.
const DATE = /^@\d{4}-\d{2}-\d{2}(?: \d{1,2}:\d{2})?$/;
/** A date is one word: half of one and half of another would be a day that nobody chose. */
const words = (s: string) => s.match(/@\d{4}-\d{2}-\d{2}(?: \d{1,2}:\d{2})?|[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];

/**
 * Three-way text merge, word by word. Both sides' changes are kept; where they
 * changed the same words differently, both versions stay, one after the other,
 * so nothing that was typed can disappear. Of two dates the later one stays:
 * a repeating task that was completed on two devices moves on once.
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
    if (DATE.test(a) && DATE.test(b)) {
      out += a > b ? a : b;
      continue;
    }
    const needsSpace = a !== '' && b !== '' && !/\s$/.test(a) && !/^\s/.test(b);
    out += a + (needsSpace ? ' ' : '') + b;
  }
  return out;
}
