import { hasTime, isDeadline, isHandedOn, parseInline, readFillUp, vehicleOf, type TextField } from '@swanflowy/core';

export interface Hit { start: number; end: number }
interface Protected extends Hit { kind: string }
interface Result { after: string; hits: Hit[]; unsafe?: string }

/** Keep the offsets of the marks too. The same text at another position can have a different meaning. */
function protectedParts(text: string, field: TextField): Protected[] {
  const parts: Protected[] = [];
  if (field === 'text' && readFillUp(text)) return [{ start: 0, end: text.length, kind: 'fill-up' }];
  let end = 0, lineEnd = 0;
  for (const s of parseInline(text)) {
    const start = end;
    end += s.text.length;
    const kind = s.syntax ? 'mark' + s.text.slice(0, 2) : s.href !== undefined ? 'link' : s.date ? 'date' : s.tag ? 'tag'
      : s.mention ? 'mention' : s.styles.includes('code') ? 'code' : '';
    if (kind) parts.push({ start, end, kind: kind + s.styles.join('/') });
    if (s.date && start >= lineEnd && (hasTime(s.date) ||
      isDeadline({ text: '', note: text }, { field, date: s.date, repeat: s.repeat ?? null, start, end }))) {
      const next = text.indexOf('\n', end);
      lineEnd = next < 0 ? text.length : next;
      parts.push({ start: text.lastIndexOf('\n', start - 1) + 1, end: lineEnd, kind: 'reminder' });
    }
  }
  // Pasted app addresses can be plain text, without a Markdown label.
  for (const m of text.matchAll(/(?:#\/|\b(?:[a-z][\w+.-]{0,31}:\/\/|mailto:))[^\s<>()\[\]"*]*/giu)) {
    parts.push({ start: m.index, end: m.index + m[0].length, kind: 'address' });
  }
  // Removing or creating a delivery marker can cause a duplicate fill-up or hide one.
  if (field === 'note' && (text.includes('LubeLogger') || vehicleOf({ note: text }))) {
    let start = 0;
    for (const note of text.split('\n')) {
      if (isHandedOn({ note }) || vehicleOf({ note })) parts.push({ start, end: start + note.length, kind: 'vehicle' });
      start += note.length + 1;
    }
  }
  return parts.sort((a, b) => a.start - b.start);
}

let segmenter: Intl.Segmenter | undefined;

/** Use source offsets even for emoji made of several code points and letters with combining accents. */
function boundaries(text: string) {
  if (!/[^\x00-\x7f]|\r\n/.test(text)) return;
  const starts = new Uint8Array(text.length + 1);
  segmenter ??= new Intl.Segmenter();
  for (const { index } of segmenter.segment(text)) starts[index] = 1;
  starts[text.length] = 1;
  return starts;
}

/** Compare the protected parts after shifting each by the edits that came before it. */
function preserved(before: Protected[], after: Protected[], changes: Hit[], replacement: string) {
  let i = 0, shift = 0;
  return before.length === after.length && before.every(({ start, end, kind }, index) => {
    while (i < changes.length && changes[i]!.end <= start) {
      const hit = changes[i++]!;
      shift += replacement.length - (hit.end - hit.start);
    }
    const next = after[index]!;
    // Erasing the last styled word can leave an empty pair such as **** that the parser still accepts.
    if (kind.startsWith('mark') && index && before[index - 1]!.kind === kind &&
        before[index - 1]!.end < start && after[index - 1]!.end === next.start) return false;
    return next.kind === kind && next.start === start + shift && next.end === end + shift;
  });
}

/** Case folding can change lengths outside ASCII. Match those strings in the source itself. */
function finder(text: string, find: string, matchCase: boolean) {
  if (matchCase || (!/[^\x00-\x7f]/.test(find) && !/[^\x00-\x7f]/.test(text))) {
    const source = matchCase ? text : text.toLowerCase();
    const word = matchCase ? find : find.toLowerCase();
    return (from: number) => {
      const start = source.indexOf(word, from);
      if (start >= 0) return { start, end: start + word.length };
    };
  }
  const literal = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  return (from: number) => {
    literal.lastIndex = from;
    const match = literal.exec(text);
    if (match) return { start: match.index, end: literal.lastIndex };
  };
}

/** A single edit uses the same numbering as the full preview, including when only one edit is safe. */
export function replaceText(
  before: string, find: string, replacement: string, matchCase: boolean, field: TextField, only?: number, accept?: (hit: Hit) => boolean,
): Result {
  const hits: Hit[] = [];
  const unchanged = { after: before, hits };
  const skip = (unsafe: string) => ({ ...unchanged, unsafe });
  if (!find || find.length > before.length || (matchCase && find === replacement)) return unchanged;
  let nextHit, hit;
  try {
    nextHit = finder(before, find, matchCase);
    hit = nextHit(0);
  } catch (error) {
    // A pasted selection can exceed the browser's limit for a Unicode pattern.
    if (!(error instanceof SyntaxError)) throw error;
    return skip('Try finding a shorter phrase or matching case.');
  }
  if (!hit) return unchanged;
  const protectedBefore = protectedParts(before, field);
  const starts = boundaries(before);
  let i = 0;
  while (hit) {
    const { start, end } = hit;
    while (i < protectedBefore.length && protectedBefore[i]!.end <= start) i++;
    const part = protectedBefore[i];
    if (part && part.start < end) {
      hit = nextHit(part.end);
      continue;
    }
    if (before.slice(start, end) !== replacement && (!starts || (starts[start] && starts[end])) && (!accept || accept(hit))) {
      hits.push(hit);
    }
    hit = nextHit(end);
  }
  if (!hits.length) return unchanged;
  if (only !== undefined && !hits[only]) return skip('This match changed.');
  const changes = only === undefined ? hits : [hits[only]!];
  if (field === 'text' && /[\r\n\u2028\u2029]/.test(replacement)) return skip('A title must stay on one line.');
  const length = changes.reduce((size, { start, end }) => size + replacement.length - (end - start), before.length);
  if (before.length > 1_000_000 || length > 1_000_000) return skip('This would make a title or note too long.');

  let after = '', last = 0;
  for (const { start, end } of changes) {
    after += before.slice(last, start) + replacement;
    last = end;
  }
  after += before.slice(last);

  const next = boundaries(after);
  if (next) {
    let shift = 0;
    for (const { start, end } of changes) {
      if (!next[start + shift] || !next[start + shift + replacement.length]) return skip('This would join parts of a character.');
      shift += replacement.length - (end - start);
    }
  }
  if (!preserved(protectedBefore, protectedParts(after, field), changes, replacement)) {
    return skip('This would change formatting or protected text.');
  }
  return { after, hits };
}
