import { datesWritten, oneLine, setDone, type Row } from '@swanflowy/core';
import { flushSync } from 'react-dom';
import { comesFrom } from '../address.ts';
import { outline } from '../data/engine.ts';
import { caretNow, focusLater, isTitle, lastPlace, linger, live, placeOf, run } from '../screen.ts';
import { redraw, toast, ui, UNSELECTED } from '../ui.ts';
import { enter, joinUp, redo, replaceText, undo } from './actions.ts';
import { caretIn, endIn, openDates, selectedWords, setCaret } from './caret.ts';
import { composition, refreshEditable, shown } from './Editable.tsx';
import { activeSpot, rowBeside, spotOf, type Area, type Spot } from './spot.ts';
import { checkSuggest, suggestKey, updateSuggest } from './suggest.ts';

/** Typed at the start, as in Markdown, this makes a to-do; with an x, one that is done. */
const BOX = /^\[([ x]?)\]\s/i;
const PREFIX = /^(#{1,3}\s|>\s|```)/;

function makeTodo(row: Row, v: string, [box, x]: RegExpMatchArray) {
  const node = outline.get(row.cid)!;
  const done = x?.toLowerCase() === 'x';
  if (done) {
    // Where completed ones are hidden, it stays until the writing in it is over.
    linger.add(row.cid);
    const off = ui.subscribe(() => {
      if (ui.get().editing?.key === row.key) return;
      off();
      linger.delete(row.cid);
      redraw();
    });
  }
  run([
    { t: 'text', id: row.cid, f: 'text', base: v, v: v.slice(box.length) }, { t: 'set', id: row.cid, f: 'kind', v: 'todo' },
    ...(done === (node.done !== null) ? [] : setDone(outline, [row.cid], done)),
  ], { id: row.id, key: row.key, at: 0 });
}

/** A date is a label, so what is typed or deleted right in front of it does not become part of it. */
const apart = (v: string, base: string) =>
  (datesWritten(v).length < datesWritten(base).length ? v.replace(/(?<=[\p{L}\p{N}_@/&])(?=@\d{4}-\d\d-\d\d)/gu, ' ') : v);

/** Where the caret was before what is typed now, for Undo. */
let before: unknown = null;

/** Takes over what the browser just put in a text. */
function store({ el, row, field }: Spot) {
  const node = outline.get(row.cid);
  if (!node) return;
  let v = el.textContent ?? '';
  if (field === 'text' && node.kind !== 'code') v = oneLine(v);
  const base = shown.get(el) ?? node[field];
  if (node.kind !== 'code') v = apart(v, base);
  if (v !== base) {
    live.search?.keep.add(row.id);
    outline.run([{ t: 'text', id: row.cid, f: field, base, v }], { typing: true, focus: before });
    before = null;
    shown.set(el, v);
    // On its own, so that Undo gives back what was typed.
    const box = field === 'text' && (node.kind === 'bullet' || node.kind === 'todo') && !BOX.test(base) && v.match(BOX);
    if (box) return makeTodo(row, v, box);
    const mark = field === 'text' && node.kind === 'bullet' && !composition.active && !PREFIX.test(base) && v.match(PREFIX)?.[0];
    if (mark && caretIn(el)?.start === mark.length) {
      const kind = mark[0] === '>' ? 'quote' : mark[0] === '`' ? 'code' : (['h1', 'h2', 'h3'] as const)[mark.length - 2]!;
      run([
        { t: 'text', id: row.cid, f: field, base: v, v: v.slice(mark.length) },
        { t: 'set', id: row.cid, f: 'kind', v: kind },
      ], { id: row.id, key: row.key, at: 0 });
      return;
    }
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
  // What is selected goes, as in any text.
  const { text } = outline.get(spot.row.cid)!;
  const left = text.slice(0, caret.start) + text.slice(caret.end);
  // A date at the end stays where it is.
  enter(spot.row, caret.start && caret.start >= endIn(spot.el) ? left.length : caret.start, left);
}

/** Backspace right behind a date, or Delete in front of one: all of it goes. */
export function removeDate({ row, field }: Spot, caret: { start: number; end: number }, forward: boolean): boolean {
  const node = outline.get(row.cid)!;
  const text = node[field];
  if (caret.start !== caret.end || (node.kind === 'code' && field === 'text')) return false;
  const date = datesWritten(text).find((d) => (forward ? d.start >= caret.start && !text.slice(caret.start, d.start).trim() : d.end === caret.start));
  if (!date) return false;
  const start = forward ? caret.start : date.start;
  run([{ t: 'text', id: row.cid, f: field, base: text, v: text.slice(0, start) + text.slice(date.end) }], { id: row.id, key: row.key, field, at: start });
  return true;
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
  if (forward) return other !== null && !placeOf(other.row) && !placeOf(spot.row) && !isTitle(spot.row) && !outline.get(spot.row.cid)!.note && joinUp(other.row, spot.row, true);
  return joinUp(spot.row, other?.row);
}

type Shortcut = '[[' | '#';
let afterWord: Shortcut | undefined;

/** The phone's shortcuts keep selected words and join a tap on a suggestion to this Undo. */
export function startSuggestion(mark: Shortcut) {
  const spot = activeSpot();
  if (!spot) return;
  if (composition.active) {
    afterWord = mark;
    return;
  }
  const { el, row, field } = spot;
  const caret = caretIn(el);
  const text = outline.get(row.cid)?.[field];
  if (!caret || text === undefined || text !== el.textContent) return;
  const selection = caret.start === caret.end ? { ...caret, words: '' } : selectedWords(text, caret);
  if (!selection) return toast('Select the words without the date.');
  const { start, end, words } = selection;
  const space = start && !/[\s(]$/.test(text.slice(0, start)) ? ' ' : '';
  const linkUndoKey = Symbol();
  flushSync(() => outline.oneUndo(() => replaceText(row, field, start, end, space + mark + words, { spaced: false }), linkUndoKey));
  updateSuggest(spot, { linkUndoKey, spaced: !words });
}

/** Keep the selected words through the first half of a two-character mark. */
function selectionMarks(on: Area['on']) {
  let next: { el: HTMLElement; key: string; text: string; at: number; to: number; again: () => void } | undefined;
  const clear = () => { next = undefined; };
  on('pointerdown', clear);
  on('focusout', clear);
  on('compositionstart', clear);
  on('keydown', (e) => {
    if (next && e.key !== next.key && e.key !== 'Shift') clear();
  });
  on('beforeinput', (e) => {
    const prev = next;
    clear();
    const key = e.data;
    if (e.inputType !== 'insertText' || !key || !/^(\*\*?|`|==?|~~?|\(|\[\[?)$/.test(key) || !e.cancelable || e.isComposing || composition.active) return;
    const spot = spotOf(e.target);
    if (!spot) return;
    const { row, field, el } = spot;
    const node = outline.get(row.cid);
    const caret = caretIn(el);
    if (!node || !caret || (field === 'text' && node.kind === 'code')) return;
    const text = node[field];
    if (text !== shown.get(el)) return;
    if (prev?.el === el && prev.key === key && prev.text === text && prev.at === caret.start && prev.to === caret.end) {
      e.preventDefault();
      return prev.again();
    }
    if (caret.start === caret.end || !text.slice(caret.start, caret.end).trim()) return;
    e.preventDefault();
    const selection = selectedWords(text, caret);
    if (!selection) return toast('Select the words without the date.');
    const { start, end, words } = selection;
    const undoKey = Symbol();
    const wrap = (mark: string) => {
      const half = mark === '[' || mark === '=' || mark === '~';
      const close = mark === '(' ? ')' : half || mark === '[[' ? '' : mark;
      const insert = mark + words + close;
      const v = text.slice(0, start) + insert + text.slice(end);
      const to = start + insert.length;
      const at = half ? start + 1 : to;
      const base = outline.get(row.cid)![field];
      flushSync(() => outline.oneUndo(() => run([{ t: 'text', id: row.cid, f: field, base, v }], { id: row.id, key: row.key, field, at, to }), undoKey));
      if (half || mark === '*') next = { el, key, text: v, at, to, again: () => wrap(key + key) };
      if (mark === '[[') updateSuggest(spot, { linkUndoKey: undoKey });
    };
    wrap(key);
  });
}

/** What is typed, also by input methods and phone keyboards, and which text is being edited. */
export function attachTyping({ root, signal, on }: Area) {
  selectionMarks(on);
  document.addEventListener('selectionchange', () => {
    const spot = !composition.active && activeSpot();
    if (!spot) return;
    checkSuggest();
    openDates(spot.el);
    // In Firefox, the key End goes behind the label of a date.
    const length = spot.el.textContent!.length;
    const end = endIn(spot.el);
    if (end && end < length && caretIn(spot.el)?.start === length) setCaret(spot.el, length - spot.el.lastElementChild!.textContent!.length);
  }, { signal });
  signal.addEventListener('abort', outline.subscribe(checkSuggest));
  on('compositionstart', () => {
    before = caretNow();
    composition.active = true;
  });
  on('compositionend', (e) => {
    composition.active = false;
    const mark = afterWord;
    afterWord = undefined;
    const spot = spotOf(e.target);
    if (spot) {
      store(spot);
      if (mark && document.activeElement === spot.el) return startSuggestion(mark);
      updateSuggest(spot, { finishDate: e.data?.endsWith(' ') });
    }
  });
  on('input', (e) => {
    const spot = spotOf(e.target);
    if (!spot) return;
    store(spot);
    updateSuggest(spot, { finishDate: !composition.active && e instanceof InputEvent && e.inputType === 'insertText' });
  });

  // Phone keyboards announce Enter and Backspace this way instead of through keydown.
  on('beforeinput', (e) => {
    if (e.defaultPrevented) return;
    const spot = spotOf(e.target);
    if (!spot) return;
    if (!composition.active) before = caretNow();
    if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') {
      e.preventDefault();
      if (!suggestKey('Enter')) pressEnter(spot);
    } else if (e.inputType === 'deleteContentBackward') {
      const caret = caretIn(spot.el);
      if (caret && ((caret.start === 0 && caret.end === 0 && join(root, spot, false)) || removeDate(spot, caret, false))) e.preventDefault();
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
  on('focusout', (e) => {
    afterWord = undefined;
    const spot = spotOf(e.target);
    const at = spot && caretIn(spot.el);
    if (at && !isTitle(spot.row)) lastPlace.cursor = { id: spot.row.cid, field: spot.field, at: at.start };
    // By the time Search receives focus, the browser may have cleared the editor's selection.
    if (spot && e instanceof FocusEvent && e.relatedTarget instanceof Element && e.relatedTarget.matches('.search input')) {
      comesFrom({ id: spot.row.id, key: spot.row.key, field: spot.field, at: at?.start, to: at?.end });
    }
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
