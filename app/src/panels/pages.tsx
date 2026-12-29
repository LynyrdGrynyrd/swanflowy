import { memo, useEffect, useState } from 'react';
import { CalendarDays, ExternalLink, Lightbulb, Plus, Repeat, StickyNote } from 'lucide-react';
import {
  addressesIn, agenda, agendaOfDates, appointmentsOn, blocksOn, dateInside, DAY, dayOf, deadlineIn, deadlineInWords, describeDate, describeMoment, describeRepeat, describeTime, dueIn, finishedToday, formatDate, IDEAS, ideas, ideaToRevisit, INBOX, moveTo,
  nearDeadlines, openList, plainText, postpone, purge, schedule, setDone, tagsIn, titleOf, withAppointments, withDeadline, workDate, type Node, type Task,
} from '@swanflowy/core';
import { openBullet, openSettings, reveal } from '../address.ts';
import { useAppointments } from '../appointments.ts';
import { outline, useOutlineVersion } from '../data/engine.ts';
import { Empty } from '../Empty.tsx';
import { removeRows, restoreFromTrash, toggleDoneRows, undo } from '../outline/actions.ts';
import { addDate } from '../outline/commands.ts';
import { Fold } from '../outline/Fold.tsx';
import { leave } from '../outline/motion.ts';
import { labelOf, nameOf, pathOf } from '../outline/names.ts';
import { CheckMark } from '../outline/RowView.tsx';
import { AboutToday } from '../journal/CheckLine.tsx';
import { askPermission, declineReminders, permissionState, reminderProblem } from '../reminders.ts';
import { rowOf, run } from '../screen.ts';
import { openCapture, toast, ui } from '../ui.ts';
import { AppointmentList, AppointmentsToday } from './Appointments.tsx';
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
const Entry = memo(function Entry({ node, when, repeat, detail, path, done = false }: { node: Node; when?: string; repeat?: string | null; detail?: string; path: string; done?: boolean }) {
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
const timeOf = (t: Task) => (t.due ? describeTime(t.due.date) : '');
const entries = (tasks: Task[], when: (t: Task) => string = timeOf) =>
  tasks.map((t) => <Entry key={t.node.id + (t.due?.date ?? '')} node={t.node} path={listOf(t.node)} when={when(t)} repeat={t.due?.repeat} />);
/** Something that repeats is done for now. */
const again = (n: Node) => (n.done === null ? `next ${dateInside(dueIn(n)?.date ?? formatDate(new Date()))}` : undefined);
const AddButton = ({ label }: { label: string }) => <button className="start" onClick={() => openCapture()}><Plus size={16} />{label}</button>;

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
  const dated = agendaOfDates(outline);
  const { overdue, today } = dated;
  const deadlines = nearDeadlines(outline, dated);
  const finished = finishedToday(outline);
  const day = formatDate(new Date());
  const appointments = appointmentsOn([...(useAppointments()?.appointments ?? []), ...blocksOn(outline, day)], day);
  const planned = new Set(appointments.flatMap((a) => a.task ?? []));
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
          overdue.length + deadlines.length + appointments.length ? <p>Nothing else for today.</p>
          : finished.length ? <Empty title="All done for today">{finished.length === 1 ? 'One thing finished.' : `${finished.length} things finished.`} The rest of the day is yours.</Empty>
          : <Empty title="Nothing is due today">Write the day into a to-do, like “Call Ana friday 3pm”, and it shows up here when it is time.</Empty>
        )}
      </section>
      <AddButton label="Add to-do" />
      <AboutToday day={formatDate(new Date())} />
      <OneThing />
      {finished.length > 0 && (
        <Fold title={`Done today (${finished.length})`}>{() => finished.map((n) => <Entry key={n.id} node={n} done detail={again(n)} path={listOf(n)} />)}</Fold>
      )}
    </div>
  );
}

export function Upcoming() {
  useOutlineVersion();
  const { overdue, today, later, undated: all } = agenda(outline);
  // The steps of something that is on a list itself are found there.
  const listed = new Set([...overdue, ...today, ...later.flatMap(({ tasks }) => tasks)].map(({ node }) => node.id));
  const undated = all.filter(({ node }) => !outline.ancestors(node.id).some((n) => listed.has(n.id)));
  const days = withAppointments(later, useAppointments()?.appointments ?? []);
  return (
    <div className="page">
      <h1>Upcoming</h1>
      {!days.length && <Empty title="Nothing planned">What has a day shows up here, like “Dentist tomorrow 5pm” or “Water the plants every monday”.</Empty>}
      {days.map(({ day, tasks, shown }) => (
        <section key={day}>
          <h2>{describeDate(day)}</h2>
          <AppointmentList day={day} shown={shown} />
          {entries(tasks)}
        </section>
      ))}
      {undated.length > 0 && (
        <Fold title={`To-dos without a date (${undated.length})`} unfolded={!later.length}>{() => entries(undated)}</Fold>
      )}
      <AddButton label="Add to-do" />
    </div>
  );
}

const age = (ms: number) => {
  const days = Math.round((Date.now() - ms) / DAY);
  const [n, unit] = days < 60 ? [Math.round(days / 7), 'week'] : days < 700 ? [Math.round(days / 30.4), 'month'] : [Math.round(days / 365), 'year'];
  return n === 1 ? `a ${unit}` : `${n} ${unit}s`;
};

/** Next to the tags, which all begin with # or @. */
const LINKS = 'Links';

export function Ideas() {
  useOutlineVersion();
  const [tag, setTag] = useState<string | null>(null);
  const all = ideas(outline);
  const counts = new Map<string, number>();
  for (const n of all) for (const t of new Set(tagsIn(n.text))) counts.set(t, (counts.get(t) ?? 0) + 1);
  const pages = all.filter((n) => addressesIn(n.text).length);
  const shown = tag === LINKS && pages.length ? pages : tag && counts.has(tag) ? all.filter((n) => tagsIn(n.text).includes(tag)) : all;
  const chip = (t: string, n: number) => <button key={t} aria-pressed={tag === t} onClick={() => setTag(tag === t ? null : t)}>{t} <small>{n}</small></button>;
  const again = ideaToRevisit(outline);
  const toTask = (n: Node) => {
    const move = n.parent === IDEAS ? [...openList(outline, INBOX), ...moveTo(outline, [n.id], INBOX, null)] : [];
    run([...move, { t: 'set', id: n.id, f: 'kind', v: 'todo' }]);
    toast('It is a to-do now', { label: 'Show', run: () => reveal(n.id) });
  };
  return (
    <div className="page">
      <h1>Ideas</h1>
      {!all.length && <Empty title="No ideas yet">This is for what you are curious about, not what you have to do: things to read, try, buy, build or look into one day.</Empty>}
      {again && (
        <section className="again">
          <h2>Still interesting?</h2>
          <button className="what" onClick={() => openBullet(again.id)}><span>{titleOf(again.text)}</span></button>
          <p>You left this alone for {age(again.updated)}.</p>
          <div className="buttons">
            <button className="primary" onClick={() => toTask(again)}>Make it a to-do</button>
            <button onClick={() => run([{ t: 'set', id: again.id, f: 'kind', v: 'idea' }])}>Keep it</button>
            <button onClick={() => { removeRows([rowOf(again.id)!]); toast('Let go', { label: 'Undo', run: undo }); }}>Let it go</button>
          </div>
        </section>
      )}
      {counts.size + pages.length > 0 && (
        <div className="chips" role="group" aria-label="Tags">
          {pages.length > 0 && chip(LINKS, pages.length)}
          {[...counts].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([t, n]) => chip(t, n))}
        </div>
      )}
      <section>{shown.map((n) => <Entry key={n.id} node={n} detail={[lineOf(n.note), size(n)].filter(Boolean).join('  ·  ')} path={n.parent === IDEAS ? '' : pathOf(n.id)} />)}</section>
      <AddButton label="Add idea" />
    </div>
  );
}

const lineOf = (note: string) => plainText(note).split('\n', 1)[0]!;

const size = (n: Node) => {
  const kids = outline.children(n.id).length;
  return kids ? `${kids} inside` : undefined;
};

export function Trash() {
  useOutlineVersion();
  const [sure, setSure] = useState<string | null>(null);
  const items = outline.trash();
  const forever = (ids: string[]) => {
    for (const id of ids) if (outline.get(id)) outline.run(purge(outline, id), { undo: false });
    setSure(null);
  };
  const ask = (key: string, label: string, act: () => void, name = '') => sure === key
    ? <button className="danger" aria-label={`Really delete${name}`} onClick={act} onBlur={() => setSure(null)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setSure(null); } }}>Really delete</button>
    : <button aria-label={`${label}${name}`} onClick={() => setSure(key)}>{label}</button>;
  return (
    <div className="page trash">
      <h1>Trash</h1>
      {items.length === 0 ? <Empty title="The trash is empty">Deleted bullets wait here until you restore them or delete them forever.</Empty>
        : <div className="page-actions">{ask('all', 'Empty trash', () => forever(outline.trash(true).map((n) => n.id)))}</div>}
      {items.map((n) => {
        const shown = outline.content(n.id) ?? n;
        const inside = n.mirrorOf ? 0 : [...outline.walk(n.id)].length;
        const name = nameOf(shown.id);
        return (
          <div className="entry" key={n.id}>
            <div className="what">
              <span>{name}{n.mirrorOf && ' (mirror)'}</span>
              <small>{[inside && `${inside} inside`, describeMoment(n.deleted!)].filter(Boolean).join('  ·  ')}</small>
            </div>
            <button aria-label={`Restore: ${name}`} onClick={() => { restoreFromTrash(n.id); toast('Restored', { label: 'Show', run: () => reveal(n.id) }); }}>Restore</button>
            {ask(n.id, 'Delete forever', () => forever([n.id]), `: ${name}`)}
          </div>
        );
      })}
    </div>
  );
}
