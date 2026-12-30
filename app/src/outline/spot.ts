import type { Row, TextField } from '@swanflowy/core';
import { rowOf, selectedRows, takeFocus, TITLE } from '../screen.ts';
import { say, ui } from '../ui.ts';
import { drawGap } from './Grid.tsx';
import { nameOf } from './names.ts';

/** The part of the page with the outline in it, and how to listen to it for as long as it is there. */
export interface Area {
  root: HTMLElement;
  signal: AbortSignal;
  on: <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void) => void;
}

/** A text on the page that can be edited, and the bullet it belongs to. */
export interface Spot {
  el: HTMLElement;
  row: Row;
  field: TextField;
}

/** The row that something on the page belongs to. */
export const rowAt = (target: EventTarget | null): Row | undefined =>
  rowOf((target instanceof Element && target.closest<HTMLElement>('[data-key]')?.dataset.key) || '');

export function spotOf(target: EventTarget | null): Spot | null {
  const el = target instanceof Element ? target.closest<HTMLElement>('[data-field]') : null;
  const row = el && rowAt(el);
  return row ? { el, row, field: el.dataset.field as TextField } : null;
}

export const activeSpot = () => spotOf(document.activeElement);

export const editableOf = (root: ParentNode, key: string, field: TextField): HTMLElement | null =>
  root.querySelector(`[data-key="${CSS.escape(key)}"]`)
    ?.querySelector<HTMLElement>(`:scope > [data-field=${field}], :scope > .line > .body > [data-field=${field}]`) ?? null;

/** The text before or after this one on the page, boards and tables included. */
export function textBeside(root: ParentNode, key: string, dir: -1 | 1): Spot | null {
  const all = [...root.querySelectorAll<HTMLElement>('[data-field=text], [data-gap]')];
  const own = editableOf(root, key, 'text');
  if (!own) return null;
  const next = all[all.indexOf(own) + dir];
  if (!next?.hasAttribute('data-gap')) return spotOf(next ?? null);
  drawGap(next);
  const texts = [...root.querySelectorAll('[data-field=text]')];
  return spotOf(texts[texts.indexOf(own) + dir] ?? null);
}

/** The bullet above or below. In a table, that is the row above or below. */
export function rowBeside(root: ParentNode, key: string, dir: -1 | 1): Spot | null {
  const line = [...editableOf(root, key, 'text')?.closest('tr')?.children ?? []].filter((cell) => cell.matches('.cell'));
  const to = textBeside(root, rowAt(line.at(dir < 0 ? 0 : -1) ?? null)?.key ?? key, dir);
  return to && spotOf(to.el.closest('tr')?.querySelector('[data-field=text]') ?? to.el);
}

/** The bullet above this one, or the first one below it that is not inside of it. */
export function beyond(root: ParentNode, top: Row, dir: -1 | 1): Row | undefined {
  const inside = dir < 0 ? [] : [...root.querySelectorAll('[data-field=text]')].map((el) => rowAt(el)!).filter((row) => topOf(row, [top]) === top);
  return rowBeside(root, (inside.at(-1) ?? top).key, dir)?.row;
}

/** The selected bullet that this one is, or is inside of. */
export const topOf = (row: Row, rows: Row[]): Row => (row.parent && !rows.includes(row) ? topOf(row.parent, rows) : row);

/** Selects whole bullets, from one to another. The title of the page is not one of them. */
export function selectBetween(root: HTMLElement, anchor: string, head: string, scroll = true) {
  if (anchor === TITLE || head === TITLE) return;
  (document.activeElement as HTMLElement | null)?.blur();
  getSelection()?.removeAllRanges();
  ui.set({ selection: { anchor, head } });
  const rows = selectedRows();
  say(`${nameOf(topOf(rowOf(head)!, rows).cid)}, ${rows.length} selected`);
  // Not the row: Tab goes on from what was scrolled to, and the text of the first row would be next, again and again.
  if (scroll) editableOf(root, head, 'text')?.scrollIntoView({ block: 'nearest' });
}

/** Selects one more bullet by touch, wherever it is, or takes it out again. The first one starts this, without the last it ends. */
export function pick({ key }: Row) {
  const { picked } = ui.get();
  if (!picked) {
    // The keyboard goes away, and does not come back for a caret that was still to be placed.
    (document.activeElement as HTMLElement | null)?.blur();
    takeFocus();
  }
  const keys = new Set(picked);
  if (!keys.delete(key)) keys.add(key);
  ui.set({ selection: null, picked: keys.size ? [...keys] : null });
}
