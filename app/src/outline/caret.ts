/** Caret positions as plain character offsets into an editable's text. */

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
    if (left <= node.length) return [node, left];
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
 * Remembers where the caret is. What it returns puts it back there, unless something else has the focus by then, or does
 * `otherwise` if that place is gone. On a phone it does nothing, because the keyboard would jump up.
 */
export function keepPlace(otherwise?: () => void): () => void {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || el === document.body || matchMedia('(pointer: coarse)').matches) return () => {};
  const caret = el.isContentEditable ? caretIn(el) : null;
  return () => requestAnimationFrame(() => {
    if (document.activeElement !== document.body) return;
    if (!el.isConnected) return otherwise?.();
    el.focus({ preventScroll: true });
    if (caret) setCaret(el, caret.start, caret.end);
  });
}

/** Whether the caret is on the first (or last) visual line, so an arrow key should leave the bullet. */
export function atEdgeLine(el: HTMLElement, edge: 'first' | 'last'): boolean {
  const text = el.textContent ?? '';
  if (!text) return true;
  const caret = caretRect(el);
  const line = caretRect(el, edge === 'first' ? 0 : text.length);
  return Math.abs(caret.top - line.top) < caret.height / 2;
}

/** Offset of the character closest to a horizontal position on the first or last line. */
export function offsetNear(el: HTMLElement, x: number, edge: 'first' | 'last'): number {
  const length = (el.textContent ?? '').length;
  const line = caretRect(el, edge === 'first' ? 0 : length);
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
  if (!node || !el.contains(node)) return edge === 'first' ? 0 : length;
  const r = document.createRange();
  r.setStart(el, 0);
  r.setEnd(node, offset);
  return r.toString().length;
}
