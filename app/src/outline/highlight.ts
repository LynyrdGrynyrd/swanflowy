import { fold } from '@swanflowy/core';
import { rangeIn } from './caret.ts';

const NAME = 'found';

/** Marks the words that were searched for. The browser paints them over the text, which itself stays as it is. */
export function markWords(root: HTMLElement, words: string[]) {
  if (!('highlights' in CSS)) return;
  // A lone accent folds to an empty word, which would match forever at the same position.
  const terms = words.filter(Boolean);
  const marks: Range[] = [];
  for (const el of terms.length ? root.querySelectorAll<HTMLElement>('[data-field]') : []) {
    const text = fold(el.textContent ?? '');
    // Rarely, in Korean for one, letters fall apart when folded, and the places would be wrong.
    if (text.length !== el.textContent?.length) continue;
    for (const word of terms) {
      for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + word.length)) marks.push(rangeIn(el, at, at + word.length));
    }
  }
  if (marks.length) CSS.highlights.set(NAME, new Highlight(...marks));
  else CSS.highlights.delete(NAME);
}
