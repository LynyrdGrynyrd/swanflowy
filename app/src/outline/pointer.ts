import { deadlineIn, type Row } from '@swanflowy/core';
import { isForBrowser, openBullet, setQuery } from '../address.ts';
import { outline } from '../data/engine.ts';
import { focusLater, isTitle, placeOf, selectedRows, TITLE } from '../screen.ts';
import { ui } from '../ui.ts';
import { dateAt, isBroken, restoreFromTrash, toggleCollapsed, toggleDoneRows } from './actions.ts';
import { addDate } from './commands.ts';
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
    if ((e.ctrlKey || e.metaKey) && target.closest('[data-href]')) return e.preventDefault();
    const spot = spotOf(target);
    // A mouse can take a card anywhere, unless its text is being edited.
    const card = e.pointerType === 'mouse' && !e.shiftKey && target.closest('.card') && !target.closest('button') && document.activeElement !== spot?.el;
    // Of a table, whole rows can be dragged. A cell keeps its place.
    if ((card || target.closest('.bullet')) && !isTitle(row) && !placeOf(row)?.column) {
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

  /** The bullet under the mouse. Beside the list, it is the one at the same height. */
  const keyAt = ({ clientX, clientY }: PointerEvent) => {
    const { left, right } = (root.querySelector('.rows') ?? root).getBoundingClientRect();
    return document.elementFromPoint(Math.min(Math.max(clientX, left + 1), right - 1), clientY)?.closest<HTMLElement>('.row')?.dataset.key;
  };
  /** The first or the last bullet when the mouse is above or below the list, however fast it went past that. */
  const endAt = ({ clientY }: PointerEvent) => {
    const { top, bottom } = (root.querySelector('.rows') ?? root).getBoundingClientRect();
    if (clientY >= top && clientY <= bottom) return undefined;
    const rows = root.querySelectorAll<HTMLElement>('.rows .row');
    return rows[clientY < top ? 0 : rows.length - 1]?.dataset.key;
  };
  /** Dragging the mouse across bullets selects them. `beside` is where that began, if it was not on a bullet. */
  const selectFrom = (anchor?: string, beside?: PointerEvent) => {
    const over = new AbortController();
    const startEnd = beside && endAt(beside);
    document.addEventListener('pointermove', (m) => {
      // When the mouse lets go of a scrollbar, the browser does not always say so.
      if (!(m.buttons & 1)) return over.abort();
      const end = endAt(m);
      const key = end ?? keyAt(m);
      const { selection } = ui.get();
      // A drag within one bullet is for its words. One from beside the list has to go a little way first: a click may shake.
      // In the space below the list or above it, there is nothing to select yet.
      const isStill = !beside ? key === anchor : Math.hypot(m.clientX - beside.clientX, m.clientY - beside.clientY) < 4 || (end && end === startEnd);
      if (!key || (isStill && !selection)) return;
      if (selection?.head !== key) selectBetween(root, anchor ??= key, key);
      getSelection()?.removeAllRanges();
      // The click at the end of a drag is not meant for a bullet. After one from beside the list, no bullet gets it anyway.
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
  // A drag can also begin beside the list. What the browser selects by itself then is often nothing, and has no levels when it is copied.
  const shell = root.closest<HTMLElement>('.shell')!;
  shell.addEventListener('pointerdown', (e) => {
    const target = e.target as Element;
    // The menu and the boxes are in the shell too. They are about what is selected, so that has to stay.
    if (target !== shell && (!target.closest('main') || target.closest('.row, header, button, a, input, textarea'))) return;
    if (e.button !== 0 || e.pointerType !== 'mouse' || e.shiftKey || ui.get().picked) return;
    ui.set({ selection: null });
    selectFrom(endAt(e) ?? keyAt(e), e);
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
    // Next to a tall cell there is room below the words.
    if (target.matches('.cell, .cell > .line') && !isBroken(row)) return focusLater({ id: row.id, key: row.key, at: 'end' });
    if (!spot || isBroken(row)) return;
    // While a bullet is being edited its text is just text; use Ctrl/Cmd-click to follow it.
    const editing = document.activeElement === spot.el;
    if (editing && !(e.metaKey || e.ctrlKey) && !target.closest('.date')) return;
    const link = target.closest<HTMLElement>('[data-href]');
    const tag = target.closest<HTMLElement>('[data-tag]');
    const date = target.closest<HTMLElement>('[data-date]');
    if (link) {
      openLink(link.dataset.href!, false, e.ctrlKey || e.metaKey);
    } else if (tag) setQuery(`${tag.dataset.tag} `);
    else if (date) {
      const range = document.createRange();
      range.setStart(spot.el, 0);
      range.setEndBefore(date);
      const node = outline.get(row.cid)!;
      const seen = node[spot.field];
      const found = dateAt(seen, range.toString().length + 1);
      if (found && spot.field === 'note' && found.start === deadlineIn(node)?.start) addDate(row, undefined, true);
      else if (found) ui.set({ datePicker: { key: row.key, field: spot.field, seen, ...found } });
    }
  });
}
