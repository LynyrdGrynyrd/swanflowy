import { flushSync } from 'react-dom';
import { ROOT, type Row } from '@swanflowy/core';
import { live, TITLE } from '../screen.ts';
import { ui } from '../ui.ts';

/** Movement that shows where things come from and go to. It is only for the eye: everything is already in its place. */

const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const textOf = (key: string) => document.querySelector<HTMLElement>(`.outline [data-key="${CSS.escape(key)}"] .text`);

let from: { id: string; box: DOMRect; size: number } | null = null;

/** Before another bullet is opened: where the one that both pages show is now. */
export function depart(root: string, next: string) {
  from = null;
  if (root === next || calm()) return;
  // Going in, it is a row that becomes the title. Going out, the title becomes a row again.
  const row = [...live.layout.byKey.values()].find((r) => r.cid === next);
  const el = row ? textOf(row.key) : root !== ROOT ? textOf(TITLE) : null;
  if (el) from = { id: row ? next : root, box: el.getBoundingClientRect(), size: parseFloat(getComputedStyle(el).fontSize) };
}

/** After it is drawn: lets that bullet move from there to where it is now, and the rest appear. */
export function arrive(root: string) {
  const start = from;
  from = null;
  if (!start) return;
  const row = [...live.layout.byKey.values()].find((r) => r.cid === start.id);
  const el = start.id === root ? textOf(TITLE) : row && textOf(row.key);
  if (!el) return;
  const box = el.getBoundingClientRect();
  if (box.bottom < 0 || box.top > innerHeight) return;
  const mover = el.closest<HTMLElement>('[data-key]')!;
  const scale = start.size / parseFloat(getComputedStyle(el).fontSize);
  const at = mover.getBoundingClientRect();
  mover.animate([{
    transformOrigin: `${box.left - at.left}px ${box.top - at.top}px`,
    transform: `translate(${start.box.left - box.left}px, ${start.box.top - box.top}px) scale(${scale})`,
  }, { transformOrigin: `${box.left - at.left}px ${box.top - at.top}px`, transform: 'none' }], { duration: 240, easing: EASE });
  for (const other of onScreen(document.querySelectorAll<HTMLElement>('.outline > .rows > *, .outline > :is(.board, .table)'))) {
    if (other !== mover) other.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' });
  }
}

/** What was just unfolded slides out from under its bullet. */
export function unfolded(row: Row) {
  if (calm()) return;
  requestAnimationFrame(() => {
    const start = textOf(row.key)?.closest('.row');
    const inside: HTMLElement[] = [];
    for (let el = start?.nextElementSibling; el instanceof HTMLElement; el = el.nextElementSibling) {
      if (Number(el.style.getPropertyValue('--depth')) <= row.depth) break;
      inside.push(el);
      if (inside.length === 80) break;
    }
    for (const el of onScreen(inside)) {
      el.animate([{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], { duration: 160, easing: EASE });
    }
  });
}

/** An entry of a list closes the gap, and shows its tick for a moment before that when it is done. `entry` is about to be taken out. */
export function leave(entry: HTMLElement, done = true) {
  if (calm()) return;
  const [parent, next, height] = [entry.parentElement!, entry.nextSibling, entry.offsetHeight];
  const ghost = entry.cloneNode(true) as HTMLElement;
  ghost.inert = true;
  delete ghost.dataset.id;
  requestAnimationFrame(() => {
    if (entry.isConnected || !parent.isConnected) return;
    parent.insertBefore(ghost, next?.parentNode === parent ? next : null);
    ghost.offsetHeight; // so that the tick is drawn, instead of being there from the start
    ghost.classList.toggle('done', done);
    ghost.querySelector('.check')?.setAttribute('aria-checked', String(done));
    const gone = { height: '0', paddingBlock: '0', opacity: 0, borderColor: 'transparent' };
    ghost.style.overflow = 'hidden';
    ghost.animate([{ height: `${height}px` }, gone], { duration: 220, delay: done ? 260 : 0, easing: 'ease-in-out', fill: 'forwards' })
      .finished.finally(() => ghost.remove());
  });
}

/** Leaves only the page, or brings back what is around it. One dissolves into the other, and what is being read stays where it is. */
export function setQuiet(quiet: boolean) {
  const change = () => {
    const topOf = (el: Element) => el.getBoundingClientRect().top;
    // The bullet with the caret, or else the first one, if it begins on the screen.
    const seen = scrollY > 0 && [document.activeElement?.closest('.outline [data-key]'), ...document.querySelectorAll('.outline [data-key]')]
      .find((el) => el && topOf(el) > 50 && topOf(el) < innerHeight);
    const top = seen && topOf(seen);
    flushSync(() => ui.set({ quiet }));
    if (seen) scrollBy(0, topOf(seen) - (top as number));
  };
  // In a hidden window it changes without being shown.
  if (!calm() && document.startViewTransition) document.startViewTransition(change).ready.catch(() => {});
  else change();
}

function* onScreen(all: Iterable<HTMLElement>) {
  for (const el of all) {
    const { top, bottom } = el.getBoundingClientRect();
    if (top > innerHeight) return;
    if (bottom > 0) yield el;
  }
}
