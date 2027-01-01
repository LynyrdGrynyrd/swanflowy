import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, FileText, Fuel, Image, Lightbulb, Mic, Paperclip, Square, SquareCheck, X } from 'lucide-react';
import { addTo, captured, cars, dateInside, dayOf, deadlineIn, deadlineInWords, describeDate, describeDue, dueIn, formatDate, fromText, IDEAS, INBOX, isDay, isMoments, isPlan, LIST_FOR, merge3, nameOfList, NOTES, readTodo, spoken, withDue, withoutSaved, workDate, type Capture, type Tree, type Found } from '@swanflowy/core';
import { go, openBullet, openSettings, reveal } from '../address.ts';
import { messageOf } from '../data/api.ts';
import { disk, outline } from '../data/engine.ts';
import { chooseFiles, prepareFiles, uploadNew } from '../data/files.ts';
import { hasMod } from '../keys.ts';
import { nameOf } from '../outline/names.ts';
import { PLACES } from '../places.ts';
import { Radio } from '../Radio.tsx';
import { useStore } from '../store.ts';
import { captureKey, closeCapture, fail, saved, toast, ui, type CaptureRequest } from '../ui.ts';
import { Veil } from '../Veil.tsx';
import { canListen, canRecord, listen, transcribe, VoiceError, type Listening } from '../voice.ts';
import { useAfterTyping, useWriting } from './DraftRecovery.tsx';
import { notesInTrash } from './notesDestination.ts';
import { useHeight } from './Sheet.tsx';
import { useSuggestions } from './useSuggestions.ts';

const KINDS: [Capture, string, typeof FileText, string][] = [
  ['todo', 'To-do', SquareCheck, 'Call Ana friday 3pm'],
  ['note', 'Note', FileText, 'The first line is the title'],
  ['idea', 'Idea', Lightbulb, 'Something to come back to'],
];

const dueOf = (t: Tree) => workDate({ text: t.text ?? '', note: t.note ?? '' });

/** On a phone, one thing often comes after another. A line for a day or a person is one, and so is what was shared or said to the phone from outside. */
const staysOpen = ({ to, text, files, voice }: CaptureRequest, as: Capture) =>
  !(to && as === 'note') && text === undefined && !files && !voice && matchMedia('(pointer: coarse)').matches;

export function CaptureBox() {
  const request = useStore(ui, (s) => s.capture);
  return request ? <Box key={request.n} request={request} /> : null;
}

function Box({ request }: { request: CaptureRequest }) {
  const [opened] = useState(request);
  const external = request.text !== undefined || !!request.files || !!request.voice;
  const [files, setFiles] = useState<File[]>(request.files ?? []);
  const [fileProblem, setFileProblem] = useState('');
  const saving = useStore(ui, (s) => s.savingCapture === request);
  const waiting = useStore(ui, (s) => s.shares.length);
  const field = useRef<HTMLTextAreaElement>(null);
  const { value: { as: chosen, text, keep, today }, to: destination, update, forget, note: recovery, description, notice } = useWriting(captureKey(opened),
    { as: request.as, text: request.appointment ?? request.text ?? '', keep: [], today: request.today === true, to: request.to },
    () => field.current?.focus(), {
      external, files: files.length > 0, waiting: waiting > 0, moved: request === opened ? undefined : request,
      onDiscard: () => { voice.cancel(); voice.forget(); setFiles([]); setFileProblem(''); },
    });
  /** Where the last one went, while the box stays open for the next. */
  const [added, setAdded] = useState('');
  const canWrite = useCanSpeak(request);
  /** For who has a list with fill-ups. */
  const [garage] = useState(() => cars(outline));
  // A moment is always a note. Returning to another list restores the original choice.
  const isMoment = !!destination && isMoments(outline, destination);
  const as = isMoment ? 'note' : chosen;
  const now = new Date();
  useEffect(() => { if (!saving) field.current?.focus(); }, [request.to, saving]);
  // What was kept from last time goes on at its end.
  useEffect(() => field.current?.setSelectionRange(text.length, text.length), []);
  useHeight(field, text);
  useSuggestions(field);
  const change = (v: string) => {
    if (v) setAdded('');
    update({ text: v });
  };
  const close = () => { if (ui.get().capture === request) closeCapture(); };
  const lines = as === 'todo' ? text.split('\n').filter((l) => l.trim()).map((l) => readTodo(l, now, keep)) : [];
  const found: Found[] = lines.flatMap((l) => l.found);
  const limit = lines.length === 1 && lines[0]!.deadline;
  const inWords = (f: Found) => (f.deadline ? deadlineInWords(f.deadline, now) : f.due ? (limit ? 'Work date · ' : '') + describeDue(f.due, now) : `Priority ${f.priority}`);
  const usesToday = as === 'todo' && today && (!lines.length || lines.some((l) => !dueIn({ text: l.text, note: '' })));

  const warning = limit && dayOf(dueIn({ text: lines[0]!.text, note: '' })?.date ?? (usesToday ? formatDate(now) : '')) > limit
    ? 'The work date is after the deadline.' : '';

  // The list that a bullet opened from the page belongs to is only right for as long as that is what is being added.
  const to = destination ?? (as === 'note' ? INBOX : LIST_FOR[as]);
  const place = isDay(to) ? describeDate(to) : nameOf(to);
  // A new Notes list can be created on first use. Restoring a deleted one requires a separate choice.
  const unavailable = () => to === NOTES ? notesInTrash() : !nameOfList(to) && outline.isDeleted(to);
  const [missing, setMissing] = useState<string>();
  // Later, the voice says more than the words.
  const canSpeak = canWrite || (isMoment && canRecord());
  const attach = (more: File[]) => {
    if (more.length) setAdded('');
    setFiles((f) => [...f, ...more]);
  };
  const voice = useVoice(text, as, change, () => latest.current(), isMoment ? (recording) => attach([recording]) : undefined);

  /** The chips below the text, for who can't see them. Once the typing is over, and not while the voice has something of its own to say. */
  const chips = [...found.map(inWords), ...(usesToday ? ['Today'] : []), ...files.map((f) => f.name)].join(', ');
  const message = [chips, warning, notice].filter(Boolean).join('. ');
  const understood = useAfterTyping(text, message, !!added || voice.state !== 'off');

  const save = async () => {
    // What is being said belongs to it. This runs again when it is written down.
    if (ui.get().savingCapture === request || voice.finish()) return;
    const attached = voice.problem?.recording ? [...files, voice.problem.recording] : files;
    // In the journal there are no titles: each line is a bullet of that day, or of its plan.
    const written = as === 'note' && (isDay(to) || isPlan(to)) ? fromText(text) : captured(text, as, { now, keep });
    // Among many open tabs there are often some that were saved before.
    const { fresh: trees, known } = to === IDEAS && !attached.length ? withoutSaved(outline, written) : { fresh: written, known: [] };
    if (known.length && !trees.length) {
      forget();
      close();
      return toast(known.length > 1 ? 'They are all in Ideas already' : 'That is in Ideas already', { label: 'Show', run: () => openBullet(known.length > 1 ? to : known[0]!) });
    }
    const first = attached[0];
    if (first) {
      const name = isMoment && first.type.startsWith('audio/') ? 'Voice note' : first.name;
      if (!trees.length) trees.push({ text: name, kind: as === 'note' ? 'bullet' : as, children: [] });
      else if (isMoment && dayOnly(trees[0]!.text ?? '')) trees[0]!.text = name + ' ' + trees[0]!.text;
    }
    if (!trees.length) return close();
    if (to === INBOX && as === 'note') for (const t of trees) t.collapsed = t.children.length > 0;
    if (request.answers) for (const t of trees) t.note = [t.note, `#${request.answers.key}`].filter(Boolean).join(' ');
    if (usesToday) for (const t of trees) if (!dueOf(t)) t.text = `${t.text} @${formatDate(now)}`;
    if (unavailable()) return setMissing(to);
    let ids: string[];
    if (attached.length) {
      ui.set({ savingCapture: request });
      setFileProblem('');
      try {
        const { refs, blobs } = await prepareFiles(attached);
        if (ui.get().capture !== request) return;
        if (unavailable()) return setMissing(to);
        trees[0]!.files = refs;
        const made = addTo(outline, to, trees);
        ids = made.ids;
        await outline.runImport(made.drafts, async (entries) => {
          await disk.saveWithFiles(entries, blobs, () => {
            if (ui.get().capture !== request || unavailable()) throw new Error('Choose another place.');
          });
          return 'shared';
        }, 'capture');
        void uploadNew().catch(fail);
      } catch (error) {
        if (unavailable()) return setMissing(to);
        setFileProblem(error instanceof DOMException && error.name === 'QuotaExceededError'
          ? 'Storage is full. Free up space or remove a file and try again.'
          : 'Couldn’t save the files. ' + messageOf(error));
        return;
      } finally {
        if (ui.get().savingCapture === request) ui.set({ savingCapture: undefined });
      }
      if (ui.get().capture !== request) return;
    } else {
      const made = addTo(outline, to, trees);
      ids = made.ids;
      outline.run(made.drafts);
    }
    // What is due today is easier to find there than in the inbox.
    const isToday = !destination && as === 'todo' && trees.every((t) => dayOf(dueOf(t)?.date ?? '9') <= formatDate(now));
    const due = as === 'todo' && trees.length === 1 && dueOf(trees[0]!)?.date;
    const deadline = as === 'todo' && trees.length === 1 && deadlineIn({ note: trees[0]!.note ?? '' })?.date;
    const when = deadline ? `. ${deadlineInWords(deadline, now)}${due ? `. Planned for ${dateInside(due, now)}` : ''}`
      : isToday ? ', for today' : due ? `, for ${dateInside(due, now)}` : '';
    const count = as === 'idea' && trees.length > 1 ? `${trees.length} ` : '';
    const left = known.length ? `. ${known.length} ${known.length > 1 ? 'were' : 'was'} there already` : '';
    const said = `Added ${count}to ${place}${when}${left}`;
    forget();
    if (!ui.get().shares.length && staysOpen({ ...request, to: destination }, as)) {
      setFiles([]);
      voice.forget();
      setAdded(said);
      return;
    }
    close();
    toast(said, { label: 'Show', run: () => (isToday ? go(PLACES.today.to) : ids.length === 1 ? reveal(ids[0]!) : openBullet(to)) }, 4000);
  };

  const latest = useRef(save);
  latest.current = save;

  const hint = request.answers ? 'A line is enough' : as === 'note' && isDay(to) ? 'How was it?' : as === 'note' && isMoment ? 'What happened?' : KINDS.find(([k]) => k === as)![3];
  const pick = () => chooseFiles(attach);
  const canDismiss = !files.length && voice.state === 'off' && !voice.problem?.recording;
  const describedBy = [request.answers?.question && 'capture-question', description].filter(Boolean).join(' ') || undefined;

  return (
    <Veil close={() => canDismiss && close()} escape={() => voice.cancel() || close()}>
      <div className="dialog capture" role="dialog" aria-label="Quick add">
      {saving && <p role="status">Saving files…</p>}
      <form inert={saving} onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="capture-head">
          {request.answers ? <p className="question" id="capture-question">{request.answers.question}</p>
            : isMoment ? <MomentDate text={text} change={change} /> : (
            <div className="kinds">
              <div role="radiogroup" aria-label="Kind">
                {KINDS.map(([kind, label, Icon]) => (
                  <Radio key={kind} checked={as === kind} onClick={(e) => {
                    update({ as: kind });
                    // A click or tap goes straight back to writing. A key stays on the choice.
                    if (e.detail) field.current?.focus();
                  }}><Icon size={16} />{label}</Radio>
                ))}
              </div>
              {!external && !waiting && garage.length > 0 && <button type="button" onClick={() => ui.set({ capture: null, fillUp: { car: garage.find((c) => c.id === request.to)?.id } })}><Fuel size={16} />Fill-up</button>}
            </div>
          )}
          {(!external || (!!request.unreadable && !text)) && canDismiss &&
            <button className="icon" type="button" aria-label="Close" title="Close quick add" onClick={close}><X size={19} /></button>}
        </div>
        <textarea
          ref={field} rows={as === 'note' ? 4 : 2} value={text} aria-label="What is on your mind?" aria-describedby={describedBy} placeholder={hint}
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
        {(found.length > 0 || (usesToday && !added) || files.length > 0) && (
          <div className="chips" onClick={() => field.current?.focus()}>
            {found.map((f, i) => (
              <button key={i} type="button" className={f.priority ? `p${f.priority}` : ''} title={`Keep “${f.phrase}” as text`} onClick={() => update({ keep: [...keep, f.phrase] })}>
                {inWords(f)}<X size={13} />
              </button>
            ))}
            {usesToday && <button type="button" title="No date" aria-label="Today, remove date" onClick={() => update({ today: false })}>Today<X size={13} /></button>}
            {files.map((f, i) => (
              <button key={i} type="button" title="Remove" aria-label={`Remove ${f.name}`} onClick={() => { setFiles(files.filter((_, j) => i !== j)); setFileProblem(''); }}>
                {isMoment && f.type.startsWith('image/') ? <Preview file={f} /> : <><Paperclip size={13} />{f.name}</>}
                <X size={13} />
              </button>
            ))}
          </div>
        )}
        {warning && <p className="hint">{warning}</p>}
        {waiting > 0 && <p className="hint" role="status">{waiting} {waiting === 1 ? 'share' : 'shares'} waiting.{external && (text.trim() || files.length > 0) ? ' Back discards this share.' : ''}</p>}
        {!!request.unreadable && <p className="problem" role="alert">Couldn’t read {request.unreadable} shared {request.unreadable === 1 ? 'file. Share it' : 'files. Share them'} again.</p>}
        {missing === to && unavailable() && <p className="problem" role="alert">{to === NOTES ? 'Notes is in Trash.' : 'That place is no longer available.'} Choose another place.</p>}
        {fileProblem && <p className="problem" role="alert">{fileProblem}</p>}
        {!text && recovery}
        {added && <p className="added"><Check size={16} />{added}</p>}
        {voice.state === 'off' && <p className="unseen" role="status">{added || (!text && notice ? message : understood)}</p>}
        {/* Say when recording starts, without reading each second of the clock. */}
        <span className="unseen" aria-live="polite">{voice.state === 'listening' && 'Listening'}</span>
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
          {voice.state !== 'off' && <span className="voice-state" role="status" aria-live={voice.state === 'listening' ? 'off' : undefined}>{{ starting: 'Starting…', listening: <Clock />, working: 'Writing it down…' }[voice.state]}</span>}
          {isMoment && <button type="button" className="icon" aria-label="Add photos" title="Add photos" onClick={() => chooseFiles(attach, { accept: 'image/*' })}><Image size={18} /></button>}
          <button type="button" className="icon" aria-label="Attach file" title="Attach file" onClick={pick}><Paperclip size={18} /></button>
          {request.answers ? <span className="place">{place}</span>
            : <button type="button" className="place" title="Choose another place" onClick={() => ui.set({ picker: { mode: 'add', ids: [] } })}><span>Goes to {place}</span><ChevronDown size={15} /></button>}
          <button className="primary" disabled={voice.state === 'working' || (voice.state === 'off' && !text.trim() && !files.length && !voice.problem?.recording)}>Add</button>
        </div>
        {/* On a small screen Add must come before Discard, even with large text. */}
        {text && recovery}
      </form></div>
    </Veil>
  );
}

const dayOnly = (text: string) => /^@\d{4}-\d\d-\d\d$/.test(text.trim());

/** The first line becomes the moment. Keep its time and repeat, and leave later lines alone. */
function MomentDate({ text, change }: { text: string; change: (value: string) => void }) {
  const title = text.match(/^\s*.*/)?.[0] ?? '';
  const due = dueIn({ text: title, note: '' });
  const setDay = (day: string) => {
    const line = withDue({ text: title, note: '' }, day ? day + (due ? title.slice(due.start + 11, due.end) : '') : null).v;
    change(line + (!title.trim() && day ? ' ' : '') + text.slice(title.length));
  };
  return <label className="time">Date<input type="date" aria-label="Date of moment" max="9999-12-31"
    value={due ? dayOf(due.date) : formatDate(new Date())} onChange={(e) => setDay(e.target.value)} /></label>;
}

function Preview({ file }: { file: File }) {
  const image = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState<File>();
  useEffect(() => {
    if (!image.current) return;
    const url = URL.createObjectURL(file);
    image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return failed === file ? file.name : <img ref={image} alt="" onError={() => setFailed(file)} />;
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
  const session = useRef<{ before: string; preview?: string; listening?: Listening; saveAfter?: boolean; retry?: VoiceError } | null>(null);
  const now = useRef({ text, as });
  now.current = { text, as };

  const append = (before: string, said: string) => before.trim() && said
    ? before.trimEnd() + (keep && dayOnly(before) ? ' ' : '\n') + said : before + said;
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
        const words = spoken(said, now.current.as);
        const current = now.current.text;
        // A late answer must also keep what was typed, even into an Android preview.
        const result = mine.preview === undefined ? append(current, words) : merge3(mine.preview, current, append(mine.before, words));
        change(result);
        if (mine.saveAfter && (result.trim() || keep)) setSaveNow((n) => n + 1);
        else if (!said && !keep) setProblem(new VoiceError('No words were understood'));
      }),
      (error: unknown) => over(() => setProblem(error instanceof VoiceError ? error : new VoiceError(messageOf(error)))),
    );
  };

  const start = () => {
    setState('starting');
    begin(async (mine) => {
      const listening = await listen((said) => {
        if (session.current !== mine) return;
        if (mine.preview === undefined) mine.before = now.current.text;
        else if (mine.preview !== now.current.text) return;
        mine.preview = append(mine.before, said);
        now.current.text = mine.preview;
        change(mine.preview);
      }, keep && ((r) => session.current === mine && keep(r)));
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
    if (mine.preview === now.current.text) change(mine.before);
    if (mine.retry) setProblem(mine.retry);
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
      if (!recording || !problem) return;
      setState('working');
      begin(async (mine) => {
        mine.retry = problem;
        const said = await transcribe(recording);
        if (session.current === mine) keep?.(recording);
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
