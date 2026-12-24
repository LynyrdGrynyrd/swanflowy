import { useEffect, useRef, useState } from 'react';
import { keepPlace } from './outline/caret.ts';

/** The boxes that are open, the top one last. */
const veils: { box: HTMLElement; goBack: () => void }[] = [];
const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select, textarea';

/**
 * Covers the page behind a dialog or menu. It closes on the click, not on the press before it: otherwise the click of a
 * tap would land on whatever is underneath.
 */
export function Veil({ close, escape = close, clear, children }: { close: () => void; escape?: () => void; clear?: boolean; children: React.ReactNode }) {
  const pressed = useRef(false);
  const latest = useRef(escape);
  latest.current = escape;
  const box = useRef<HTMLDivElement>(null);
  // Before anything inside takes the focus. When this one takes the place of another, that one knows where to go back to.
  const [goBack] = useState(() => keepPlace(veils.at(-1)?.goBack));
  // Wherever the focus is. What is inside may want the key first.
  useEffect(() => {
    const me = { box: box.current!, goBack };
    veils.push(me);
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || veils.at(-1) !== me) return;
      if (e.key === 'Escape') latest.current();
      else if (e.key === 'Tab') {
        const inside = [...me.box.querySelectorAll<HTMLElement>(FOCUSABLE)];
        const [end, start] = e.shiftKey ? [inside[0], inside.at(-1)] : [inside.at(-1), inside[0]];
        const at = document.activeElement as HTMLElement;
        // Before a title that only was given the focus, there is nothing but the page behind.
        if (me.box.contains(at) && at !== end && !(e.shiftKey && at.tabIndex < 0)) return;
        start?.focus();
      } else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      veils.splice(veils.indexOf(me), 1);
      goBack();
      document.removeEventListener('keydown', onKey);
    };
  }, []);
  return (
    <div className={`veil${clear ? ' clear' : ''}`} ref={box} onPointerDown={(e) => { pressed.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (pressed.current && e.target === e.currentTarget) close(); }}
      onContextMenu={clear ? (e) => { e.preventDefault(); close(); } : undefined}>
      {children}
    </div>
  );
}
