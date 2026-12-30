import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { Row, TableRow } from '@swanflowy/core';
import { live, peekFocus } from '../screen.ts';
import { useStore } from '../store.ts';
import { ui } from '../ui.ts';

const PAGE = 32;
const open = new WeakMap<Element, () => void>();

/** An arrow key can cross a gap before scrolling has revealed the next page. */
export function drawGap(el: Element) {
  const draw = open.get(el);
  if (draw) flushSync(draw);
}

/** A table or one board column. Keep editors as direct siblings with stable keys. An insertion
 * from another device must not remount a focused editor when it crosses a page boundary. */
export function useGrid<T extends Row | TableRow>(rows: T[], columns = 0) {
  const large = rows.length > 3 * PAGE;
  const editing = useStore(ui, (s) => large ? s.editing?.key : undefined);
  const [all, setAll] = useState(false);
  const [paper, setPaper] = useState(false);
  const [near, setNear] = useState(new Set<number>());
  useLayoutEffect(() => {
    if (!large) return;
    const print = () => flushSync(() => setPaper(true));
    const done = () => setPaper(false);
    addEventListener('beforeprint', print);
    addEventListener('afterprint', done);
    return () => {
      removeEventListener('beforeprint', print);
      removeEventListener('afterprint', done);
    };
  }, [large]);

  const { watch, heights } = useMemo(() => {
    const heights = new Map<number, number>();
    if (!large) return { heights };
    const visible = new Set<HTMLElement>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        // A file control may have focus instead of a text editor. Let audio play past the edge.
        if (el.isConnected && (entry.isIntersecting || el.querySelector('audio, .lifted, .files :focus'))) visible.add(el);
        else visible.delete(el);
        if (!el.hasAttribute('data-gap')) heights.set(Number(el.dataset.at), entry.boundingClientRect.height);
      }
      const next = new Set(Array.from(visible, (el) => Math.floor(Number(el.dataset.at) / PAGE)));
      setNear((was) => was.size === next.size && [...was].every((n) => next.has(n)) ? was : next);
    }, { rootMargin: '900px' });
    const watch = (el: HTMLElement | null) => {
      if (!el) return;
      if (el.hasAttribute('data-gap')) {
        open.set(el, () => setNear((was) => new Set(was).add(Number(el.dataset.at) / PAGE)));
      }
      observer.observe(el);
      return () => {
        visible.delete(el);
        observer.unobserve(el);
        open.delete(el);
      };
    };
    return { watch, heights };
  }, [large]);

  function draw(render: (line: T, at: number, props: { ref?: typeof watch; 'data-at'?: number }) => ReactNode) {
    const focus = peekFocus();
    const { selection } = ui.get();
    const key = focus?.key && live.layout.byKey.has(focus.key) ? focus.key : null;
    const wanted = (r: Row) => r.key === editing || r.key === selection?.head || r.key === selection?.anchor ||
      (key ? r.key === key : r.id === focus?.id);
    const out: ReactNode[] = [];
    for (let from = 0; from < rows.length; from += PAGE) {
      const part = rows.slice(from, from + PAGE);
      // A short final page can slip below the bottom as the preceding rows acquire their real heights.
      const tail = part.length < PAGE && near.has(from / PAGE - 1);
      const show = tail || !from || !large || all || paper || near.has(from / PAGE) ||
        part.some((line) => 'cells' in line ? wanted(line.row) || line.cells.some(wanted) : wanted(line));
      if (show) {
        part.forEach((line, i) => out.push(render(line, from + i, large ? { ref: watch, 'data-at': from + i } : {})));
      } else {
        // Remember measured heights for wrapped text and attachments. A card's grid gap is 7px.
        const height = part.reduce((sum, _, i) => sum + (heights.get(from + i) ?? (columns ? 34 : 41)) + (columns || !i ? 0 : 7), 0);
        const props = { 'data-at': from, 'data-gap': '', ref: watch, 'aria-hidden': true };
        out.push(columns
          ? <tr key={'gap ' + from} {...props}><td colSpan={columns} style={{ height }} /></tr>
          : <div key={'gap ' + from} {...props} style={{ height }} />);
      }
    }
    return out;
  }

  const more = large && !all && !paper && <button className="add" onClick={() => setAll(true)}>
    Show all {rows.length} {columns ? 'rows' : 'cards'}
  </button>;
  return { draw, more };
}
