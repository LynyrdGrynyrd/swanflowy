import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { CalendarDays, CornerDownRight, Trash2, X } from 'lucide-react';
import { bareNote, deadlineIn, deadlineInWords, describeDue, joinDue, oneLine, withDue, withNote, withWords, workDate, type Node, type Row, type TextField } from '@swanflowy/core';
import { reveal } from '../address.ts';
import { outline } from '../data/engine.ts';
import { removeRows, toggleDoneRows } from '../outline/actions.ts';
import { caretRect } from '../outline/caret.ts';
import { addDate } from '../outline/commands.ts';
import { nameOf } from '../outline/names.ts';
import { CheckMark } from '../outline/RowView.tsx';
import { useStore } from '../store.ts';
import { ui } from '../ui.ts';
import { useRowOf, Veil } from '../Veil.tsx';
import { useSuggestions } from './useSuggestions.ts';

function fit(el: HTMLTextAreaElement) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}

/** A textarea has no range to measure. Wrap the same words without moving the selection. */
function showCaret(el: HTMLTextAreaElement) {
  const at = el.selectionDirection === 'backward' ? el.selectionStart : el.selectionEnd;
  if (at === el.value.length) {
    el.scrollTop = el.scrollHeight;
    return;
  }
  const copy = document.createElement('div');
  const style = getComputedStyle(el);
  copy.style.cssText = `position:fixed; visibility:hidden; white-space:pre-wrap; overflow-wrap:break-word; width:${el.clientWidth}px; padding:${style.padding}; font:${style.font}`;
  copy.textContent = el.value;
  document.body.append(copy);
  const caret = caretRect(copy, at);
  el.scrollTop = caret.top - copy.getBoundingClientRect().top + (caret.height - el.clientHeight) / 2;
  copy.remove();
}

/** Makes a text field as high as what is in it, up to the space left by a phone keyboard. */
export function useHeight(field: RefObject<HTMLTextAreaElement | null>, text: string) {
  useLayoutEffect(() => fit(field.current!), [text]);
  useLayoutEffect(() => {
    const el = field.current!;
    let frame: number;
    const observer = new ResizeObserver(() => {
      frame = requestAnimationFrame(() => {
        fit(el);
        if (el === document.activeElement && el.scrollHeight > el.clientHeight) showCaret(el);
      });
    });
    observer.observe(el);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, []);
}

/** A to-do of a page like Today, to change it without leaving that page. */
export function Sheet() {
  const row = useRowOf(useStore(ui, (s) => s.sheet), close);
  return row ? <Open key={row.id} row={row} /> : null;
}

const close = () => ui.set({ sheet: null });

function Open({ row }: { row: Row }) {
  const node = outline.get(row.cid)!;
  const [due, deadline] = [workDate(node), deadlineIn(node)];
  const isDone = node.done !== null;
  return (
    <Veil close={close}>
      <div className="dialog sheet" role="dialog" aria-label="To-do">
        <div className={`first${node.priority ? ` p${node.priority}` : ''}`}>
          <button className="check" role="checkbox" aria-checked={isDone} aria-label={isDone ? 'Reopen' : 'Complete'}
            onClick={() => {
              if (!isDone) close();
              toggleDoneRows([row]);
            }}>
            <CheckMark />
          </button>
          <Words node={node} field="text" label="To-do" />
          <button className="icon" aria-label="Close" onClick={close}><X size={20} /></button>
        </div>
        <Words node={node} field="note" label="Note" />
        <div className="chips">
          <button onClick={() => addDate(row)}><CalendarDays size={16} />{due ? describeDue(joinDue(due.date, due.repeat)) : 'Add a date'}</button>
          {deadline && <button onClick={() => addDate(row, undefined, true)}><CalendarDays size={16} />{deadlineInWords(deadline.date)}</button>}
          <button onClick={() => reveal(node.id)}><CornerDownRight size={16} />Show in {nameOf(node.parent)}</button>
          <button className="drop" onClick={() => { close(); removeRows([row]); }}><Trash2 size={16} />Delete</button>
        </div>
      </div>
    </Veil>
  );
}

/** One of its texts, without the date and the deadline, which have buttons. What is typed is kept at once. */
function Words({ node, field, label }: { node: Node; field: TextField; label: string }) {
  const el = useRef<HTMLTextAreaElement>(null);
  const words = wordsOf(node, field);
  const [text, setText] = useState(words);
  /** It can also change from elsewhere, such as from the box for the date. */
  const [seen, setSeen] = useState(node[field]);
  const caret = useRef<[number, number]>(null);
  if (node[field] !== seen) {
    setSeen(node[field]);
    // Not for a new line that is not kept yet.
    if (words.trim() !== text.trim()) {
      const { selectionStart: from, selectionEnd: to } = el.current!;
      // Where it was, counted from the end when the change is in front of it. Nothing that came in gets selected.
      const by = words.length - text.length;
      const end = Math.max(0, to + by);
      const isAfter = words.startsWith(text.slice(0, to)) && !(text && words.endsWith(text));
      caret.current = isAfter ? [from, to] : [words.endsWith(text.slice(from)) ? from + by : end, end];
      setText(words);
    }
  }
  useHeight(el, text);
  useSuggestions(el, node.id);
  useLayoutEffect(() => {
    if (caret.current && el.current === document.activeElement) el.current!.setSelectionRange(...caret.current);
    caret.current = null;
  }, [text]);
  // On a phone the keyboard would cover what the sheet was opened for.
  useEffect(() => { if (field === 'text' && !matchMedia('(pointer: coarse)').matches) el.current!.focus(); }, []);
  const change = (typed: string) => {
    const v = field === 'text' ? oneLine(typed) : typed;
    setText(v);
    const now = outline.get(node.id)!;
    const next = field === 'note' ? withNote(now, text, v) : withWords(now.text, text, v);
    if (next !== now[field]) outline.run([{ t: 'text', id: node.id, f: field, base: now[field], v: next }], { typing: true });
    setSeen(outline.get(node.id)![field]);
  };
  return (
    <textarea ref={el} className={field} rows={1} value={text} aria-label={label} placeholder={label} autoCapitalize="sentences" enterKeyHint={field === 'text' ? 'done' : 'enter'}
      onChange={(e) => change(e.target.value)}
      onKeyDown={(e) => {
        if (field !== 'text' || e.key !== 'Enter' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        close();
      }} />
  );
}

const wordsOf = (node: Node, field: TextField) => {
  const own = { text: node.text, note: bareNote(node.note) };
  if (!workDate(node)) return own[field];
  const without = withDue(own, null);
  return without.field === field ? without.v : own[field];
};
