import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FileText, Lightbulb, Mic, Paperclip, Square, SquareCheck, X } from 'lucide-react';
import {
  addTo, captured, describeDue, dueIn, formatDate, IDEAS, INBOX, insertTrees, plainText, readTask, ROOT, spoken, type Capture, type Found,
} from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { hasMod } from '../keys.ts';
import { attachFiles } from '../outline/actions.ts';
import { useStore } from '../store.ts';
import { go, openBullet, reveal } from '../address.ts';
import { toast, ui, type CaptureRequest } from '../ui.ts';
import { listen, transcribe, VoiceError, type Listening } from '../voice.ts';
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
  return request ? <Box key={request.n} request={request} /> : null;
}

function Box({ request }: { request: CaptureRequest }) {
  const [as, setAs] = useState(request.as);
  const [text, setText] = useState(request.text ?? unsaved);
  /** Phrases that look like a date or priority, but are not meant as one. */
  const [keep, setKeep] = useState<string[]>([]);
  const [today, setToday] = useState(request.today === true);
  const [files, setFiles] = useState<File[]>(request.files ?? []);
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
  const voice = useVoice(text, as, change, () => latest.current());
  const lines = as === 'todo' ? text.split('\n').filter((l) => l.trim()).map((l) => readTask(l, now, keep)) : [];
  const found: Found[] = lines.flatMap((l) => l.found);
  const usesToday = as === 'todo' && today && (!lines.length || lines.some((l) => !dueIn({ text: l.text, note: '' })));

  // The list that a bullet opened from the page belongs to is only right for as long as that is what is being added.
  const to = request.to ?? (as === 'idea' ? IDEAS : INBOX);
  const place = to === ROOT ? 'Home' : to === INBOX ? 'Inbox' : to === IDEAS ? 'Ideas' : plainText(outline.get(to)?.text ?? '') || 'Untitled';

  const save = () => {
    // What is being said belongs to it. This runs again when it is written down.
    if (voice.finish()) return;
    const attached = voice.problem?.recording ? [...files, voice.problem.recording] : files;
    const trees = captured(text, as, { now, keep });
    if (!trees.length && attached.length) trees.push({ text: attached[0]!.name, kind: as === 'note' ? 'bullet' : as, children: [] });
    if (!trees.length) return close();
    if (usesToday) for (const t of trees) if (!dueIn({ text: t.text ?? '', note: t.note ?? '' })) t.text = `${t.text} @${formatDate(now)}`;
    const { drafts, ids } = to === INBOX || to === IDEAS ? addTo(outline, to, trees) : insertTrees(outline, trees, to, outline.children(to).at(-1) ?? null);
    outline.run(drafts);
    if (attached.length) void attachFiles({ cid: ids[0]! }, attached);
    unsaved = '';
    close();
    toast(`Added to ${place}`, { label: 'Show', run: () => (ids.length === 1 ? reveal(ids[0]!) : openBullet(to)) }, 4000);
  };

  const latest = useRef(save);
  latest.current = save;

  const pick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.onchange = () => setFiles((f) => [...f, ...(input.files ?? [])]);
    input.click();
  };

  return (
    <Veil close={() => voice.state === 'off' && close()}>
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
            if (e.key === 'Escape') { if (!voice.cancel()) close(); }
            else if (e.key === 'Enter' && (hasMod(e) || (as !== 'note' && !e.shiftKey))) save();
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
        {voice.problem && (
          <div className="problem" role="alert">
            <p>{voice.problem.message}</p>
            {voice.problem.setUp && <button type="button" onClick={() => { close(); go('#/settings'); }}>Set up</button>}
            {voice.problem.recording && <button type="button" onClick={voice.retry}>Try again</button>}
            {voice.problem.recording && <button type="button" onClick={() => { setFiles([...files, voice.problem!.recording!]); voice.forget(); }}>Attach the recording</button>}
          </div>
        )}
        <div className="actions">
          <button
            type="button" className={`icon mic ${voice.state}`} disabled={voice.state === 'working'} aria-pressed={voice.state === 'listening'}
            aria-label={voice.state === 'listening' ? 'Stop' : 'Speak'} title={voice.state === 'listening' ? 'Stop' : 'Speak'} onClick={voice.toggle}
          >{voice.state === 'listening' ? <Square size={15} fill="currentColor" /> : <Mic size={18} />}</button>
          {voice.state !== 'off' && <span className="voice-state" role="status">{{ starting: 'Starting…', listening: <Clock />, working: 'Writing it down…' }[voice.state]}</span>}
          <button type="button" className="icon" aria-label="Attach file" title="Attach file" onClick={pick}><Paperclip size={18} /></button>
          <button type="button" className="place" title="Choose another place" onClick={() => ui.set({ picker: { mode: 'add', ids: [] } })}>{place}</button>
          <button className="primary" disabled={voice.state === 'working' || (voice.state === 'off' && !text.trim() && !files.length && !voice.problem?.recording)}>Add</button>
        </div>
      </form>
    </Veil>
  );
}

function Clock() {
  const [from] = useState(Date.now);
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.floor((Date.now() - from) / 1000);
  return <>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</>;
}

/** Speaking instead of typing. What is said comes below what is there already. */
function useVoice(text: string, as: Capture, change: (text: string) => void, save: () => void) {
  const [state, setState] = useState<'off' | 'starting' | 'listening' | 'working'>('off');
  const [problem, setProblem] = useState<VoiceError | null>(null);
  const [saveNow, setSaveNow] = useState(false);
  // An effect, so that what was said has arrived in the box.
  useEffect(() => { if (saveNow) save(); }, [saveNow]);
  const session = useRef<{ before: string; listening?: Listening; saveAfter?: boolean } | null>(null);
  const now = useRef({ text, as });
  now.current = { text, as };

  const write = (before: string, said: string) => change(before.trim() && said ? `${before.trimEnd()}\n${said}` : before + said);
  const begin = (work: (mine: NonNullable<typeof session.current>) => Promise<string>) => {
    const mine: NonNullable<typeof session.current> = { before: now.current.text };
    session.current = mine;
    setProblem(null);
    const over = (then: () => void) => {
      if (session.current !== mine) return;
      session.current = null;
      setState('off');
      then();
    };
    work(mine).then(
      (said) => over(() => {
        write(mine.before, spoken(said, now.current.as));
        if (mine.saveAfter && (said || mine.before.trim())) setSaveNow(true);
        else if (!said) setProblem(new VoiceError('No words were understood'));
      }),
      (error: unknown) => over(() => setProblem(error instanceof VoiceError ? error : new VoiceError(error instanceof Error ? error.message : 'That didn’t work'))),
    );
  };

  const start = () => {
    setState('starting');
    begin(async (mine) => {
      const listening = await listen((said) => session.current === mine && write(mine.before, said));
      mine.listening = listening;
      if (session.current !== mine) listening.cancel();
      else setState('listening');
      void listening.recorded.then(() => session.current === mine && setState('working'));
      return listening.text;
    });
  };
  const cancel = () => {
    const mine = session.current;
    if (!mine) return false;
    session.current = null;
    mine.listening?.cancel();
    write(mine.before, '');
    setState('off');
    return true;
  };
  useEffect(() => {
    if (ui.get().capture?.voice) start();
    return () => {
      const mine = session.current;
      session.current = null;
      mine?.listening?.cancel();
    };
  }, []);

  return {
    state, problem, cancel,
    forget: () => setProblem(null),
    toggle: () => (session.current ? (session.current.listening ? session.current.listening.stop() : cancel()) : start()),
    retry: () => {
      const recording = problem?.recording;
      if (!recording) return;
      setState('working');
      begin(() => transcribe(recording));
    },
    /** Whether there is still something to wait for before saving. */
    finish: () => {
      if (state === 'starting') cancel();
      if (!session.current) return false;
      session.current.saveAfter = true;
      session.current.listening?.stop();
      return true;
    },
  };
}
