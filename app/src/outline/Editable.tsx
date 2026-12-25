import { memo, useLayoutEffect, useRef } from 'react';
import { dayOf, describeDue, formatDate, joinDue, parseInline, type Kind, type TextField } from '@swanflowy/core';
import { caretIn, openDates, setCaret } from './caret.ts';

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Same tag, same color, everywhere. */
function hue(tag: string): number {
  let h = 7;
  for (const c of tag.toLowerCase()) h = (h * 31 + c.codePointAt(0)!) % 360;
  return h;
}

/**
 * Formatted text whose textContent is exactly the stored text. Markup
 * characters are present but hidden until the bullet is edited, so a caret
 * position means the same thing in both.
 */
function toHtml(text: string, kind: Kind): string {
  if (!text) return '';
  // A line break at the very end is not displayed unless something follows it.
  const tail = text.endsWith('\n') ? '<br>' : '';
  if (kind === 'code') return escape(text) + tail;
  const today = formatDate(new Date());
  return parseInline(text).map((s) => {
    const body = escape(s.text);
    const styles = s.styles.map((c) => `m-${c}`);
    if (s.syntax) return `<span class="${[...styles, 'syn'].join(' ')}">${body}</span>`;
    if (s.date) {
      const day = dayOf(s.date);
      const when = day < today ? ' past' : day === today ? ' now' : '';
      return `<span class="${[...styles, 'date'].join(' ')}${when}" data-date="${escape(s.date)}" data-label="${escape(describeDue(joinDue(s.date, s.repeat)))}"><span class="raw">${body}</span></span>`;
    }
    const tag = s.tag ?? s.mention;
    if (tag) return `<span class="${[...styles, 'tag'].join(' ')}" data-tag="${escape(tag)}" style="--hue: ${hue(tag)}">${body}</span>`;
    if (s.href !== undefined) return `<a class="${[...styles, 'link'].join(' ')}" role="link" data-href="${escape(s.href)}">${body}</a>`;
    return styles.length ? `<span class="${styles.join(' ')}">${body}</span>` : body;
  }).join('') + tail;
}

/** True while an input method (or Android's keyboard) is building a word; the DOM is off limits then. */
export const composition = { active: false };

/**
 * The stored text that each element's content comes from. What the user changed is the difference with this, not with
 * the newest stored text: an edit from another device may not be on screen yet.
 */
export const shown = new WeakMap<HTMLElement, string>();

export function refreshEditable(el: HTMLElement, value: string, kind: Kind) {
  const html = toHtml(value, kind);
  const focused = document.activeElement === el;
  // Before a date closes, because the caret leaves it then.
  const caret = focused ? caretIn(el) : null;
  for (const date of el.querySelectorAll('.at')) date.classList.remove('at');
  if (el.innerHTML === html) {
    shown.set(el, value);
    if (caret) openDates(el);
    return;
  }
  if (focused && composition.active) return;
  const before = el.textContent ?? '';
  el.innerHTML = html;
  shown.set(el, value);
  if (!caret) return;
  if (before !== value) {
    // Text arrived from another device while the caret is here: keep it next to the same letters.
    let same = 0;
    while (same < before.length && same < value.length && before[same] === value[same]) same++;
    const shift = value.length - before.length;
    if (caret.start > same) caret.start = Math.max(same, caret.start + shift);
    if (caret.end > same) caret.end = Math.max(same, caret.end + shift);
  }
  setCaret(el, caret.start, caret.end);
  openDates(el);
}

interface Props {
  field: TextField;
  value: string;
  kind: Kind;
  className: string;
  placeholder?: string;
  readOnly?: boolean;
  /** Re-renders date labels after midnight. */
  day: string;
}

export const Editable = memo(function Editable({ field, value, kind, className, placeholder, readOnly, day }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => refreshEditable(ref.current!, value, kind), [value, kind, day]);
  return (
    <div
      ref={ref} className={className} data-field={field} data-kind={kind} data-placeholder={placeholder}
      contentEditable={readOnly ? false : 'plaintext-only'} suppressContentEditableWarning role="textbox" tabIndex={-1}
      aria-label={field === 'note' ? 'Note' : 'Bullet'} spellCheck autoCapitalize="sentences"
    />
  );
});
