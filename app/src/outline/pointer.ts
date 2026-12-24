import { isSearch, linkedId, type Row } from '@swanflowy/core';
import { go, openBullet, setQuery } from '../address.ts';
import { outline } from '../data/engine.ts';
import { isTitle, selectedRows, TITLE } from '../screen.ts';
import { toast, ui } from '../ui.ts';
import { dateAt, isBroken, restoreFromTrash, toggleCollapsed, toggleDoneRows } from './actions.ts';
import { startDrag } from './drag.ts';
import { activeSpot, pick, rowAt, selectBetween, spotOf, type Area } from './spot.ts';

/** Clicks, the menu, dragging bullets, and dragging across them to select. */
export function attachPointer({ root, on }: Area) {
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
    if (e.pointerType !== 'mouse' || isTitle(row) || !spot) return;

    // Dragging the mouse across bullets selects them.
    const over = new AbortController();
    root.addEventListener('pointermove', (m) => {
      const key = document.elementFromPoint(m.clientX, m.clientY)?.closest<HTMLElement>('[data-key]')?.dataset.key;
      const { selection } = ui.get();
      if (!key || key === TITLE || (key === row.key && !selection)) return;
      if (selection?.head !== key) selectBetween(root, row.key, key);
      getSelection()?.removeAllRanges();
      dragged = true;
    }, { signal: over.signal });
    for (const type of ['pointerup', 'pointercancel'] as const) addEventListener(type, () => over.abort(), { signal: over.signal });
  });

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
      if (act === 'open' && (e.metaKey || e.ctrlKey || e.shiftKey)) return; // let the browser open a new tab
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
      const href = link.dataset.href!;
      const id = linkedId(href);
      if (id) {
        if (outline.get(id) && !outline.isDeleted(id)) go(href);
        else toast('That bullet has been deleted');
      } else if (isSearch(href)) go(href);
      else if (/^(https?:|mailto:|tel:)/i.test(href)) window.open(href, '_blank', 'noopener');
      else toast('Only web, mail and phone links can be opened');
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
