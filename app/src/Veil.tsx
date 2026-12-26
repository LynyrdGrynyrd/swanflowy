import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Row } from '@swanflowy/core';
import { outline, useOutlineVersion } from './data/engine.ts';
import { stops } from './focus.ts';
import { keepPlace } from './outline/caret.ts';
import { rowOf } from './screen.ts';

/** The boxes that are open, the top one last. */
const boxes: { box: HTMLElement; goBack: () => void }[] = [];
export const isCovered = () => boxes.length > 0;

/**
 * Whoever presses twice at once means one thing. When the first press opened or closed a box, or went to another page, the
 * second one would be for whatever is there now: the date that was only looked at would be another one.
 */
export function onePress() {
  let last = { x: 0, y: 0, at: -Infinity, box: boxes.at(-1), page: '' };
  const onClick = (e: MouseEvent) => {
    if (!e.detail) return; // a key, or the app itself
    const now = { x: e.clientX, y: e.clientY, at: e.timeStamp, box: boxes.at(-1), page: location.hash };
    if (now.at - last.at < 500 && Math.hypot(now.x - last.x, now.y - last.y) < 30 && (now.box !== last.box || now.page !== last.page)) {
      e.preventDefault();
      e.stopPropagation();
    } else last = now;
  };
  document.addEventListener('click', onClick, true);
  return () => document.removeEventListener('click', onClick, true);
}

/** For what lies over the page, as long as it is there: the focus goes in, stays in, and goes back to where it was. Esc closes it. */
export function useFocusIn(box: RefObject<HTMLElement | null>, escape: () => void) {
  const latest = useRef(escape);
  latest.current = escape;
  // Before anything inside takes the focus. When this one takes the place of another, that one knows where to go back to.
  const [goBack] = useState(() => keepPlace(boxes.at(-1)?.goBack));
  // Wherever the focus is. What is inside may want the key first.
  useEffect(() => {
    const me = { box: box.current!, goBack };
    boxes.push(me);
    const dialog = me.box.matches('[role=dialog]') ? me.box : me.box.querySelector<HTMLElement>('[role=dialog]');
    dialog?.setAttribute('aria-modal', 'true');
    // On a phone most of them begin without the keyboard, and so without a field that has the focus.
    if (dialog && !dialog.contains(document.activeElement)) {
      dialog.tabIndex = -1;
      dialog.focus({ preventScroll: true });
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || boxes.at(-1) !== me) return;
      if (e.key === 'Escape') latest.current();
      else if (e.key === 'Tab') {
        const inside = stops(me.box);
        const [end, start] = e.shiftKey ? [inside[0], inside.at(-1)] : [inside.at(-1), inside[0]];
        const at = document.activeElement as HTMLElement;
        // Before a title that only was given the focus, there is nothing but the page behind.
        if (inside.length && me.box.contains(at) && at !== end && !(e.shiftKey && at.tabIndex < 0)) return;
        start?.focus();
      } else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      boxes.splice(boxes.indexOf(me), 1);
      goBack();
      document.removeEventListener('keydown', onKey);
    };
  }, []);
}

/**
 * Covers the page behind a dialog or menu. It closes on the click, not on the press before it: otherwise the click of a
 * tap would land on whatever is underneath. Once something was typed in a `form`, a tap beside it does nothing.
 */
export function Veil({ close, escape = close, clear, form, children }: { close: () => void; escape?: () => void; clear?: boolean; form?: boolean; children: React.ReactNode }) {
  const pressed = useRef(false);
  const typed = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  useFocusIn(box, escape);
  return (
    <div className={`veil${clear ? ' clear' : ''}`} ref={box} onPointerDown={(e) => { pressed.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (pressed.current && e.target === e.currentTarget && !typed.current) close(); }}
      onChange={form ? () => { typed.current = true; } : undefined}
      onContextMenu={clear ? (e) => { e.preventDefault(); close(); } : undefined}>
      {children}
    </div>
  );
}

/**
 * The row that a box is about. It can go away meanwhile, for example when another device deletes it. The box closes then: Undo
 * and Back would still be for it.
 */
export function useRowOf(key: string | null | undefined, close: () => void): Row | undefined {
  useOutlineVersion();
  const row = key ? rowOf(key) : undefined;
  const isGone = !!key && !(row && outline.get(row.cid));
  useEffect(() => { if (isGone) close(); }, [isGone]);
  return isGone ? undefined : row;
}
