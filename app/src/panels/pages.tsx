import { memo, useEffect, useState } from 'react';
import { CalendarDays, ExternalLink, Lightbulb, Plus, Repeat, StickyNote } from 'lucide-react';
import {
  addressesIn, agendaOfDates, appointmentsOn, blocksOn, dateInside, dayOf, deadlineIn, deadlineInWords, describeDate, describeRepeat, describeTime, dueIn, finishedToday, formatDate, INBOX,
  nearDeadlines, nodeLink, NOTES, postpone, schedule, setDone, titleOf, withDeadline, withJournal, workDate, type Node, type Task,
} from '@swanflowy/core';
import { linkProps, openBullet, openSettings } from '../address.ts';
import { useAppointments } from '../appointments.ts';
import { outline, useOutlineVersion } from '../data/engine.ts';
import { Empty } from '../Empty.tsx';
import { toggleDoneRows, undo } from '../outline/actions.ts';
import { addDate } from '../outline/commands.ts';
import { Fold } from '../outline/Fold.tsx';
import { leave } from '../outline/motion.ts';
import { labelOf, pathOf } from '../outline/names.ts';
import { CheckMark } from '../outline/RowView.tsx';
import { AboutToday } from '../journal/CheckLine.tsx';
import { askPermission, declineReminders, permissionState, reminderProblem } from '../reminders.ts';
import { rowOf, run } from '../screen.ts';
import { openCapture, toast, ui, usesTouch } from '../ui.ts';
import { AppointmentsToday } from './Appointments.tsx';
import { OneThing } from './OneThing.tsx';
import { swipe } from './swipe.ts';

/** What can be done with one of them at once. The others close the gap. */
export function complete(node: Node, entry: HTMLElement) {
  leave(entry);
  toggleDoneRows([rowOf(node.id)!]);
}
export function later(node: Node, entry: HTMLElement, now?: Date) {
  leave(entry, false);
  run([postpone(node, now)]);
  toast(`Moved to ${dateInside(dayOf(dueIn(outline.get(node.id)!)!.date), now)}`, { label: 'Undo', run: undo });
}

export function deadlineLabel(node: Node, now?: Date) {
  const due = deadlineIn(node);
  return due && deadlineInWords(due.date, now);
}

/** One bullet outside the outline: check it off, change its date, or go to where it is. */
export const Entry = memo(function Entry({ node, when, repeat, detail, path, done = false }: { node: Node; when?: string; repeat?: string | null; detail?: string; path: string; done?: boolean }) {
  const title = labelOf(node.id);
  const isIdea = node.kind === 'idea';
  const isOpen = !isIdea && !done;
  const work = workDate(node);
  const isLater = dayOf(work?.date ?? '') > formatDate(new Date());
  const deadline = isOpen && deadlineLabel(node);
  if (deadline && !work) when = undefined;
  const menu = (x: number, y: number) => ui.set({ menu: { key: node.id, x, y } });
  const page = isIdea && !done ? addressesIn(node.text)[0] : undefined;
  const small = [page && page !== title && new URL(page).hostname.replace(/^www\./, ''), deadline, detail, path, node.by && `added by ${node.by}`].filter(Boolean).join('  ·  ');
  return (
    <div className={`entry${node.priority ? ` p${node.priority}` : ''}${done ? ' done' : ''}`} data-id={node.id} data-later={isLater ? 'A day later' : 'Tomorrow'} onPointerDown={isOpen ? (e) => { const el = e.currentTarget; swipe(e, () => complete(node, el), () => later(node, el)); } : undefined} onContextMenu={(e) => { e.preventDefault(); menu(e.clientX, e.clientY); }}>
      {isIdea ? <Lightbulb className="idea" size={17} aria-label="Idea" /> : (
        <button className="check" role="checkbox" aria-checked={done} aria-label={`${done ? 'Reopen' : 'Complete'} ${title}`}
          onClick={(e) => {
            if (done) return void run(setDone(outline, [node.id], false));
            complete(node, e.currentTarget.parentElement!);
          }}>
          <CheckMark />
        </button>
      )}
      <button className="what" onClick={() => (isIdea ? openBullet(node.id) : ui.set({ sheet: node.id }))}>
        {/* An idea has the first line of its note below. */}
        <span>{title}{!isIdea && titleOf(withDeadline(node.note, null)) && <i>&nbsp;<StickyNote size={13} aria-label="Has a note" /></i>}</span>
        {small && <small className={deadline ? 'whole' : undefined}>{small}</small>}
      </button>
      {isOpen && (
        <button className="when" title={repeat ? describeRepeat(repeat) : deadline ? 'Schedule work' : 'Change the date'} aria-label={[deadline ? `Work date for ${title}` : `Date of ${title}`, when].filter(Boolean).join(': ')} onClick={() => addDate(rowOf(node.id)!)}>
          {repeat && <Repeat size={13} aria-label={describeRepeat(repeat)} />}{when || (!repeat && <CalendarDays size={16} />)}
        </button>
      )}
      {page && <a className="when" href={page} target="_blank" rel="noreferrer" title="Open the page" aria-label={`Open the page of ${title}`}><ExternalLink size={16} /></a>}
      <button className="more" aria-label={`Actions for ${title}`} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); menu(r.right, r.bottom); }}><i /><i /><i /></button>
    </div>
  );
});

/** Where a to-do is, unless it is still where all of them begin. */
export const listOf = (n: Node) => (n.parent === INBOX ? '' : pathOf(n.id));
export const timeOf = (t: Task) => (t.due ? describeTime(t.due.date) : '');
export const entries = (tasks: Task[], when = timeOf, source = listOf) =>
  tasks.map((t) => <Entry key={t.node.id + (t.due?.date ?? '')} node={t.node} path={source(t.node)} when={when(t)} repeat={t.due?.repeat} />);
/** Something that repeats is done for now. */
const again = (n: Node) => (n.done === null ? `next ${dateInside(dueIn(n)?.date ?? formatDate(new Date()))}` : undefined);
export const AddButton = ({ label }: { label: string }) => <button className="start" onClick={() => openCapture()}><Plus size={16} />{label}</button>;

function RemindersOff() {
  const version = useOutlineVersion();
  const [problem, setProblem] = useState(reminderProblem);
  const look = () => void permissionState().then(() => setProblem(reminderProblem()));
  useEffect(look, [version]);
  if (!problem) return null;
  return (
    <p className="hint">Reminders are off on this device.{' '}
      <span className="reminder-choices">
        <button onClick={() => (problem === 'ask' ? void askPermission().then(look) : openSettings('Reminders'))}>Turn on</button>
        <button onClick={() => { declineReminders(); look(); }}>Leave them off</button>
      </span>
    </p>
  );
}

export function Today() {
  useOutlineVersion();
  const now = new Date();
  const dated = withJournal(outline, agendaOfDates(outline, now), now);
  const { overdue, today } = dated;
  const deadlines = nearDeadlines(outline, dated);
  const finished = finishedToday(outline);
  const day = formatDate(new Date());
  const appointments = appointmentsOn([...(useAppointments()?.appointments ?? []), ...blocksOn(outline, day)], day);
  const planned = new Set(appointments.flatMap((a) => a.task ?? []));
  const other = overdue.length + deadlines.length + appointments.length;
  const inPlan = (id: string) => {
    const node = outline.get(id)!;
    const due = dueIn(node);
    return <Entry node={node} path={listOf(node)} when={due ? describeTime(due.date) : ''} repeat={due?.repeat} />;
  };
  const catchUp = () => {
    const day = formatDate(new Date());
    run(overdue.map(({ node }) => schedule(node, day)));
    toast(`Moved ${overdue.length} to today`, { label: 'Undo', run: undo });
  };
  return (
    <div className="page">
      <h1>Today</h1>
      <RemindersOff />
      {overdue.length > 0 && (
        <section className="overdue">
          <header><h2>Overdue</h2><button onClick={catchUp}>Move all to today</button></header>
          {entries(overdue, (t) => describeDate(t.due!.date))}
        </section>
      )}
      {deadlines.length > 0 && <section><h2>Deadlines</h2>{entries(deadlines, (t) => (t.due ? describeDate(t.due.date) : ''))}</section>}
      <section>
        <h2>{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</h2>
        <AppointmentsToday day={day} shown={appointments} task={inPlan} />
        {entries(today.filter(({ node, due }) => !planned.has(node.id) || due?.date !== dueIn(node)?.date))}
        {!today.length && (
          other ? <p>Nothing else for today.</p>
          : finished.length ? <Empty title="All done for today">{finished.length === 1 ? 'One thing finished.' : `${finished.length} things finished.`} The rest of the day is yours.</Empty>
          : <Empty title="Nothing is due today">Write the day into a to-do, like “Call Ana friday 3pm”, and it shows up here when it is time.</Empty>
        )}
      </section>
      <AddButton label="Add to-do" />
      {usesTouch() && !today.length && !other && !finished.length &&
        <a className="open-notes" {...linkProps(nodeLink(NOTES))}>Open Notes</a>}
      <AboutToday day={formatDate(new Date())} />
      <OneThing />
      {finished.length > 0 && (
        <Fold title={`Done today (${finished.length})`}>{() => finished.map((n) => <Entry key={n.id} node={n} done detail={again(n)} path={listOf(n)} />)}</Fold>
      )}
    </div>
  );
}
