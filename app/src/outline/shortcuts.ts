import { siblingsBetween, type Row, type TextField } from '@swanflowy/core';
import { hasMod, hasMove } from '../keys.ts';
import { focusLater, isTitle, live, placeOf, rowOf, selectedRows, TITLE } from '../screen.ts';
import { openBox, say, ui } from '../ui.ts';
import { duplicateRows, indentRows, outdentRows, removeRows, shiftRows, toggleCollapsed, toggleDoneRows, toggleMark } from './actions.ts';
import { atEdgeLine, caretIn, caretRect, endIn, offsetNear, selectAll, setCaret } from './caret.ts';
import { editNote } from './commands.ts';
import { openLinkAt } from './links.ts';
import { beyond, editableOf, rowAt, rowBeside, selectBetween, spotOf, textBeside, topOf, type Area, type Spot } from './spot.ts';
import { suggestKey } from './suggest.ts';
import { join, pressEnter, removeDate } from './typing.ts';

/** How far across the arrows up and down set out from. A short line on the way does not change that, but all else does. */
let across: number | null = null;

/** To the line above or below, at about the same place across. */
function moveCaret(root: HTMLElement, spot: Spot, dir: -1 | 1, x: number) {
  const { row, field } = spot;
  const own = (f: TextField) => editableOf(root, row.key, f);
  const beside = () => {
    const to = rowBeside(root, row.key, dir);
    // In a table, to the cell that is nearest.
    const away = (el: Element) => { const { left, right } = el.closest('.cell')!.getBoundingClientRect(); return Math.max(left - x, x - right); };
    const cells = [...(to?.el.closest('tr')?.querySelectorAll<HTMLElement>('[data-field=text]') ?? [])].sort((a, b) => away(a) - away(b));
    return cells[0] ? spotOf(cells[0]) : to;
  };
  let to: HTMLElement | null;
  if (dir > 0) to = (field === 'text' ? own('note') : null) ?? beside()?.el ?? null;
  else if (field === 'note') to = own('text');
  else {
    const above = beside();
    to = above && (editableOf(root, above.row.key, 'note') ?? above.el);
  }
  if (!to) {
    if (dir > 0) setCaret(spot.el, endIn(spot.el));
    return;
  }
  to.focus();
  setCaret(to, offsetNear(to, x, dir > 0 ? 'first' : 'last'));
  to.scrollIntoView({ block: 'nearest' });
}

/** Keys pressed while the caret is in a text. */
export function attachTextKeys({ root, on, signal }: Area) {
  document.addEventListener('pointerdown', () => { across = null; }, { signal });
  on('keydown', (e) => {
    const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!dir || e.shiftKey || e.altKey || hasMod(e)) across = null;
    const spot = spotOf(e.target);
    if (!spot || e.isComposing || e.keyCode === 229) return;
    if (suggestKey(e.key)) return e.preventDefault();
    const { el, row, field } = spot;
    const caret = caretIn(el);
    const mod = hasMod(e);
    const length = (el.textContent ?? '').length;
    const end = endIn(el);
    const handled = (): boolean => {
      if (e.key === 'Enter') {
        if (mod) toggleDoneRows([row]);
        else if (e.altKey && !e.shiftKey) openLinkAt(spot);
        else if (e.shiftKey) {
          if (field === 'note') focusLater({ id: row.id, key: row.key, at: 'end' });
          else editNote(row);
        } else pressEnter(spot);
        return true;
      }
      if (e.key === 'Tab' && !mod && !e.altKey) {
        (e.shiftKey ? outdentRows : indentRows)([row]);
        return true;
      }
      // On a quiet page it ends that, and the caret stays.
      if (e.key === 'Escape' && !ui.get().quiet) {
        el.blur();
        selectBetween(root, row.key, row.key);
        return true;
      }
      if (e.key === 'Backspace' && mod && e.shiftKey) {
        removeRows([row], (placeOf(row)?.column ? textBeside : rowBeside)(root, row.key, -1)?.row ?? rowOf(TITLE));
        return true;
      }
      if (e.key === 'Backspace' && caret && !mod && !e.altKey && caret.start === 0 && caret.end === 0) return join(root, spot, false);
      if ((e.key === 'Backspace' || e.key === 'Delete') && caret && !mod && !e.altKey && removeDate(spot, caret, e.key === 'Delete')) return true;
      if (e.key === 'Delete' && caret && !mod && caret.start === caret.end && caret.start === length) return join(root, spot, true);

      if (dir && mod && !e.shiftKey && !e.altKey) {
        toggleCollapsed(row, dir > 0);
        return true;
      }
      if (dir && hasMove(e)) {
        shiftRows([row], dir);
        return true;
      }
      if (dir && !e.shiftKey && !mod && !e.altKey) across ??= caretRect(el, dir < 0 ? caret?.start : caret?.end).left;
      if (dir && !mod && !e.altKey && atEdgeLine(el, dir < 0 ? 'first' : 'last')) {
        if (e.shiftKey) {
          if (isTitle(row) || !caret) return false;
          // First reach the end of the text, then start selecting whole bullets.
          if (field === 'note' || (dir < 0 ? caret.start > 0 : caret.end < end)) return false;
          selectBetween(root, row.key, row.key);
          return true;
        }
        moveCaret(root, spot, dir, across!);
        return true;
      }
      if (caret && caret.start === caret.end && !e.shiftKey && !mod && !e.altKey) {
        if (e.key === 'ArrowLeft' && caret.start === 0) {
          const to = field === 'note' ? editableOf(root, row.key, 'text') : textBeside(root, row.key, -1)?.el;
          if (to) {
            to.focus();
            setCaret(to, endIn(to));
          }
          return true;
        }
        if (e.key === 'ArrowRight' && caret.start >= end) {
          const to = (field === 'text' && editableOf(root, row.key, 'note')) || textBeside(root, row.key, 1)?.el;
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
        if (e.key.toLowerCase() === 'a' && !e.shiftKey) {
          // First all of the text, with its dates; then the bullet; then the page.
          if (caret.start > 0 || caret.end < length) selectAll(el);
          else if (!isTitle(row)) selectBetween(root, row.key, row.key);
          return true;
        }
        if (e.key.toLowerCase() === 'd' && !e.shiftKey) {
          duplicateRows([row]);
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

/** Keys pressed on a photo or a file. Tab only stops once at each, and the arrows go on to what else can be done with it. Escape goes back to the text. */
export function attachFileKeys({ on }: Area) {
  on('keydown', (e) => {
    const target = e.target as HTMLElement;
    const files = target.closest('.files');
    const row = files && rowAt(files);
    if (!row || target.matches('audio')) return;
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step) {
      const all = [...files.querySelectorAll<HTMLElement>('button, [role=button]')];
      all[all.indexOf(target) + step]?.focus();
    } else if (e.key === 'Escape') focusLater({ id: row.id, key: row.key, at: 'end' });
    else if (target.matches('img') && (e.key === 'Enter' || e.key === ' ')) target.click();
    else return;
    e.preventDefault();
  });
}

/** Then writing goes on in the bullet above, or else in what comes next. */
export function removeSelected(root: HTMLElement, rows: Row[]) {
  const above = beyond(root, rows[0]!, -1);
  removeRows(rows, above ?? beyond(root, rows.at(-1)!, 1), above ? 'end' : 0);
}

/** Keys pressed while whole bullets are selected. */
export function attachSelectionKeys({ root, signal }: Area) {
  const selectionKey = (e: KeyboardEvent) => {
    const { selection } = ui.get();
    // A checkbox or a slider that has the focus needs Space and the arrows for itself.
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
        let next = rowBeside(root, head.key, dir)?.row;
        const between = next && siblingsBetween(live.layout.byKey.values(), live.layout.byKey.get(selection.anchor)!, next);
        // What is inside of a selected one goes along already.
        if (between?.length === rows.length && between[0]!.key === rows[0]!.key) next = beyond(root, topOf(head, rows), dir);
        if (next) selectBetween(root, selection.anchor, next.key);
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
            else say('Nothing selected');
          }
          return true;
        case 'Tab':
          (e.shiftKey ? outdentRows : indentRows)(rows);
          return true;
        case 'Backspace':
        case 'Delete':
          removeSelected(root, rows);
          return true;
        case 'd':
        case 'D': // with Caps Lock
          if (!mod || e.shiftKey) return false;
          duplicateRows(rows);
          return true;
        case 'a':
        case 'A': {
          // Not `rows`: those of a board are not in it.
          const all = [...live.layout.byKey.values()].filter((r) => !r.parent);
          if (!mod || e.shiftKey || !all.length) return false;
          // It ends at the first one: the last may not be drawn yet, and Shift with an arrow goes on from there.
          selectBetween(root, all.at(-1)!.key, all[0]!.key, false);
          return true;
        }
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
