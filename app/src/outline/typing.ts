import { oneLine } from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { focusLater, isTitle, live, run } from '../screen.ts';
import { ui, UNSELECTED } from '../ui.ts';
import { enter, joinUp, redo, undo } from './actions.ts';
import { caretIn } from './caret.ts';
import { composition, refreshEditable, shown } from './Editable.tsx';
import { activeSpot, rowBeside, spotOf, type Area, type Spot } from './spot.ts';
import { suggestKey, updateSuggest } from './suggest.ts';

/** Typed at the start, as in Markdown, this makes a to-do. */
const BOX = /^\[ ?\]\s/;

/** Takes over what the browser just put in a text. */
function store({ el, row, field }: Spot) {
  const node = outline.get(row.cid);
  if (!node) return;
  let v = el.textContent ?? '';
  if (field === 'text' && node.kind !== 'code') v = oneLine(v);
  const base = shown.get(el) ?? node[field];
  if (v !== base) {
    live.search?.keep.add(row.id);
    const box = field === 'text' && node.kind === 'bullet' && !BOX.test(base) && v.match(BOX);
    if (box) {
      return run([{ t: 'text', id: row.cid, f: 'text', base, v: v.slice(box[0].length) }, { t: 'set', id: row.cid, f: 'kind', v: 'todo' }],
        { id: row.id, key: row.key, at: 0 });
    }
    outline.run([{ t: 'text', id: row.cid, f: field, base, v }], { typing: true });
    shown.set(el, v);
  }
  refreshEditable(el, outline.get(row.cid)![field], node.kind === 'code' && field === 'text' ? 'code' : 'bullet');
}

/** Enter: a new bullet, or a new line in a note. */
export function pressEnter(spot: Spot) {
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
}

/** Backspace at the start of a bullet, or Delete at its end. Returns false when that is the browser's to do. */
export function join(root: HTMLElement, spot: Spot, forward: boolean): boolean {
  if (spot.field === 'note') {
    if (outline.get(spot.row.cid)!.note) return false;
    focusLater({ id: spot.row.id, key: spot.row.key, at: 'end' });
    ui.set({ editing: { key: spot.row.key, field: 'text' } });
    return true;
  }
  const other = rowBeside(root, spot.row.key, forward ? 1 : -1);
  if (forward) return other !== null && !isTitle(spot.row) && !outline.get(spot.row.cid)!.note && joinUp(other.row, spot.row);
  return joinUp(spot.row, other?.row);
}

/** What is typed, also by input methods and phone keyboards, and which text is being edited. */
export function attachTyping({ root, on }: Area) {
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

  // Phone keyboards announce Enter and Backspace this way instead of through keydown.
  on('beforeinput', (e) => {
    const spot = spotOf(e.target);
    if (!spot) return;
    if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') {
      e.preventDefault();
      if (!suggestKey('Enter')) pressEnter(spot);
    } else if (e.inputType === 'deleteContentBackward') {
      const caret = caretIn(spot.el);
      if (caret && caret.start === 0 && caret.end === 0 && join(root, spot, false)) e.preventDefault();
    } else if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
      e.preventDefault();
      if (e.inputType === 'historyUndo') undo();
      else redo();
    }
  });

  on('focusin', (e) => {
    const spot = spotOf(e.target);
    if (spot) ui.set({ editing: { key: spot.row.key, field: spot.field }, ...UNSELECTED });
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
}
