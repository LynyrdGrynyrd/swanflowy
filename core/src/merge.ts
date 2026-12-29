import { diff3Merge, diffComm } from 'node-diff3';

// Not the pattern for dates in a text: that wants "09:00", and a "9:00" typed by hand has to stay in one piece as well.
const DATE = /^@\d{4}-\d{2}-\d{2}(?: \d{1,2}:\d{2})?$/;
/** Next to other words it would no longer be a deadline. */
const DEADLINE = /^\n?Deadline @\d{4}-\d{2}-\d{2}$/;
/** A tag with a number, as in the journal: "#coffee:2". */
const COUNTED = /^(#[\p{L}\p{N}_-]+):(\d+(?:\.\d+)?)$/u;
/** A date is one word: half of one and half of another would be a day that nobody chose. So is a tag with its number. */
const words = (s: string) => s.match(/#[\p{L}\p{N}_-]+:\d+(?:\.\d+)?(?![\p{L}\p{N}_:-])|@\d{4}-\d{2}-\d{2}(?: \d{1,2}:\d{2})?|[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];

/** A text in pieces, with `gone` for the words that the other text does not have. */
export function compareTexts(text: string, other: string): { text: string; gone: boolean }[] {
  return diffComm(words(text), words(other))
    .map((part) => ({ text: (part.common ?? part.buffer1).join(''), gone: !part.common }))
    .filter((part) => part.text);
}

const goesOn = (longer: string[], shorter: string[]) =>
  shorter.every((word, i) => word === longer[i]) || shorter.every((word, i) => word === longer[longer.length - shorter.length + i]);

/** Of words that only one side changed, while the other one wrote something around them: both, and none of them twice. */
function around(old: string[], added: string[], changed: string[]): string[] | null {
  if (!changed.length || !old.some((word) => word.trim())) return null;
  const at = added.findIndex((_, i) => old.every((word, j) => word === added[i + j]));
  return at < 0 ? null : [...added.slice(0, at), ...changed, ...added.slice(at + old.length)];
}

/**
 * Three-way text merge, word by word. Both sides' changes are kept; where they
 * changed the same words differently, both versions stay, one after the other,
 * so nothing that was typed can disappear. Of two dates the later one stays:
 * a repeating task that was completed on two devices moves on once. Of two numbers for one tag the higher one stays.
 * When one has all that the other one wrote there and more, it stays alone: it was written on top of that, as in a second tab.
 * With `hasLines`, a deadline keeps its line below what the other one wrote.
 */
export function merge3(base: string, current: string, incoming: string, hasLines = false): string {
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
    const [isLine, isLineToo] = [hasLines && DEADLINE.test(a), hasLines && DEADLINE.test(b)];
    if ((DATE.test(a) && DATE.test(b)) || (isLine && isLineToo)) {
      out += a > b ? a : b;
      continue;
    }
    if (a && b && (isLine || isLineToo)) {
      const [rest, line] = isLine ? [b, a] : [a, b];
      out += `${rest.trimEnd()}\n${line.trimStart()}`;
      continue;
    }
    const [x, y] = [a.match(COUNTED), b.match(COUNTED)];
    if (x && x[1] === y?.[1]) {
      out += Number(x[2]) > Number(y![2]) ? a : b;
      continue;
    }
    const [longer, shorter] = part.conflict.a.length > part.conflict.b.length ? [part.conflict.a, part.conflict.b] : [part.conflict.b, part.conflict.a];
    if (goesOn(longer, shorter)) {
      out += longer.join('');
      continue;
    }
    const { a: ours, o: old, b: theirs } = part.conflict;
    const both = around(old, ours, theirs) ?? around(old, theirs, ours);
    if (both) {
      out += both.join('');
      continue;
    }
    const needsSpace = a !== '' && b !== '' && !/\s$/.test(a) && !/^\s/.test(b);
    out += a + (needsSpace ? ' ' : '') + b;
  }
  return out;
}
