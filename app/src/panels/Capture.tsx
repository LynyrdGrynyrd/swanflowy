import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FileText, Lightbulb, Paperclip, SquareCheck, X } from 'lucide-react';
import {
  addTo, captured, describeDue, dueIn, formatDate, IDEAS, INBOX, insertTrees, plainText, readTask, ROOT, type Capture, type Found,
} from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { attachFiles } from '../outline/actions.ts';
import { isMac } from '../outline/editor.ts';
import { useStore } from '../store.ts';
import { openBullet, reveal, toast, ui, type CaptureRequest } from '../ui.ts';
import { Veil } from './overlays.tsx';

/** What was typed when the box got closed by accident. */
let unsaved = '';

const KINDS: [Capture, string, typeof FileText, string][] = [
  ['todo', 'To-do', SquareCheck, 'Call Ana friday 3pm p1'],
  ['note', 'Note', FileText, 'The first line is the title'],
  ['idea', 'Idea', Lightbulb, 'Something to come back to'],
];

export function CaptureBox() {
  const request = useStore(ui, (s) => s.capture);
  return request ? <Box request={request} /> : null;
}

function Box({ request }: { request: CaptureRequest }) {
  const [as, setAs] = useState(request.as);
  const [text, setText] = useState(request.text ?? unsaved);
  /** Phrases that look like a date or priority, but are not meant as one. */
  const [keep, setKeep] = useState<string[]>([]);
  const [today, setToday] = useState(request.today === true);
  const [files, setFiles] = useState<File[]>([]);
  const field = useRef<HTMLTextAreaElement>(null);
  const now = new Date();
  useEffect(() => field.current?.focus(), [request.to, as]);
  useLayoutEffect(() => {
    const el = field.current!;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  const change = (v: string) => {
    unsaved = v;
    setText(v);
  };
  const close = () => ui.set({ capture: null });
  const lines = as === 'todo' ? text.split('\n').filter((l) => l.trim()).map((l) => readTask(l, now, keep)) : [];
  const found: Found[] = lines.flatMap((l) => l.found);
  const usesToday = as === 'todo' && today && (!lines.length || lines.some((l) => !dueIn({ text: l.text, note: '' })));

  // The list that a bullet opened from the page belongs to is only right for as long as that is what is being added.
  const to = request.to ?? (as === 'idea' ? IDEAS : INBOX);
  const place = to === ROOT ? 'Home' : to === INBOX ? 'Inbox' : to === IDEAS ? 'Ideas' : plainText(outline.get(to)?.text ?? '') || 'Untitled';

  const save = () => {
    const trees = captured(text, as, { now, keep });
    if (!trees.length && files.length) trees.push({ text: files[0]!.name, kind: as === 'note' ? 'bullet' : as, children: [] });
    if (!trees.length) return close();
    if (usesToday) for (const t of trees) if (!dueIn({ text: t.text ?? '', note: t.note ?? '' })) t.text = `${t.text} @${formatDate(now)}`;
    const { drafts, ids } = to === INBOX || to === IDEAS ? addTo(outline, to, trees) : insertTrees(outline, trees, to, outline.children(to).at(-1) ?? null);
    outline.run(drafts);
    if (files.length) void attachFiles({ cid: ids[0]! }, files);
    unsaved = '';
    close();
    toast(`Added to ${place}`, { label: 'Show', run: () => (ids.length === 1 ? reveal(ids[0]!) : openBullet(to)) }, 4000);
  };

  const pick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.onchange = () => setFiles((f) => [...f, ...(input.files ?? [])]);
    input.click();
  };

  return (
    <Veil close={close}>
      <form className="dialog capture" role="dialog" aria-label="Quick add" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="kinds" role="radiogroup" aria-label="Kind">
          {KINDS.map(([kind, label, Icon]) => (
            <button key={kind} type="button" role="radio" aria-checked={as === kind} onClick={() => setAs(kind)}><Icon size={16} />{label}</button>
          ))}
        </div>
        <textarea
          ref={field} rows={as === 'note' ? 4 : 2} value={text} aria-label="What is on your mind?" placeholder={KINDS.find(([k]) => k === as)![3]}
          enterKeyHint={as === 'note' ? 'enter' : 'done'} autoCapitalize="sentences"
          onChange={(e) => change(e.target.value)}
          onPaste={(e) => {
            if (!e.clipboardData.files.length) return;
            e.preventDefault();
            const pasted = [...e.clipboardData.files];
            setFiles((f) => [...f, ...pasted]);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Escape') close();
            else if (e.key === 'Enter' && ((isMac ? e.metaKey : e.ctrlKey) || (as !== 'note' && !e.shiftKey))) save();
            else return;
            e.preventDefault();
          }}
        />
        {(found.length > 0 || usesToday || files.length > 0) && (
          <div className="chips" onClick={() => field.current?.focus()}>
            {found.map((f) => (
              <button key={f.phrase} type="button" className={f.priority ? `p${f.priority}` : ''} title={`Keep “${f.phrase}” as text`} onClick={() => setKeep([...keep, f.phrase])}>
                {f.due ? describeDue(f.due, now) : `Priority ${f.priority}`}<X size={13} />
              </button>
            ))}
            {usesToday && <button type="button" title="No date" onClick={() => setToday(false)}>Today<X size={13} /></button>}
            {files.map((f, i) => <button key={i} type="button" title="Remove" onClick={() => setFiles(files.filter((x) => x !== f))}><Paperclip size={13} />{f.name}<X size={13} /></button>)}
          </div>
        )}
        <div className="actions">
          <button type="button" className="icon" aria-label="Attach file" title="Attach file" onClick={pick}><Paperclip size={18} /></button>
          <button type="button" className="place" title="Choose another place" onClick={() => ui.set({ picker: { mode: 'add', ids: [] } })}>{place}</button>
          <button className="primary" disabled={!text.trim() && !files.length}>Add</button>
        </div>
      </form>
    </Veil>
  );
}
