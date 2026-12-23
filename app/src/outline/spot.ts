import type { Row, TextField } from '@swanflowy/core';
import { rowOf } from '../screen.ts';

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

/** The bullet above or below in the order of the page, boards included. */
export function rowBeside(root: ParentNode, key: string, dir: -1 | 1): Spot | null {
  const all = [...root.querySelectorAll<HTMLElement>('[data-field=text]')];
  const own = editableOf(root, key, 'text');
  return own && spotOf(all[all.indexOf(own) + dir] ?? null);
}
