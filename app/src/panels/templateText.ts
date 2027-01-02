import { datesWritten, parseInline, type TextField } from '@swanflowy/core';
import { replaceText } from './replaceText.ts';

const token = '{{date}}';

/** A token inside an unknown one belongs to it. Braces in code and links don't enclose anything outside them. */
function dateTokens(text: string) {
  const starts = new Set<number>();
  let offset = 0, depth = 0;
  for (const part of parseInline(text)) {
    const start = offset;
    offset += part.text.length;
    if (part.syntax || part.href !== undefined || part.styles.includes('code')) continue;
    for (const match of part.text.matchAll(/\{\{date\}\}(?!\})|\{\{|\}\}/g)) {
      if (match[0] === '{{') depth++;
      else if (match[0] === '}}') depth = Math.max(0, depth - 1);
      else if (!depth) starts.add(start + match.index);
    }
  }
  return starts;
}

export function templateText(text: string, day: string, field: TextField): { text: string; count: number; blocked?: string } {
  const stop = (blocked: string) => ({ text, count: 0, blocked });
  if (datesWritten(text).length) return stop('Choose a list without scheduled dates or reminders.');
  if (!text.includes(token)) return { text, count: 0 };
  const starts = dateTokens(text);
  const { after, hits, unsafe } = replaceText(text, token, day, true, field, undefined, (hit) => starts.has(hit.start));
  if ((unsafe && hits.some((hit) => text[hit.start - 1] === '@')) || datesWritten(after).length) {
    return stop('Remove the @ before {{date}} to avoid scheduling a task or reminder.');
  }
  if (unsafe) return stop(unsafe);
  return { text: after, count: hits.length };
}
