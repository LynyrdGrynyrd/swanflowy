import { useEffect, useRef, useState } from 'react';
import { Flag } from 'lucide-react';
import {
  addDays, addTo, describeDate, describeDue, dueIn, formatDate, INBOX, isFirst, joinDue, letGo, newFirst, putFirst, takeBack, titleOf, toClose, type Node,
} from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { AboutToday } from '../journal/CheckLine.tsx';
import { undo } from '../outline/actions.ts';
import { addDate } from '../outline/commands.ts';
import { leave } from '../outline/motion.ts';
import { nameOf } from '../outline/names.ts';
import { CheckMark } from '../outline/RowView.tsx';
import { rowOf, run } from '../screen.ts';
import { useStore } from '../store.ts';
import { redraw, save, toast, ui } from '../ui.ts';
import { AppointmentLine } from './Appointments.tsx';
import { useOutlineVersion } from './chrome.tsx';
import { isOff, setOff } from './OneThing.tsx';
import { Veil } from './overlays.tsx';
import { complete, later, listOf } from './pages.tsx';
import { swipe } from './swipe.ts';

/** So many at a time. When one is decided, the next one comes. */
const HANDFUL = 4;
const NOTHING = 'That was all of it.';
const STEPS = ['left', 'inbox', 'tomorrow', 'journal', 'end'] as const;
const close = () => ui.set({ closing: null });
const name = (n: Node) => titleOf(n.text) || 'Untitled';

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
    run([letGo(node, now)]);
    const due = dueIn(outline.get(node.id)!);
    toast(due ? `Skipped. Next: ${describeDate(due.date)}` : `No date any more. It is still in ${nameOf(node.parent)}`, { label: 'Undo', run: undo });
  };
  return (
    <Veil close={close}>
      <div className={`dialog closing${isEnd ? ' end' : ''}`} role="dialog" aria-label="Close the day">
        {step === 'left' && (
          <Step key={step} title="What is left" about={!day.left.length ? NOTHING : `“Let it go” takes only the date away: the to-do stays in its list.${day.left.some((n) => dueIn(n)!.repeat) ? ' “Skip it” is until the next time.' : ''}`}>
            <Choices nodes={day.left} now={now} drop={drop} />
          </Step>
        )}
        {step === 'inbox' && <Inbox key={step} nodes={day.inbox} now={now} />}
        {step === 'tomorrow' && <Tomorrow key={step} nodes={day.tomorrow} count={first.length} now={now} />}
        {step === 'journal' && <Step key={step} title="How was today?"><AboutToday day={formatDate(now)} /></Step>}
        {isEnd && (
          <Step key={step} title="Done for today" about={first.length
            ? <>Tomorrow begins with {first.map((n, i) => <span key={n.id}>{i > 0 && (i < first.length - 1 ? ', ' : ' and ')}<b>{name(n)}</b></span>)}. The rest can wait.</>
            : 'The rest can wait until tomorrow.'}>
            {isOff('evening') && <p className="hint">Today does not offer this in the evening on this device. <button onClick={() => setOff('evening', false)}>Offer it again</button></p>}
          </Step>
        )}
        <div className="actions">
          {!isEnd && <button onClick={close}>Stop here</button>}
          <button className="primary" onClick={isEnd ? close : goOn}>{isEnd ? 'Done' : 'Next'}</button>
        </div>
      </div>
    </Veil>
  );
}

/** Its title gets the focus: a screen reader reads that and what is below it, and the keyboard goes on from there. */
function Step({ title, about, children }: { title: string; about?: React.ReactNode; children?: React.ReactNode }) {
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => head.current!.focus(), []);
  // What had the focus may be gone.
  useEffect(() => { if (document.activeElement === document.body) head.current!.focus(); });
  return (
    <>
      <h2 ref={head} tabIndex={-1} aria-describedby="about-step">{title}</h2>
      {about && <p id="about-step" role="status">{about}</p>}
      {children}
    </>
  );
}

/** Something that wants to be decided, with a tap for each way. Without `drop` it can only be left where it is. */
function Choices({ nodes, now, drop }: { nodes: Node[]; now: Date; drop?: (node: Node, entry: HTMLElement) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const at = useRef(0);
  const buttons = () => [...list.current!.querySelectorAll<HTMLElement>('button:not([inert] *)')];
  // The same button of what takes the place of the one that is gone.
  useEffect(() => { if (document.activeElement === document.body) buttons()[at.current]?.focus(); });
  return (
    <div ref={list} onFocus={(e) => { at.current = buttons().indexOf(e.target); }}>
      {nodes.slice(0, HANDFUL).map((n) => <Choice key={n.id} node={n} now={now} drop={drop} />)}
      {nodes.length > HANDFUL && <p className="rest">and {nodes.length - HANDFUL} more</p>}
    </div>
  );
}

function Choice({ node, now, drop }: { node: Node; now: Date; drop?: (node: Node, entry: HTMLElement) => void }) {
  const entry = useRef<HTMLDivElement>(null);
  const due = dueIn(node);
  const when = due && describeDue(joinDue(due.date, due.repeat), now);
  const small = [when !== 'Today' && when, listOf(node)].filter(Boolean).join('  ·  ');
  const way = (label: string, act: (entry: HTMLElement) => void) => <button aria-label={`${label}: ${name(node)}`} onClick={() => act(entry.current!)}>{label}</button>;
  return (
    <div className={`entry${node.priority ? ` p${node.priority}` : ''}`} ref={entry} data-later="Tomorrow" onPointerDown={(e) => swipe(e, () => complete(node, entry.current!), () => later(node, entry.current!, now))}>
      <button className="check" role="checkbox" aria-checked={false} aria-label={`Complete ${name(node)}`} onClick={() => complete(node, entry.current!)}><CheckMark /></button>
      <button className="what" onClick={() => ui.set({ sheet: node.id })}><span>{name(node)}</span>{small && <small>{small}</small>}</button>
      <div className="buttons">
        {way('Tomorrow', (el) => later(node, el, now))}
        {way('Another day', () => addDate(rowOf(node.id)!))}
        {drop && way(due?.repeat ? 'Skip it' : 'Let it go', (el) => drop(node, el))}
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
    <Step title="In the inbox" about={shown.length ? 'Only a look. Give something a day, or leave it for another time.' : NOTHING}>
      <Choices nodes={shown} now={now} />
      {more > 0 && <p className="rest">{more} more can wait there.</p>}
    </Step>
  );
}

function Tomorrow({ nodes, count, now }: { nodes: Node[]; count: number; now: Date }) {
  // They stay in their places while one chooses.
  const [ids, setIds] = useState(() => nodes.map((n) => n.id));
  const [typed, setTyped] = useState('');
  const before = useRef(new Map<string, Node>());
  const shown = ids.flatMap((id) => outline.get(id) ?? []).filter((n) => n.done === null && !outline.isDeleted(n.id));
  const isFull = count >= 3;
  const choose = (n: Node) => {
    if (isFirst(n, now)) return void run(takeBack(n, before.current.get(n.id)));
    before.current.set(n.id, n);
    run(putFirst(n, now));
  };
  const add = () => {
    if (!typed.trim() || isFull) return;
    const made = addTo(outline, INBOX, [newFirst(typed, now)]);
    run(made.drafts);
    setIds([...made.ids, ...ids]);
    setTyped('');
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
        <input value={typed} readOnly={isFull} placeholder={isFull ? 'Three are enough' : 'Something new, or choose below'} aria-label="Something new for tomorrow" autoCapitalize="sentences" enterKeyHint="done" onChange={(e) => setTyped(e.target.value)} />
        {typed.trim() && <button>Add</button>}
      </form>
      <p className="unseen" role="status">{isFull && 'Three are enough'}</p>
      {shown.map((n) => {
        const isIt = isFirst(n, now);
        const due = dueIn(n);
        return (
          <button key={n.id} className={`entry${n.priority ? ` p${n.priority}` : ''}`} aria-pressed={isIt} disabled={isFull && !isIt} onClick={() => choose(n)}>
            <Flag size={17} />
            <span className="what"><span>{name(n)}</span>{listOf(n) && <small>{listOf(n)}</small>}</span>
            {due && <span className="when">{describeDate(due.date, now)}</span>}
          </button>
        );
      })}
    </Step>
  );
}
