import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, FileText, Fuel, Lightbulb, Mic, Paperclip, Square, SquareCheck, X } from 'lucide-react';
import { addTo, captured, cars, dateInside, dayOf, describeDate, describeDue, dueIn, formatDate, fromText, IDEAS, isDay, isMoments, isPlan, LIST_FOR, readTask, spoken, withoutSaved, type Capture, type Tree, type Found } from '@swanflowy/core';
import { go, openBullet, openSettings, reveal } from '../address.ts';
import { messageOf } from '../data/api.ts';
import { outline } from '../data/engine.ts';
import { chooseFiles } from '../data/files.ts';
import { hasMod } from '../keys.ts';
import { attachFiles } from '../outline/actions.ts';
import { nameOf } from '../outline/names.ts';
import { PLACES } from '../places.ts';
import { useStore } from '../store.ts';
import { saved, toast, ui, type CaptureRequest } from '../ui.ts';
import { Veil } from '../Veil.tsx';
import { canListen, canRecord, listen, transcribe, VoiceError, type Listening } from '../voice.ts';
import { useHeight } from './Sheet.tsx';

/** What was typed when the box got closed by accident. */
let unsaved = '';

const KINDS: [Capture, string, typeof FileText, string][] = [
  ['todo', 'To-do', SquareCheck, 'Call Ana friday 3pm'],
  ['note', 'Note', FileText, 'The first line is the title'],
  ['idea', 'Idea', Lightbulb, 'Something to come back to'],
];

const dueOf = (t: Tree) => dueIn({ text: t.text ?? '', note: t.note ?? '' });

/** On a phone, one thing often comes after another. A line for a day or a person is one, and so is what was shared or said to the phone from outside. */
const staysOpen = ({ to, text, files, voice }: CaptureRequest, as: Capture) =>
  !(to && as === 'note') && text === undefined && !files && !voice && matchMedia('(pointer: coarse)').matches;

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
  /** Where the last one went, while the box stays open for the next. */
  const [added, setAdded] = useState('');
  const canWrite = useCanSpeak(request);
  /** For who has a list with fill-ups. */
  const [garage] = useState(() => cars(outline));
  const now = new Date();
  useEffect(() => field.current?.focus(), [request.to, as]);
  // What was kept from last time goes on at its end.
  useEffect(() => field.current?.setSelectionRange(text.length, text.length), []);
  useHeight(field, text);

  const change = (v: string) => {
    if (v) setAdded('');
    unsaved = v;
    setText(v);
  };
  const close = () => ui.set({ capture: null });
  const lines = as === 'todo' ? text.split('\n').filter((l) => l.trim()).map((l) => readTask(l, now, keep)) : [];
  const found: Found[] = lines.flatMap((l) => l.found);
  const inWords = (f: Found) => (f.due ? describeDue(f.due, now) : `Priority ${f.priority}`);
  const usesToday = as === 'todo' && today && (!lines.length || lines.some((l) => !dueIn({ text: l.text, note: '' })));

  // The list that a bullet opened from the page belongs to is only right for as long as that is what is being added.
  const to = request.to ?? LIST_FOR[as];
  const place = isDay(to) ? describeDate(to) : nameOf(to);
  // Later, the voice says more than the words.
  const isMoment = isMoments(outline, to);
  const canSpeak = canWrite || (isMoment && canRecord());
  const attach = (more: File[]) => setFiles((f) => [...f, ...more]);
  const voice = useVoice(text, as, change, () => latest.current(), isMoment ? (recording) => attach([recording]) : undefined);

  /** The chips below the text, for who can't see them. Once the typing is over, and not while the voice has something of its own to say. */
  const [understood, setUnderstood] = useState('');
  const chips = [...found.map(inWords), ...(usesToday ? ['Today'] : []), ...files.map((f) => f.name)].join(', ');
  useEffect(() => {
    if (added || voice.state !== 'off') return setUnderstood('');
    const timer = setTimeout(() => setUnderstood(chips), 1000);
    return () => clearTimeout(timer);
  }, [text, chips, added, voice.state]);

  const save = () => {
    // What is being said belongs to it. This runs again when it is written down.
    if (voice.finish()) return;
    const attached = voice.problem?.recording ? [...files, voice.problem.recording] : files;
    // In the journal there are no titles: each line is a bullet of that day, or of its plan.
    const written = as === 'note' && (isDay(to) || isPlan(to)) ? fromText(text) : captured(text, as, { now, keep });
    // Among many open tabs there are often some that were saved before.
    const { fresh: trees, known } = to === IDEAS && !attached.length ? withoutSaved(outline, written) : { fresh: written, known: [] };
    if (known.length && !trees.length) {
      change('');
      close();
      return toast(known.length > 1 ? 'They are all in Ideas already' : 'That is in Ideas already', { label: 'Show', run: () => openBullet(known.length > 1 ? to : known[0]!) });
    }
    if (!trees.length && attached.length) trees.push({ text: isMoment && attached[0]!.type.startsWith('audio/') ? 'Voice note' : attached[0]!.name, kind: as === 'note' ? 'bullet' : as, children: [] });
    if (!trees.length) return close();
    if (request.answers) for (const t of trees) t.note = [t.note, `#${request.answers.key}`].filter(Boolean).join(' ');
    if (usesToday) for (const t of trees) if (!dueOf(t)) t.text = `${t.text} @${formatDate(now)}`;
    const { drafts, ids } = addTo(outline, to, trees);
    outline.run(drafts);
    if (attached.length) void attachFiles({ cid: ids[0]! }, attached);
    // What is due today is easier to find there than in the inbox.
    const isToday = !request.to && as === 'todo' && trees.every((t) => dayOf(dueOf(t)?.date ?? '9') <= formatDate(now));
    const due = as === 'todo' && trees.length === 1 && dueOf(trees[0]!)?.date;
    const count = as === 'idea' && trees.length > 1 ? `${trees.length} ` : '';
    const left = known.length ? `. ${known.length} ${known.length > 1 ? 'were' : 'was'} there already` : '';
    const said = `Added ${count}to ${place}${isToday ? ', for today' : due ? `, for ${dateInside(due, now)}` : ''}${left}`;
    unsaved = '';
    if (staysOpen(request, as)) {
      setText('');
      setKeep([]);
      setFiles([]);
      voice.forget();
      setAdded(said);
      field.current?.focus();
      return;
    }
    close();
    toast(said, { label: 'Show', run: () => (isToday ? go(PLACES.today.to) : ids.length === 1 ? reveal(ids[0]!) : openBullet(to)) }, 4000);
  };

  const latest = useRef(save);
  latest.current = save;

  const hint = request.answers ? 'A line is enough' : as === 'note' && isDay(to) ? 'How was it?' : as === 'note' && isMoment ? 'What happened?' : KINDS.find(([k]) => k === as)![3];
  const pick = () => chooseFiles(attach);

  return (
    <Veil close={() => voice.state === 'off' && close()} escape={() => voice.cancel() || close()}>
      <div className="dialog capture" role="dialog" aria-label="Quick add"><form onSubmit={(e) => { e.preventDefault(); save(); }}>
        {request.answers ? <p className="question">{request.answers.question}</p> : (
          <div className="kinds" role="radiogroup" aria-label="Kind">
            {KINDS.map(([kind, label, Icon]) => (
              <button key={kind} type="button" role="radio" aria-checked={as === kind} onClick={() => { setAs(kind); field.current?.focus(); }}><Icon size={16} />{label}</button>
            ))}
            {garage.length > 0 && <button type="button" role="radio" aria-checked={false} onClick={() => ui.set({ capture: null, fillUp: { car: garage.find((c) => c.id === request.to)?.id } })}><Fuel size={16} />Fill-up</button>}
          </div>
        )}
        <textarea
          ref={field} rows={as === 'note' ? 4 : 2} value={text} aria-label="What is on your mind?" placeholder={hint}
          enterKeyHint={as === 'note' ? 'enter' : 'done'} autoCapitalize="sentences"
          onChange={(e) => change(e.target.value)}
          onPaste={(e) => {
            if (!e.clipboardData.files.length) return;
            e.preventDefault();
            attach([...e.clipboardData.files]);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter' && (hasMod(e) || (as !== 'note' && !e.shiftKey))) save();
            else return;
            e.preventDefault();
          }}
        />
        {(found.length > 0 || usesToday || files.length > 0) && (
          <div className="chips" onClick={() => field.current?.focus()}>
            {found.map((f) => (
              <button key={f.phrase} type="button" className={f.priority ? `p${f.priority}` : ''} title={`Keep “${f.phrase}” as text`} onClick={() => setKeep([...keep, f.phrase])}>
                {inWords(f)}<X size={13} />
              </button>
            ))}
            {usesToday && <button type="button" title="No date" onClick={() => setToday(false)}>Today<X size={13} /></button>}
            {files.map((f, i) => <button key={i} type="button" title="Remove" onClick={() => setFiles(files.filter((x) => x !== f))}><Paperclip size={13} />{f.name}<X size={13} /></button>)}
          </div>
        )}
        {added && <p className="added"><Check size={16} />{added}</p>}
        {voice.state === 'off' && <p className="unseen" role="status">{added || understood}</p>}
        {voice.problem && (
          <div className="problem" role="alert">
            <p>{voice.problem.message}</p>
            {voice.problem.setUp && <button type="button" onClick={() => { close(); openSettings('Voice notes'); }}>Set up</button>}
            {voice.problem.recording && <button type="button" onClick={voice.retry}>Try again</button>}
            {voice.problem.recording && <button type="button" onClick={() => { setFiles([...files, voice.problem!.recording!]); voice.forget(); }}>Attach the recording</button>}
          </div>
        )}
        <div className="actions">
          {canSpeak && <button
            type="button" className={`icon mic ${voice.state}`} disabled={voice.state === 'working'} aria-pressed={voice.state === 'listening'}
            aria-label={voice.state === 'listening' ? 'Stop' : 'Speak'} title={voice.state === 'listening' ? 'Stop' : 'Speak'} onClick={voice.toggle}
          >{voice.state === 'listening' ? <Square size={15} fill="currentColor" /> : <Mic size={18} />}</button>}
          {voice.state !== 'off' && <span className="voice-state" role="status">{{ starting: 'Starting…', listening: <Clock />, working: 'Writing it down…' }[voice.state]}</span>}
          <button type="button" className="icon" aria-label="Attach file" title="Attach file" onClick={pick}><Paperclip size={18} /></button>
          {request.answers ? <span className="place">{place}</span>
            : <button type="button" className="place" title="Choose another place" onClick={() => ui.set({ picker: { mode: 'add', ids: [] } })}><span>Goes to {place}</span><ChevronDown size={15} /></button>}
          <button className="primary" disabled={voice.state === 'working' || (voice.state === 'off' && !text.trim() && !files.length && !voice.problem?.recording)}>Add</button>
        </div>
      </form></div>
    </Veil>
  );
}

/** The button is there when speech can be written down, or when someone came here to speak and has to be told what is missing. */
function useCanSpeak(request: CaptureRequest): boolean {
  const [can, setCan] = useState(request.voice || saved('speech') === 'yes');
  useEffect(() => void canListen().then((yes) => setCan(request.voice || yes)), []);
  return can;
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

/** Speaking instead of typing. What is said comes below what is there already. `keep` gets the recording, where that is wanted too. */
function useVoice(text: string, as: Capture, change: (text: string) => void, save: () => void, keep?: (recording: File) => void) {
  const [state, setState] = useState<'off' | 'starting' | 'listening' | 'working'>('off');
  const [problem, setProblem] = useState<VoiceError | null>(null);
  const [saveNow, setSaveNow] = useState(0);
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
        if (mine.saveAfter && (said || keep || mine.before.trim())) setSaveNow((n) => n + 1);
        else if (!said && !keep) setProblem(new VoiceError('No words were understood'));
      }),
      (error: unknown) => over(() => setProblem(error instanceof VoiceError ? error : new VoiceError(messageOf(error)))),
    );
  };

  const start = () => {
    setState('starting');
    begin(async (mine) => {
      const listening = await listen((said) => session.current === mine && write(mine.before, said), keep && ((r) => session.current === mine && keep(r)));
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
      begin(async () => {
        const said = await transcribe(recording);
        keep?.(recording);
        return said;
      });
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
