/** Caret positions as plain character offsets into an editable's text. */
import { isLost, placeOf } from '../focus.ts';

export function caretIn(el: HTMLElement): { start: number; end: number } | null {
  const sel = getSelection();
  if (!sel?.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null;
  const upTo = (node: Node, offset: number) => {
    const r = document.createRange();
    r.setStart(el, 0);
    r.setEnd(node, offset);
    return r.toString().length;
  };
  const start = upTo(range.startContainer, range.startOffset);
  return { start, end: range.collapsed ? start : upTo(range.endContainer, range.endOffset) };
}

function locate(el: HTMLElement, offset: number): [Node, number] {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let left = offset;
  let last: Text | null = null;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    // Right behind a date is the start of what follows, and not the end of what its label hides.
    if (left < node.length || (left === node.length && !node.parentElement!.matches('.raw'))) return [node, left];
    left -= node.length;
    last = node;
  }
  return last ? [last, last.length] : [el, 0];
}

export function rangeIn(el: HTMLElement, start: number, end: number): Range {
  const range = document.createRange();
  range.setStart(...locate(el, start));
  range.setEnd(...locate(el, end));
  return range;
}

export function setCaret(el: HTMLElement, start: number, end = start) {
  const sel = getSelection()!;
  sel.removeAllRanges();
  sel.addRange(rangeIn(el, start, end));
}

/**
 * A date is a label with words like "Tomorrow", also in the text that is edited. Only where the caret or the selection
 * is in it, such as when it is typed by hand, it is shown as it is written.
 */
export function openDates(el: HTMLElement) {
  const sel = getSelection();
  const range = sel?.rangeCount ? sel.getRangeAt(0) : null;
  for (const date of el.querySelectorAll('.date')) date.classList.toggle('at', !!range?.intersectsNode(date.firstChild!));
}

/** Everything, with its dates. They have to be open before the browser deletes or copies them. */
export function selectAll(el: HTMLElement) {
  for (let i = 0; i < 2; i++) {
    setCaret(el, 0, (el.textContent ?? '').length);
    openDates(el);
  }
}

/** Where writing goes on: at the end, or in front of the label of a date when that is the last thing. */
export function endIn(el: HTMLElement): number {
  const text = el.textContent ?? '';
  const last = el.lastElementChild;
  if (!last?.matches('.date:not(.at)') || last.nextSibling?.textContent) return text.length;
  return text.slice(0, -last.textContent!.length).trimEnd().length;
}

export function caretRect(el: HTMLElement, offset?: number): DOMRect {
  const range = document.createRange();
  const at = offset ?? caretIn(el)?.start ?? 0;
  range.setStart(...locate(el, at));
  range.collapse(true);
  const rects = range.getClientRects();
  if (rects.length) return rects[rects.length - 1]!;
  const box = el.getBoundingClientRect();
  const line = parseFloat(getComputedStyle(el).lineHeight) || 24;
  return new DOMRect(box.left, box.top, 0, line);
}

/**
 * Remembers where the focus is, with the caret. What it returns puts it back there, unless something else has it by then,
 * or does `otherwise` if that place is gone. On a phone no text gets it back, because the keyboard would jump up.
 */
export function keepPlace(otherwise?: () => void): () => void {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || el === document.body) return () => {};
  const place = placeOf(el);
  const caret = el.isContentEditable ? caretIn(el) : null;
  return () => requestAnimationFrame(() => {
    if (!isLost()) return;
    const to = place();
    if (!to) return otherwise?.();
    if (matchMedia('(pointer: coarse)').matches && (to.isContentEditable || to.matches('input, textarea'))) return;
    to.focus({ preventScroll: true });
    if (caret && to === el) setCaret(el, caret.start, caret.end);
  });
}

/** Whether the caret is on the first (or last) visual line, so an arrow key should leave the bullet. */
export function atEdgeLine(el: HTMLElement, edge: 'first' | 'last'): boolean {
  const text = el.textContent ?? '';
  if (!text) return true;
  const caret = caretRect(el);
  const line = caretRect(el, edge === 'first' ? 0 : endIn(el));
  return Math.abs(caret.top - line.top) < caret.height / 2;
}

/** Offset of the character closest to a horizontal position on the first or last line. */
export function offsetNear(el: HTMLElement, x: number, edge: 'first' | 'last'): number {
  const end = endIn(el);
  const line = caretRect(el, edge === 'first' ? 0 : end);
  const y = line.top + line.height / 2;
  type Legacy = Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
  const doc = document as Legacy;
  const box = el.getBoundingClientRect();
  const px = Math.min(Math.max(x, box.left + 1), box.right - 1);
  const hit = doc.caretPositionFromPoint?.(px, y);
  const [node, offset] = hit ? [hit.offsetNode, hit.offset] : (() => {
    const r = doc.caretRangeFromPoint?.(px, y);
    return [r?.startContainer, r?.startOffset ?? 0] as const;
  })();
  if (!node || !el.contains(node)) return edge === 'first' ? 0 : end;
  const r = document.createRange();
  r.setStart(el, 0);
  const date = (node instanceof Element ? node : node.parentElement)!.closest('.date');
  if (date) r.setEndBefore(date);
  else r.setEnd(node, offset);
  return r.toString().length;
}
