import { useRef, useState } from 'react';
import {
  addDays, addTo, agendaOfDates, appointmentsOn, blockLink, blocksOn, blockText, blockTime, checkIns, describeDate, describeTime, dueIn, formatDate, GOALS, INBOX,
  isWithin, NEVER, nextWeek, nodeLink, openIn, planOf, planOfWeek, remove, ROOT, sameContent, timeRange, VALUES, type Node, type Task,
} from '@swanflowy/core';
import { linkProps } from '../address.ts';
import { useAppointments } from '../appointments.ts';
import { outline, useOutlineVersion } from '../data/engine.ts';
import { undo } from '../outline/actions.ts';
import { labelOf, nameOf } from '../outline/names.ts';
import { PLACES } from '../places.ts';
import { run } from '../screen.ts';
import { toast } from '../ui.ts';
import { clock, few, inShort } from './Appointments.tsx';

const AHEAD = 8;

/** What is on the days to come, in words: first the appointments, then the to-dos. */
function useDays() {
  useOutlineVersion();
  const appointments = useAppointments()?.appointments ?? [];
  const now = new Date();
  const { overdue, today, later } = agendaOfDates(outline, now);
  const tasks = new Map<string, Task[]>([[formatDate(now), today], ...later.map((d) => [d.day, d.tasks] as const)]);
  const line = (day: string, most?: number, planned?: string) => {
    const all = [
      inShort(day, appointmentsOn(appointments, day), most),
      planned,
      few((tasks.get(day) ?? []).map(({ node, due }) => `${labelOf(node.id)} ${describeTime(due!.date)}`.trim()), most),
    ].filter(Boolean);
    return <li key={day}><b>{describeDate(day, now)}</b> <span>{all.join(' · ') || '–'}</span></li>;
  };
  return { now, overdue, line, tasks };
}

/** What a week is planned around: the days that come, and what else there is to look at. It stands above *This week*. */
export function Planning({ page }: { page: string }) {
  const { now, overdue, line } = useDays();
  const waiting = openIn(outline, INBOX);
  const link = (to: string, text: string) => <a key={to} {...linkProps(to)}>{text}</a>;
  const begin = () => {
    if (run(nextWeek(outline, page))) toast('The week is under Earlier now', { label: 'Undo', run: undo });
    else toast('There is nothing to put away. Open to-dos stay.');
  };
  return (
    <div className="planning">
      <ul aria-label="The next days">{Array.from({ length: AHEAD }, (_, i) => line(formatDate(addDays(now, i))))}</ul>
      <p>
        {waiting > 0 && link(nodeLink(INBOX), `${nameOf(INBOX)} ${waiting}`)}
        {overdue.length > 0 && link(PLACES.today.to, `Overdue ${overdue.length}`)}
        {[VALUES, GOALS].filter((id) => outline.children(ROOT).includes(id)).map((id) => link(nodeLink(id), nameOf(id)))}
        {checkIns(outline).length > 0 && link(PLACES.trends.to, PLACES.trends.name)}
      </p>
      <div className="buttons"><button onClick={begin}>Begin a new week</button></div>
    </div>
  );
}

/** What a day is planned around: all that is there already, and what the week is for. When the day is over, only the plan is left. */
export function AroundPlan({ day }: { day: string }) {
  const { now, line, tasks } = useDays();
  if (day < formatDate(now)) return null;
  const week = planOfWeek(outline).map((n) => labelOf(n.id)).join(', ');
  const blocks = appointmentsOn(blocksOn(outline, day), day);
  const ranges = blocks.map(({ begins, ends }) => `${clock(begins)} to ${clock(ends)}${formatDate(ends) === day ? '' : ' the next day'}`).join(', ');
  return (
    <div className="planning">
      <ul aria-label="What is there already">
        {line(day, Infinity, ranges)}
        {week && <li><b>This week</b> <span>{week}</span></li>}
      </ul>
      <Priorities key={day} day={day} tasks={tasks.get(day) ?? []} />
      {!blocks.length && <p className="hint">Write a line such as “9-10:30 Report”, and it stands on Today, between the appointments.</p>}
      {!!blocks.length && day === formatDate(now) && <p><a {...linkProps(PLACES.today.to)}>View on Today</a></p>}
    </div>
  );
}

/** The three for tomorrow can go straight into the plan. Both clients and text exports understand a normal link. */
function Priorities({ day, tasks }: { day: string; tasks: Task[] }) {
  const plan = planOf(day);
  const [editing, edit] = useState<{ id: string; before?: Node }>();
  const [range, setRange] = useState('');
  // The form replaces all the choices. Go back to the one that opened it.
  const backTo = useRef('');
  const choices = new Map<string, Node>();
  for (const { node } of tasks) {
    if (node.kind === 'todo' && node.priority === 1 && dueIn(node)?.date.startsWith(day) && !isWithin(outline, node.id, NEVER)) choices.set(node.id, node);
  }
  if (!choices.size) return null;
  const placed = new Map<string, Node>();
  for (const id of outline.children(plan)) {
    const n = outline.get(id)!;
    const task = blockLink(n.text);
    if (task && n.done === null && n.kind === 'bullet' && !n.mirrorOf) placed.set(task.id, n);
  }
  const current = editing && choices.get(editing.id);
  const before = editing?.before;
  const save = (node: Node, clear = false) => {
    const last = placed.get(node.id);
    edit(undefined);
    // A sync confirmation replaces the object even when the block is unchanged.
    if (before?.id !== last?.id || (before && last && (
      !sameContent(before, last) || before.order !== last.order || before.starred !== last.starred || before.priority !== last.priority
    ))) return toast('The plan changed. Choose the time again.');
    // The title is a snapshot for readers of the raw text. The task and its reminders stay where they were.
    const text = blockText(range, node);
    if (before && !clear && before.text === text) return;
    const drafts = before
      ? clear ? remove(outline, [before.id]) : [{ t: 'text' as const, id: before.id, f: 'text' as const, base: before.text, v: text }]
      : addTo(outline, plan, [{ text, children: [] }], 'first').drafts;
    if (run(drafts)) toast(clear ? 'Removed the time block' : 'Time set aside', { label: 'Undo', run: undo });
  };
  if (!current) return (
    <div className="buttons blocks" onFocus={() => { backTo.current = ''; }}>
      {[...choices.values()].map((n) => {
        const line = placed.get(n.id);
        const when = line && blockLink(line.text)?.range;
        return <button key={n.id} autoFocus={backTo.current === n.id} onClick={() => {
          backTo.current = n.id;
          edit({ id: n.id, before: line });
          setRange(when ?? '');
        }}>
          {when ? 'Change ' + when + ' for ' : 'Set aside time for '}{labelOf(n.id)}
        </button>;
      })}
    </div>
  );
  const times = timeRange(range);
  const clock = (at: number) => describeTime(blockTime(day, at));
  return (
    <form className="blocks" onSubmit={(e) => { e.preventDefault(); if (times) save(current); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); edit(undefined); } }}>
      <label>Time for {labelOf(current.id)}
        <input autoFocus required value={range} placeholder="9-10:30" onChange={(e) => setRange(e.target.value)} />
      </label>
      <p className="hint" role="status">{times ? `${clock(times.from)} to ${clock(times.to)}${times.to > 1440 ? ' the next day' : ''}` : 'Enter a start and end time, like 9-10:30.'}</p>
      <p className="hint">Adds a link in the journal. The due date and reminder stay the same.</p>
      <div className="buttons">
        <button disabled={!times} className="primary">Save block</button>
        <button type="button" onClick={() => edit(undefined)}>Cancel</button>
        {before && !before.note && !before.files.length && !outline.children(before.id).length &&
          <button type="button" onClick={() => save(current, true)}>Remove block</button>}
      </div>
    </form>
  );
}
