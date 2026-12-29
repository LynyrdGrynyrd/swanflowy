import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { CalendarDays, CornerDownRight, Trash2, X } from 'lucide-react';
import { describeDue, joinDue, oneLine, withDue, withWords, workDate, type Node, type Row, type TextField } from '@swanflowy/core';
import { reveal } from '../address.ts';
import { outline } from '../data/engine.ts';
import { removeRows, toggleDoneRows } from '../outline/actions.ts';
import { addDate } from '../outline/commands.ts';
import { nameOf } from '../outline/names.ts';
import { CheckMark } from '../outline/RowView.tsx';
import { useStore } from '../store.ts';
import { ui } from '../ui.ts';
import { useRowOf, Veil } from '../Veil.tsx';

/** Makes a text field as high as what is in it. */
export function useHeight(field: RefObject<HTMLTextAreaElement | null>, text: string) {
  useLayoutEffect(() => {
    const el = field.current!;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
}

/** A to-do of a page like Today, to change it without leaving that page. */
export function Sheet() {
  const row = useRowOf(useStore(ui, (s) => s.sheet), close);
  return row ? <Open key={row.id} row={row} /> : null;
}

const close = () => ui.set({ sheet: null });

function Open({ row }: { row: Row }) {
  const node = outline.get(row.cid)!;
  const due = workDate(node);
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
          <button onClick={() => reveal(node.id)}><CornerDownRight size={16} />Show in {nameOf(node.parent)}</button>
          <button className="drop" onClick={() => { close(); removeRows([row]); }}><Trash2 size={16} />Delete</button>
        </div>
      </div>
    </Veil>
  );
}

/** One of its texts, without the date, which has a button. What is typed is kept at once. */
function Words({ node, field, label }: { node: Node; field: TextField; label: string }) {
  const el = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(() => wordsOf(node, field));
  /** It can also change from elsewhere, such as a deadline from the box for the date. */
  const [seen, setSeen] = useState(node[field]);
  const caret = useRef<[number, number]>(null);
  if (node[field] !== seen) {
    let next = wordsOf(node, field);
    const { selectionStart: from, selectionEnd: to } = el.current!;
    // Where it was, counted from the end when the change is in front of it. Nothing that came in gets selected.
    const by = next.length - text.length;
    const end = Math.max(0, to + by);
    caret.current = next.startsWith(text.slice(0, to)) ? [from, to] : [next.endsWith(text.slice(from)) ? from + by : end, end];
    // A deadline that comes in where a new line begins goes below that line.
    if (el.current === document.activeElement && to === text.length && next.startsWith(`${text}Deadline @`)) next = `${text}\n${next.slice(to)}`;
    setSeen(node[field]);
    setText(next);
  }
  useHeight(el, text);
  useLayoutEffect(() => {
    if (caret.current && el.current === document.activeElement) el.current!.setSelectionRange(...caret.current);
    caret.current = null;
  }, [seen]);
  // On a phone the keyboard would cover what the sheet was opened for.
  useEffect(() => { if (field === 'text' && !matchMedia('(pointer: coarse)').matches) el.current!.focus(); }, []);
  const change = (typed: string) => {
    const v = field === 'text' ? oneLine(typed) : typed;
    setText(v);
    const now = outline.get(node.id)!;
    const next = withWords(now[field], text, v);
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
  if (!workDate(node)) return node[field];
  const without = withDue(node, null);
  return without.field === field ? without.v : node[field];
};
