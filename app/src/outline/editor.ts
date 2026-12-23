import { fromOpml, fromText, toOpml, type Row, type TextField } from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { focusLater, go, live, openBullet, redraw, rowOf, run, setQuery, TITLE, toast, ui } from '../ui.ts';
import {
  attachFiles, dateAt, duplicateRows, enter, indentRows, isBroken, joinUp, outdentRows, pasteTrees, redo, removeRows, replaceText,
  restoreFromTrash, shiftRows, textOf, toggleCollapsed, toggleDoneRows, toggleMark, undo,
} from './actions.ts';
import { atEdgeLine, caretIn, caretRect, offsetNear, setCaret } from './caret.ts';
import { startDrag } from './drag.ts';
import { composition, refreshEditable, shown } from './Editable.tsx';
import { selectedRows } from './OutlineView.tsx';
import { suggestKey, updateSuggest } from './suggest.ts';

const OPML = 'text/x-opml';
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

export const editableOf = (root: ParentNode, key: string, field: TextField): HTMLElement | null => {
  const row = [...root.querySelectorAll<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)][0];
  return row?.querySelector<HTMLElement>(`:scope > [data-field=${field}], :scope > .line > .body > [data-field=${field}]`) ?? null;
};

interface Spot {
  el: HTMLElement;
  row: Row;
  field: TextField;
}

export function spotOf(target: EventTarget | null): Spot | null {
  const el = target instanceof Element ? target.closest<HTMLElement>('[data-field]') : null;
  const key = el?.closest<HTMLElement>('[data-key]')?.dataset.key;
  const row = key === undefined ? undefined : rowOf(key);
  return el && row ? { el, row, field: el.dataset.field as TextField } : null;
}

export const activeSpot = () => spotOf(document.activeElement);

/** Text editables in the order they appear on the page, boards included. */
const texts = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('[data-field=text]')];
const rowBeside = (root: ParentNode, spot: Spot, dir: -1 | 1): Spot | null => {
  const all = texts(root);
  const own = editableOf(root, spot.row.key, 'text');
  return own ? spotOf(all[all.indexOf(own) + dir] ?? null) : null;
};

/** Connects keyboard, pointer, clipboard and input events for everything inside the outline. */
export function attachEditor(root: HTMLElement): () => void {
  const off = new AbortController();
  const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, options: AddEventListenerOptions = {}) =>
    root.addEventListener(type, fn, { ...options, signal: off.signal });

  outline.focusProbe = () => {
    const spot = activeSpot();
    const caret = spot && caretIn(spot.el);
    return spot && caret ? { id: spot.row.id, key: spot.row.key, field: spot.field, at: caret.start } : null;
  };

  // ---- typing -----------------------------------------------------------------

  const store = ({ el, row, field }: Spot) => {
    const node = outline.get(row.cid);
    if (!node) return;
    let v = el.textContent ?? '';
    if (field === 'text' && node.kind !== 'code') v = v.replace(/\s*\n\s*/g, ' ');
    const base = shown.get(el) ?? node[field];
    if (v !== base) {
      live.search?.keep.add(row.id);
      outline.run([{ t: 'text', id: row.cid, f: field, base, v }], { typing: true });
      shown.set(el, v);
    }
    refreshEditable(el, outline.get(row.cid)![field], node.kind === 'code' && field === 'text' ? 'code' : 'bullet');
  };
  on('compositionstart', () => { composition.active = true; });
  on('compositionend', (e) => {
    composition.active = false;
    const spot = spotOf(e.target);
    if (spot) {
      store(spot);
      updateSuggest(spot);
    }
  });
  on('input', (e) => {
    const spot = spotOf(e.target);
    if (!spot) return;
    store(spot);
    updateSuggest(spot);
  });

  const doEnter = (spot: Spot) => {
    const caret = caretIn(spot.el);
    if (!caret) return;
    if (spot.field === 'note') {
      const text = outline.get(spot.row.cid)!.note;
      run([{ t: 'text', id: spot.row.cid, f: 'note', base: text, v: `${text.slice(0, caret.start)}\n${text.slice(caret.end)}` }],
        { id: spot.row.id, key: spot.row.key, field: 'note', at: caret.start + 1 });
      return;
    }
    if (caret.start !== caret.end) {
      const text = outline.get(spot.row.cid)!.text;
      outline.run([{ t: 'text', id: spot.row.cid, f: 'text', base: text, v: text.slice(0, caret.start) + text.slice(caret.end) }]);
    }
    enter(spot.row, caret.start);
  };
  const join = (spot: Spot, forward: boolean): boolean => {
    if (spot.field === 'note') {
      if (outline.get(spot.row.cid)!.note) return false;
      focusLater({ id: spot.row.id, key: spot.row.key, at: 'end' });
      ui.set({ editing: { key: spot.row.key, field: 'text' } });
      return true;
    }
    const other = rowBeside(root, spot, forward ? 1 : -1);
    if (forward) return other !== null && spot.row.key !== TITLE && !outline.get(spot.row.cid)!.note && joinUp(other.row, spot.row);
    return joinUp(spot.row, other?.row);
  };
  // Phone keyboards announce Enter and Backspace this way instead of through keydown.
  on('beforeinput', (e) => {
    const spot = spotOf(e.target);
    if (!spot) return;
    if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') {
      e.preventDefault();
      if (!suggestKey('Enter')) doEnter(spot);
    } else if (e.inputType === 'deleteContentBackward') {
      const caret = caretIn(spot.el);
      if (caret && caret.start === 0 && caret.end === 0 && join(spot, false)) e.preventDefault();
    } else if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
      e.preventDefault();
      if (e.inputType === 'historyUndo') undo();
      else redo();
    }
  });

  // ---- keys -----------------------------------------------------------------------

  const editNote = ({ row }: Spot) => {
    ui.set({ editing: { key: row.key, field: 'note' } });
    focusLater({ id: row.id, key: row.key, field: 'note' });
  };

  const moveCaret = (spot: Spot, dir: -1 | 1, x: number) => {
    const { row, field } = spot;
    const own = (f: TextField) => editableOf(root, row.key, f);
    const beside = () => rowBeside(root, spot, dir);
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
  };

  const select = (anchor: string, head: string) => {
    (document.activeElement as HTMLElement | null)?.blur();
    getSelection()?.removeAllRanges();
    ui.set({ selection: { anchor, head } });
    root.querySelector(`[data-key="${CSS.escape(head)}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  on('keydown', (e) => {
    const spot = spotOf(e.target);
    if (!spot || e.isComposing || e.keyCode === 229) return;
    if (suggestKey(e.key)) return e.preventDefault();
    const { el, row, field } = spot;
    const caret = caretIn(el);
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const isTitle = row.key === TITLE;
    const handled = (): boolean => {
      if (e.key === 'Enter') {
        if (mod) toggleDoneRows([row]);
        else if (e.shiftKey) {
          if (field === 'note') focusLater({ id: row.id, key: row.key, at: 'end' });
          else editNote(spot);
        } else doEnter(spot);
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
        if (!isTitle) removeRows([row], rowBeside(root, spot, -1)?.row ?? rowOf(TITLE));
        return true;
      }
      if (e.key === 'Backspace' && caret && !mod && !e.altKey && caret.start === 0 && caret.end === 0) return join(spot, false);
      if (e.key === 'Delete' && caret && !mod && caret.start === caret.end && caret.start === (el.textContent ?? '').length) return join(spot, true);

      const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
      if (dir && mod && !e.shiftKey && !e.altKey) {
        if (!isTitle) toggleCollapsed(row, dir > 0);
        return true;
      }
      if (dir && e.shiftKey && (isMac ? e.metaKey || e.altKey : e.altKey)) {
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
        moveCaret(spot, dir, caretRect(el, dir < 0 ? caret?.start : caret?.end).left);
        return true;
      }
      const length = (el.textContent ?? '').length;
      if (caret && caret.start === caret.end && !e.shiftKey && !mod && !e.altKey) {
        if (e.key === 'ArrowLeft' && caret.start === 0) {
          const to = field === 'note' ? editableOf(root, row.key, 'text') : rowBeside(root, spot, -1)?.el;
          if (to) {
            to.focus();
            setCaret(to, (to.textContent ?? '').length);
          }
          return true;
        }
        if (e.key === 'ArrowRight' && caret.start === length) {
          const to = (field === 'text' && editableOf(root, row.key, 'note')) || rowBeside(root, spot, 1)?.el;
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

  // ---- whole bullets selected ----------------------------------------------------------

  const selectionKey = (e: KeyboardEvent) => {
    const { selection, picker, menu, help } = ui.get();
    if (!selection || picker || menu || help || (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]'))) return;
    const rows = selectedRows();
    if (!rows.length) return ui.set({ selection: null });
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const dir = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    const head = live.layout.byKey.get(selection.head)!;
    const handled = (): boolean => {
      if (dir && e.shiftKey && (isMac ? e.metaKey || e.altKey : e.altKey)) {
        shiftRows(rows, dir);
        return true;
      }
      if (dir && e.shiftKey) {
        const here = editableOf(root, head.key, 'text');
        const next = here && rowBeside(root, { el: here, row: head, field: 'text' }, dir);
        if (next && next.row.key !== TITLE) select(selection.anchor, next.row.key);
        return true;
      }
      if (dir && mod) {
        for (const r of rows) toggleCollapsed(r, dir > 0);
        return true;
      }
      if (dir) {
        const from = dir < 0 ? rows[0]! : head;
        const here = editableOf(root, from.key, 'text');
        const next = here && rowBeside(root, { el: here, row: from, field: 'text' }, dir);
        const to = next?.row ?? from;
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
  document.addEventListener('keydown', selectionKey, { signal: off.signal, capture: true });

  const copy = (e: ClipboardEvent) => {
    if (!ui.get().selection || (e.target instanceof Element && e.target.closest('input, textarea'))) return;
    const rows = selectedRows();
    if (!rows.length) return;
    e.preventDefault();
    e.clipboardData?.setData('text/plain', textOf(rows));
    // For pasting here: with attachments and all. A copy does not go into the sidebar once more.
    const opml = toOpml(outline, rows.map((r) => r.id));
    e.clipboardData?.setData(OPML, e.type === 'cut' ? opml : opml.replaceAll(' _starred="true"', ''));
    if (e.type === 'cut') removeRows(rows);
    else toast(`Copied ${rows.length} bullet${rows.length > 1 ? 's' : ''}`, undefined, 2000);
  };
  document.addEventListener('copy', copy, { signal: off.signal });
  document.addEventListener('cut', copy, { signal: off.signal });

  on('paste', (e) => {
    const spot = spotOf(e.target);
    const data = e.clipboardData;
    if (!spot || !data) return;
    e.preventDefault();
    if (data.files.length) return void attachFiles(spot.row, data.files);
    const opml = data.getData(OPML);
    if (opml && spot.field === 'text' && outline.get(spot.row.cid)!.kind !== 'code') return pasteTrees(spot.row, fromOpml(opml));
    const text = data.getData('text/plain').replace(/\r\n?/g, '\n');
    const caret = caretIn(spot.el);
    if (!text || !caret) return;
    const node = outline.get(spot.row.cid)!;
    if (spot.field === 'text' && node.kind !== 'code' && text.trim().includes('\n')) return pasteTrees(spot.row, fromText(text));
    const isUrl = /^https?:\/\/\S+$/.test(text.trim());
    const picked = node[spot.field].slice(caret.start, caret.end);
    if (isUrl && picked && !/[[\]\n]/.test(picked)) {
      replaceText(spot.row, spot.field, caret.start, caret.end, `[${picked}](${text.trim()})`, false);
    } else {
      const insert = spot.field === 'text' && node.kind !== 'code' ? text.replace(/^\s*\n|\n\s*$/g, '').replace(/\s*\n\s*/g, ' ') : text;
      replaceText(spot.row, spot.field, caret.start, caret.end, insert, false);
    }
  });

  // ---- focus ---------------------------------------------------------------------------

  on('focusin', (e) => {
    const spot = spotOf(e.target);
    if (spot) ui.set({ editing: { key: spot.row.key, field: spot.field }, selection: null });
  });
  on('focusout', () => {
    composition.active = false;
    // Moving between bullets blurs one and focuses the next: only react when the focus is really gone.
    setTimeout(() => {
      if (!activeSpot() && document.hasFocus()) {
        ui.set({ editing: null });
        updateSuggest(null);
      }
    }, 0);
  });

  // ---- pointer ----------------------------------------------------------------------------

  let dragged = false;
  on('pointerdown', (e) => {
    dragged = false;
    if (e.button !== 0) return;
    const target = e.target as Element;
    const row = rowOf(target.closest<HTMLElement>('[data-key]')?.dataset.key ?? '');
    if (!row) return;
    if (target.closest('.bullet') && row.key !== TITLE) {
      const rows = selectedRows();
      startDrag(e, root, rows.some((r) => r.key === row.key) ? rows : [row], () => { dragged = true; });
      return;
    }
    const spot = spotOf(target);
    if (spot && target.closest('.tag, .date, a.link') && document.activeElement !== spot.el) e.preventDefault(); // handled on click
    if (e.shiftKey && spot && !target.closest('.syn')) {
      const from = activeSpot()?.row.key ?? ui.get().selection?.anchor;
      if (from && from !== row.key && from !== TITLE && row.key !== TITLE) {
        e.preventDefault();
        select(from, row.key);
      }
      return;
    }
    if (ui.get().selection && !target.closest('button')) ui.set({ selection: null });
    if (e.pointerType !== 'mouse' || row.key === TITLE || !spot) return;

    // Dragging the mouse across bullets selects them.
    const over = new AbortController();
    root.addEventListener('pointermove', (m) => {
      const key = document.elementFromPoint(m.clientX, m.clientY)?.closest<HTMLElement>('[data-key]')?.dataset.key;
      const { selection } = ui.get();
      if (!key || key === TITLE || (key === row.key && !selection)) return;
      if (selection?.head !== key) select(row.key, key);
      getSelection()?.removeAllRanges();
      dragged = true;
    }, { signal: over.signal });
    for (const type of ['pointerup', 'pointercancel'] as const) addEventListener(type, () => over.abort(), { signal: over.signal });
  });

  const menuAt = (row: Row, x: number, y: number) => ui.set({ menu: { key: row.key, x, y } });
  on('contextmenu', (e) => {
    const target = e.target as Element;
    const row = rowOf(target.closest<HTMLElement>('[data-key]')?.dataset.key ?? '');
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
    const row = rowOf(target.closest<HTMLElement>('[data-key]')?.dataset.key ?? '');
    if (!row) return;
    const act = target.closest<HTMLElement>('[data-act]')?.dataset.act;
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
      const inner = href.match(/^#\/(\w+)$/);
      if (inner) {
        if (outline.get(inner[1]!) && !outline.isDeleted(inner[1]!)) go(href);
        else toast('That bullet has been deleted');
      } else if (/^(https?:|mailto:|tel:)/i.test(href)) window.open(href, '_blank', 'noopener');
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

  // ---- dropping files --------------------------------------------------------------------------

  on('dragover', (e) => {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
  });
  on('drop', (e) => {
    const files = e.dataTransfer?.files;
    if (!files?.length) return;
    e.preventDefault();
    const row = rowOf((e.target as Element).closest<HTMLElement>('[data-key]')?.dataset.key ?? '') ?? live.layout.rows.at(-1);
    if (row) void attachFiles(row, files);
  });

  redraw();
  return () => off.abort();
}
