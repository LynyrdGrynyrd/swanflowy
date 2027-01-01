import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { Row } from '@swanflowy/core';
import { outline, useOutlineVersion } from './data/engine.ts';
import { stops } from './focus.ts';
import { keepPlace } from './outline/caret.ts';
import { rowOf } from './screen.ts';

/** Give the writer a chance to save a draft before a reload. The disk watcher covers submitted edits. */
export function useDraftWarning(pending: boolean) {
  useEffect(() => {
    if (!pending) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [pending]);
}

/** The boxes that are open, the top one last. */
const boxes: { box: HTMLElement; goBack: () => void }[] = [];
export const isCovered = () => boxes.length > 0;

/** The box that is open and the page behind it. */
const place = () => ({ box: boxes.at(-1), page: location.hash });
const isSame = (a: ReturnType<typeof place>, b: ReturnType<typeof place>) => a.box === b.box && a.page === b.page;

/**
 * Whoever presses twice at once means one thing. When the first press opened or closed a box, or went to another page, the
 * second one would be for whatever is there now: the date that was only looked at would be another one.
 */
export function onePress() {
  let last: { x: number; y: number; at: number; from: ReturnType<typeof place>; to?: ReturnType<typeof place> } | undefined;
  const onClick = (e: MouseEvent) => {
    if (!e.detail) return; // a key, or the app itself
    const now = place();
    const near = (e as PointerEvent).pointerType === 'touch' ? 30 : 5; // a finger does not come down in the same place
    // The second one can come before it is known where the first one led to. Then it led here.
    if (last && e.timeStamp - last.at < 500 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < near && !isSame(last.from, now) && isSame(last.to ?? now, now)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const press: typeof last = { x: e.clientX, y: e.clientY, at: e.timeStamp, from: now };
    last = press;
    setTimeout(() => { press.to = place(); });
  };
  document.addEventListener('click', onClick, true);
  return () => document.removeEventListener('click', onClick, true);
}

/** For what lies over the page, as long as it is there: the focus goes in, stays in, and goes back to where it was. Esc closes it. */
export function useFocusIn(box: RefObject<HTMLElement | null>, escape: () => void, canReturn = () => true) {
  const latest = useRef(escape);
  latest.current = escape;
  // Before anything inside takes the focus. When this one takes the place of another, that one knows where to go back to.
  const [goBack] = useState(() => keepPlace(boxes.at(-1)?.goBack));
  // An asynchronously loaded dialog can receive Escape as soon as it is painted.
  useLayoutEffect(() => {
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
      if (canReturn()) goBack();
      // The focus says nothing when it goes back to no place in particular.
      if (!isCovered()) document.dispatchEvent(new Event('uncovered'));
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
