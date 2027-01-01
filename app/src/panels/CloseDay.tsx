import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Flag } from 'lucide-react';
import {
  addDays, addTo, describeDate, describeDue, dueIn, formatDate, INBOX, isFirst, joinDue, letGo, newFirst, putFirst, takeBack, toClose, workDate, type Node,
} from '@swanflowy/core';
import { openPlan } from '../address.ts';
import { outline, useOutlineVersion } from '../data/engine.ts';
import { AboutToday } from '../journal/CheckLine.tsx';
import { undo } from '../outline/actions.ts';
import { addDate } from '../outline/commands.ts';
import { leave } from '../outline/motion.ts';
import { labelOf, nameOf } from '../outline/names.ts';
import { CheckMark } from '../outline/RowView.tsx';
import { rowOf, run } from '../screen.ts';
import { useStore } from '../store.ts';
import { redraw, save, toast, ui } from '../ui.ts';
import { Veil } from '../Veil.tsx';
import { AppointmentLine } from './Appointments.tsx';
import { useAfterTyping, useWriting } from './DraftRecovery.tsx';
import { complete, deadlineLabel, later, listOf } from './pages.tsx';
import { useSuggestions } from './useSuggestions.ts';
import { swipe } from './swipe.ts';
import './dialogs.css';

/** So many at a time. When one is decided, the next one comes. */
const HANDFUL = 4;
const NOTHING = 'That was all of it.';
const STEPS = ['left', 'inbox', 'tomorrow', 'journal', 'end'] as const;
const close = () => ui.set({ closing: null });

/** The end of a day, one step after the other. What is decided is kept at once, so it can be stopped anywhere, and begun again with what is left. */
export function CloseDay() {
  const now = useStore(ui, (s) => s.closing);
  return now && <Steps key={now.getTime()} now={now} />;
}

function Steps({ now }: { now: Date }) {
  useOutlineVersion();
  useStore(ui, (s) => s.tick);
  const [gone] = useState(() => new Set<string>());
  const day = toClose(outline, now, gone);
  const next = (step: number) => STEPS.findIndex((s, i) => i > step && (s === 'left' || s === 'inbox' ? day[s].length : s !== 'journal' || day.journal));
  const [at, setAt] = useState(() => next(-1));
  const step = STEPS[at]!;
  const isEnd = step === 'end';
  const goOn = () => {
    // Its Undo would be for what is done in the next step.
    ui.set({ toast: null });
    setAt(next(at));
  };
  useEffect(() => {
    if (!isEnd) return;
    save('closed', formatDate(now));
    redraw();
  }, [isEnd]);
  const first = day.tomorrow.filter((n) => isFirst(n, now));
  const drop = (node: Node, entry: HTMLElement) => {
    gone.add(node.id);
    leave(entry, false);
    run(letGo(node, now));
    const after = outline.get(node.id)!;
    const due = workDate(after);
    toast(due ? `Skipped. Next: ${describeDate(due.date, now)}` : deadlineLabel(after, now) ?? `No date any more. It is still in ${nameOf(node.parent)}`, { label: 'Undo', run: undo });
  };
  return (
    <Veil close={close}>
      <div className={`dialog closing${isEnd ? ' end' : ''}`} role="dialog" aria-label="Close the day">
        {step === 'left' && (
          <Step key={step} title="What is left" about={!day.left.length ? NOTHING : `“Let it go” removes the work date. The to-do and any deadline stay.${day.left.some((n) => dueIn(n)!.repeat) ? ' “Skip it” is until the next time.' : ''}`}>
            <Choices nodes={day.left} now={now} drop={drop} />
          </Step>
        )}
        {step === 'inbox' && <Inbox key={step} nodes={day.inbox} now={now} />}
        {step === 'tomorrow' && <Tomorrow key={step} nodes={day.tomorrow} count={first.length} now={now} />}
        {step === 'journal' && <Step key={step} title="How was today?"><AboutToday day={formatDate(now)} /></Step>}
        {isEnd && (
          <Step key={step} title="Done for today" about={first.length
            ? <>Tomorrow begins with {first.map((n, i) => <span key={n.id}>{i > 0 && (i < first.length - 1 ? ', ' : ' and ')}<b>{labelOf(n.id)}</b></span>)}. The rest can wait.</>
            : 'The rest can wait until tomorrow.'} />
        )}
        <div className="actions">
          {isEnd ? <button onClick={() => openPlan(formatDate(addDays(now, 1)))}>Plan tomorrow…</button> : <button onClick={close}>Stop here</button>}
          <button className="primary" onClick={isEnd ? close : goOn}>{isEnd ? 'Done' : 'Next'}</button>
        </div>
      </div>
    </Veil>
  );
}

/** Give a closing dialog the first chance to return focus. Its opener may still be here when the step redraws. */
function useFallbackFocus(focus: () => void) {
  useEffect(() => {
    if (document.activeElement !== document.body) return;
    const frame = requestAnimationFrame(() => { if (document.activeElement === document.body) focus(); });
    return () => cancelAnimationFrame(frame);
  });
}

/** Its title gets the focus: a screen reader reads that and what is below it, and the keyboard goes on from there. */
function Step({ title, about, children }: { title: string; about?: React.ReactNode; children?: React.ReactNode }) {
  const head = useRef<HTMLHeadingElement>(null);
  // Once the first field has appeared, focusing the heading can take a keystroke away from it.
  useLayoutEffect(() => head.current!.focus(), []);
  useFallbackFocus(() => head.current?.focus());
  return (
    <div className="step">
      <h2 ref={head} tabIndex={-1} aria-describedby="about-step">{title}</h2>
      {about && <p id="about-step" role="status">{about}</p>}
      {children}
    </div>
  );
}

/** Something that wants to be decided, with a tap for each way. Inbox entries can be filed. Dated entries can be let go. */
function Choices({ nodes, now, drop }: { nodes: Node[]; now: Date; drop?: (node: Node, entry: HTMLElement) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const at = useRef(0);
  const buttons = () => [...list.current!.querySelectorAll<HTMLElement>('button:not([inert] *)')];
  // The same button of what takes the place of the one that is gone.
  useFallbackFocus(() => { if (list.current) buttons()[at.current]?.focus(); });
  return (
    <div ref={list} onFocus={(e) => { at.current = buttons().indexOf(e.target); }}>
      {nodes.slice(0, HANDFUL).map((n) => <Choice key={n.id} node={n} now={now} drop={drop} />)}
      {nodes.length > HANDFUL && <p className="rest">and {nodes.length - HANDFUL} more</p>}
    </div>
  );
}

function Choice({ node: item, now, drop }: { node: Node; now: Date; drop?: (node: Node, entry: HTMLElement) => void }) {
  const entry = useRef<HTMLDivElement>(null);
  // Dates and completion belong to the original. Filing moves the Inbox entry itself.
  const node = outline.content(item.id)!;
  const due = workDate(node);
  const when = due && describeDue(joinDue(due.date, due.repeat), now);
  const small = [when !== 'Today' && when, deadlineLabel(node, now), listOf(node)].filter(Boolean).join('  ·  ');
  const way = (label: string, act: (entry: HTMLElement) => void) => <button aria-label={`${label}: ${labelOf(node.id)}`} onClick={() => act(entry.current!)}>{label}</button>;
  return (
    <div className={`entry${node.priority ? ` p${node.priority}` : ''}`} ref={entry} data-later="Tomorrow" onPointerDown={(e) => swipe(e, () => complete(node, entry.current!), () => later(node, entry.current!, now))}>
      <button className="check" role="checkbox" aria-checked={false} aria-label={`Complete ${labelOf(node.id)}`} onClick={() => complete(node, entry.current!)}><CheckMark /></button>
      <button className="what" onClick={() => ui.set({ sheet: node.id })}><span>{labelOf(node.id)}</span>{small && <small>{small}</small>}</button>
      <div className="buttons">
        {way('Tomorrow', (el) => later(node, el, now))}
        {way('Another day', () => addDate(rowOf(node.id)!))}
        {!drop && way('Move to…', () => ui.set({ picker: { mode: 'move', ids: [item.id] } }))}
        {drop && due && way(due.repeat ? 'Skip it' : 'Let it go', (el) => drop(node, el))}
      </div>
    </div>
  );
}

/** Always the same ones: with another one for each that gets a day, it would be work. */
function Inbox({ nodes, now }: { nodes: Node[]; now: Date }) {
  const [ids] = useState(() => nodes.slice(0, HANDFUL).map((n) => n.id));
  const shown = nodes.filter((n) => ids.includes(n.id));
  const more = nodes.length - shown.length;
  return (
    <Step title="In the inbox" about={shown.length ? 'Give something a day, move it to a list or leave it for later.' : NOTHING}>
      <Choices nodes={shown} now={now} />
      {more > 0 && <p className="rest">{more} more can wait there.</p>}
    </Step>
  );
}

function Tomorrow({ nodes, count, now }: { nodes: Node[]; count: number; now: Date }) {
  // They stay in their places while one chooses.
  const [ids, setIds] = useState(() => nodes.map((n) => n.id));
  const field = useRef<HTMLInputElement>(null);
  useSuggestions(field);
  const { value: { text: typed }, update, forget, note: recovery, notice } = useWriting('tomorrow:' + formatDate(addDays(now, 1)),
    { text: '', as: 'todo', keep: [], today: false }, () => field.current?.focus());
  const saved = useAfterTyping(typed, notice, !typed);
  const before = useRef(new Map<string, Node>());
  const shown = ids.flatMap((id) => outline.get(id) ?? []).filter((n) => n.done === null && !outline.isDeleted(n.id));
  const isFull = count >= 3;
  const choose = (n: Node) => {
    if (isFirst(n, now)) return void run(takeBack(n, before.current.get(n.id)));
    before.current.set(n.id, n);
    run(putFirst(n, now));
  };
  const add = () => {
    if (!typed.trim()) return;
    // When the third was chosen meanwhile, it is still for tomorrow.
    const made = addTo(outline, INBOX, [{ ...newFirst(typed, now), ...(isFull && { priority: null }) }]);
    run(made.drafts);
    setIds([...made.ids, ...ids]);
    forget();
  };
  // Also when it is left without Enter.
  const latest = useRef(add);
  latest.current = add;
  useEffect(() => () => latest.current(), []);
  return (
    <Step title="Three for tomorrow" about={count <= 3 ? 'They get priority 1, and come first on Today, after what has a time.'
      : `${count} have priority 1 for tomorrow already. Tap the ${count === 4 ? 'one that matters' : `${count - 3} that matter`} least.`}>
      <AppointmentLine day={formatDate(addDays(now, 1))} />
      {/* Above the others, where the keyboard of a phone does not cover it. */}
      <form onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input ref={field} value={typed} readOnly={isFull && !typed} placeholder={isFull ? 'Three are enough' : 'Something new, or choose below'} aria-label="Something new for tomorrow" autoCapitalize="sentences" enterKeyHint="done" onChange={(e) => update({ text: e.target.value })} />
        {typed.trim() && <button>Add</button>}
      </form>
      {recovery}
      <p className="unseen" role="status">{isFull ? 'Three are enough' : typed ? saved : notice || `${count} of 3 chosen`}</p>
      {shown.map((n) => {
        const isIt = isFirst(n, now);
        const due = workDate(n);
        const detail = [deadlineLabel(n, now), listOf(n)].filter(Boolean).join('  ·  ');
        return (
          <button key={n.id} className={`entry${n.priority ? ` p${n.priority}` : ''}`} aria-pressed={isIt} disabled={isFull && !isIt} onClick={() => choose(n)}>
            <Flag size={17} />
            <span className="what"><span>{labelOf(n.id)}</span>{detail && <small>{detail}</small>}</span>
            {due && <span className="when">{describeDate(due.date, now)}</span>}
          </button>
        );
      })}
    </Step>
  );
}
