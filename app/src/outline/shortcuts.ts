import type { TextField } from '@swanflowy/core';
import { hasMod, hasMove } from '../keys.ts';
import { focusLater, live, rowOf, selectedRows, TITLE } from '../screen.ts';
import { openBox, ui } from '../ui.ts';
import { duplicateRows, indentRows, outdentRows, removeRows, shiftRows, toggleCollapsed, toggleDoneRows, toggleMark } from './actions.ts';
import { atEdgeLine, caretIn, caretRect, offsetNear, setCaret } from './caret.ts';
import { editNote } from './commands.ts';
import { editableOf, rowBeside, selectBetween, spotOf, type Area, type Spot } from './spot.ts';
import { suggestKey } from './suggest.ts';
import { join, pressEnter } from './typing.ts';

/** To the line above or below, at about the same place across. */
function moveCaret(root: HTMLElement, spot: Spot, dir: -1 | 1, x: number) {
  const { row, field } = spot;
  const own = (f: TextField) => editableOf(root, row.key, f);
  const beside = () => rowBeside(root, spot.row.key, dir);
  let to: HTMLElement | null;
  if (dir > 0) to = (field === 'text' ? own('note') : null) ?? beside()?.el ?? null;
  else if (field === 'note') to = own('text');
  else {
    const above = beside();
    to = above && (editableOf(root, above.row.key, 'note') ?? above.el);
  }
  if (!to) {
    if (dir > 0) setCaret(spot.el, (spot.el.textContent ?? '').length);
    return;
  }
  to.focus();
  setCaret(to, offsetNear(to, x, dir > 0 ? 'first' : 'last'));
  to.scrollIntoView({ block: 'nearest' });
}

/** Keys pressed while the caret is in a text. */
export function attachTextKeys({ root, on }: Area) {
  const select = (anchor: string, head: string) => selectBetween(root, anchor, head);
  on('keydown', (e) => {
    const spot = spotOf(e.target);
    if (!spot || e.isComposing || e.keyCode === 229) return;
    if (suggestKey(e.key)) return e.preventDefault();
    const { el, row, field } = spot;
    const caret = caretIn(el);
    const mod = hasMod(e);
    const isTitle = row.key === TITLE;
    const handled = (): boolean => {
      if (e.key === 'Enter') {
        if (mod) toggleDoneRows([row]);
        else if (e.shiftKey) {
          if (field === 'note') focusLater({ id: row.id, key: row.key, at: 'end' });
          else editNote(row);
        } else pressEnter(spot);
        return true;
      }
      if (e.key === 'Tab' && !mod && !e.altKey) {
        if (!isTitle) (e.shiftKey ? outdentRows : indentRows)([row]);
        return true;
      }
      if (e.key === 'Escape') {
        el.blur();
        if (!isTitle) select(row.key, row.key);
        return true;
      }
      if (e.key === 'Backspace' && mod && e.shiftKey) {
        if (!isTitle) removeRows([row], rowBeside(root, spot.row.key, -1)?.row ?? rowOf(TITLE));
        return true;
      }
      if (e.key === 'Backspace' && caret && !mod && !e.altKey && caret.start === 0 && caret.end === 0) return join(root, spot, false);
      if (e.key === 'Delete' && caret && !mod && caret.start === caret.end && caret.start === (el.textContent ?? '').length) return join(root, spot, true);

      const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
      if (dir && mod && !e.shiftKey && !e.altKey) {
        if (!isTitle) toggleCollapsed(row, dir > 0);
        return true;
      }
      if (dir && hasMove(e)) {
        if (!isTitle) shiftRows([row], dir);
        return true;
      }
      if (dir && !mod && !e.altKey && atEdgeLine(el, dir < 0 ? 'first' : 'last')) {
        if (e.shiftKey) {
          if (isTitle || !caret) return false;
          // First reach the end of the text, then start selecting whole bullets.
          if (field === 'note' || (dir < 0 ? caret.start > 0 : caret.end < (el.textContent ?? '').length)) return false;
          select(row.key, row.key);
          return true;
        }
        moveCaret(root, spot, dir, caretRect(el, dir < 0 ? caret?.start : caret?.end).left);
        return true;
      }
      const length = (el.textContent ?? '').length;
      if (caret && caret.start === caret.end && !e.shiftKey && !mod && !e.altKey) {
        if (e.key === 'ArrowLeft' && caret.start === 0) {
          const to = field === 'note' ? editableOf(root, row.key, 'text') : rowBeside(root, spot.row.key, -1)?.el;
          if (to) {
            to.focus();
            setCaret(to, (to.textContent ?? '').length);
          }
          return true;
        }
        if (e.key === 'ArrowRight' && caret.start === length) {
          const to = (field === 'text' && editableOf(root, row.key, 'note')) || rowBeside(root, spot.row.key, 1)?.el;
          if (to) {
            to.focus();
            setCaret(to, 0);
          }
          return true;
        }
      }
      if (mod && caret && !e.altKey) {
        const mark = e.shiftKey ? { x: '~~', h: '==' }[e.key.toLowerCase()] : { b: '**', i: '*', e: '`' }[e.key.toLowerCase()];
        if (mark) {
          toggleMark(row, field, caret.start, caret.end, mark);
          return true;
        }
        if (e.key.toLowerCase() === 'a' && !e.shiftKey && caret.start === 0 && caret.end === length && !isTitle) {
          select(row.key, row.key);
          return true;
        }
        if (e.key.toLowerCase() === 'd' && !e.shiftKey) {
          if (!isTitle) duplicateRows([row]);
          return true;
        }
      }
      return false;
    };
    if (handled()) {
      e.preventDefault();
      e.stopPropagation();
    }
  });
}

/** Keys pressed while whole bullets are selected. */
export function attachSelectionKeys({ root, signal }: Area) {
  const selectionKey = (e: KeyboardEvent) => {
    const { selection } = ui.get();
    if (!selection || openBox() || (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]'))) return;
    const rows = selectedRows();
    if (!rows.length) return ui.set({ selection: null });
    const mod = hasMod(e);
    const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    const head = live.layout.byKey.get(selection.head)!;
    const handled = (): boolean => {
      if (dir && hasMove(e)) {
        shiftRows(rows, dir);
        return true;
      }
      if (dir && e.shiftKey) {
        const next = rowBeside(root, head.key, dir)?.row;
        if (next && next.key !== TITLE) selectBetween(root, selection.anchor, next.key);
        return true;
      }
      if (dir && mod) {
        for (const r of rows) toggleCollapsed(r, dir > 0);
        return true;
      }
      if (dir) {
        const from = dir < 0 ? rows[0]! : head;
        const to = rowBeside(root, from.key, dir)?.row ?? from;
        ui.set({ selection: null });
        focusLater({ id: to.id, key: to.key, at: 'end' });
        return true;
      }
      switch (e.key) {
        case 'Escape':
        case 'Enter':
          if (mod) toggleDoneRows(rows);
          else {
            ui.set({ selection: null });
            if (e.key === 'Enter') focusLater({ id: head.id, key: head.key, at: 'end' });
          }
          return true;
        case 'Tab':
          (e.shiftKey ? outdentRows : indentRows)(rows);
          return true;
        case 'Backspace':
        case 'Delete':
          removeRows(rows);
          return true;
        case 'd':
          if (mod) duplicateRows(rows);
          return mod;
      }
      return false;
    };
    if (handled()) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  document.addEventListener('keydown', selectionKey, { signal, capture: true });
}
