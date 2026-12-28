import type { Row } from '@swanflowy/core';
import { isForBrowser, openBullet, setQuery } from '../address.ts';
import { outline } from '../data/engine.ts';
import { isTitle, selectedRows, TITLE } from '../screen.ts';
import { ui } from '../ui.ts';
import { dateAt, isBroken, restoreFromTrash, toggleCollapsed, toggleDoneRows } from './actions.ts';
import { startDrag } from './drag.ts';
import { openLink } from './links.ts';
import { activeSpot, pick, rowAt, selectBetween, spotOf, type Area } from './spot.ts';

/** Clicks, the menu, dragging bullets, and dragging across them to select. */
export function attachPointer({ root, on, signal }: Area) {
  let dragged = false;
  on('pointerdown', (e) => {
    dragged = false;
    if (e.button !== 0) return;
    const target = e.target as Element;
    const row = rowAt(target);
    if (!row) return;
    const spot = spotOf(target);
    // A mouse can take a card anywhere, unless its text is being edited.
    const card = e.pointerType === 'mouse' && !e.shiftKey && target.closest('.card') && !target.closest('button') && document.activeElement !== spot?.el;
    if ((card || target.closest('.bullet')) && !isTitle(row)) {
      const rows = selectedRows();
      startDrag(e, root, rows.some((r) => r.key === row.key) ? rows : [row], () => { dragged = true; });
      return;
    }
    if (spot && target.closest('.tag, .date, a.link') && document.activeElement !== spot.el) e.preventDefault(); // handled on click
    if (e.shiftKey && spot && !target.closest('.syn')) {
      const from = activeSpot()?.row.key ?? ui.get().selection?.anchor;
      if (from && from !== row.key && from !== TITLE && !isTitle(row)) {
        e.preventDefault();
        selectBetween(root, from, row.key);
      }
      return;
    }
    if (ui.get().selection && !target.closest('button')) ui.set({ selection: null });
    if (e.pointerType === 'mouse' && !isTitle(row) && (spot || !target.closest('button, a, audio')) && !ui.get().picked) selectFrom(row.key);
  });

  /** Dragging the mouse across bullets selects them. Beside the list, it is about the one at the same height. */
  const keyAt = ({ clientX, clientY }: PointerEvent) => {
    const { left, right } = (root.querySelector('.rows') ?? root).getBoundingClientRect();
    const key = document.elementFromPoint(Math.min(Math.max(clientX, left + 1), right - 1), clientY)?.closest<HTMLElement>('[data-key]')?.dataset.key;
    return key === TITLE ? undefined : key;
  };
  const selectFrom = (anchor?: string, beside?: PointerEvent) => {
    const over = new AbortController();
    document.addEventListener('pointermove', (m) => {
      // On a scrollbar, letting go is not always told.
      if (!(m.buttons & 1)) return over.abort();
      const key = keyAt(m);
      const { selection } = ui.get();
      // In its words, a drag within one bullet is for those. Beside them, a click may shake a little.
      const isStill = beside ? Math.hypot(m.clientX - beside.clientX, m.clientY - beside.clientY) < 4 : key === anchor;
      if (!key || (isStill && !selection)) return;
      if (selection?.head !== key) selectBetween(root, anchor ??= key, key);
      getSelection()?.removeAllRanges();
      // The click at the end of it is not one on a bullet. One beside them is not anyway.
      dragged = !beside;
    }, { signal: over.signal });
    // Safari goes on selecting words meanwhile, and puts the caret in one of them. That would end the selection.
    root.addEventListener('focusin', (f) => {
      if (!ui.get().selection) return;
      f.stopImmediatePropagation();
      (f.target as HTMLElement).blur();
    }, { signal: over.signal, capture: true });
    for (const type of ['pointerup', 'pointercancel'] as const) addEventListener(type, () => over.abort(), { signal: over.signal });
  };
  // Beside the list there are no words to select, and what a browser copies from a list has no levels.
  const shell = root.closest<HTMLElement>('.shell')!;
  shell.addEventListener('pointerdown', (e) => {
    const target = e.target as Element;
    // The menu and the boxes are in there too, and what is selected is what they are about.
    if (target !== shell && (!target.closest('main') || target.closest('.row, header, button, a, input, textarea'))) return;
    if (e.button !== 0 || e.pointerType !== 'mouse' || e.shiftKey || ui.get().picked) return;
    ui.set({ selection: null });
    // From above or below the list it begins at that end, however fast the mouse goes past it.
    const list = root.querySelector('.rows');
    const rows = [...list?.querySelectorAll<HTMLElement>('.row') ?? []];
    const { top, bottom } = (list ?? root).getBoundingClientRect();
    const end = e.clientY < top ? rows[0] : e.clientY > bottom ? rows.at(-1) : undefined;
    selectFrom(end?.dataset.key ?? keyAt(e), e);
  }, { signal });

  const menuAt = (row: Row, x: number, y: number) => ui.set({ menu: { key: row.key, x, y } });
  on('contextmenu', (e) => {
    const target = e.target as Element;
    const row = rowAt(target);
    // On text, keep the browser's own menu (spelling, paste).
    if (!row || (!target.closest('.bullet, .toggle') && !ui.get().selection)) return;
    e.preventDefault();
    menuAt(row, e.clientX, e.clientY);
  });

  on('click', (e) => {
    const target = e.target as Element;
    if (dragged) {
      dragged = false;
      return e.preventDefault();
    }
    const row = rowAt(target);
    if (!row) return;
    const act = target.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (ui.get().picked && act !== 'toggle') {
      e.preventDefault();
      if (!isTitle(row)) pick(row);
      return;
    }
    if (act) {
      if (act === 'open' && isForBrowser(e)) return;
      e.preventDefault();
      if (act === 'toggle') toggleCollapsed(row);
      if (act === 'open') openBullet(row.cid);
      if (act === 'done') toggleDoneRows([row]);
      if (act === 'restore-original') restoreFromTrash(row.cid);
      if (act === 'menu') {
        const box = target.closest('[data-act]')!.getBoundingClientRect();
        menuAt(row, box.right, box.bottom);
      }
      return;
    }
    const spot = spotOf(target);
    if (!spot || isBroken(row)) return;
    // While a bullet is being edited its text is just text; use Ctrl/Cmd-click to follow it.
    const editing = document.activeElement === spot.el;
    if (editing && !(e.metaKey || e.ctrlKey) && !target.closest('.date')) return;
    const link = target.closest<HTMLElement>('[data-href]');
    const tag = target.closest<HTMLElement>('[data-tag]');
    const date = target.closest<HTMLElement>('[data-date]');
    if (link) {
      openLink(link.dataset.href!);
    } else if (tag) setQuery(`${tag.dataset.tag} `);
    else if (date) {
      const range = document.createRange();
      range.setStart(spot.el, 0);
      range.setEndBefore(date);
      const seen = outline.get(row.cid)![spot.field];
      const found = dateAt(seen, range.toString().length + 1);
      if (found) ui.set({ datePicker: { key: row.key, field: spot.field, seen, ...found } });
    }
  });
}
