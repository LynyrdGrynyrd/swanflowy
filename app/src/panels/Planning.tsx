import {
  addDays, agenda, appointmentsOn, blocksOn, checkIns, describeDate, describeTime, formatDate, GOALS, INBOX, nextWeek, nodeLink, openIn, planOfWeek, ROOT, VALUES, type Task,
} from '@swanflowy/core';
import { linkProps } from '../address.ts';
import { useAppointments } from '../appointments.ts';
import { outline, useOutlineVersion } from '../data/engine.ts';
import { undo } from '../outline/actions.ts';
import { labelOf, nameOf } from '../outline/names.ts';
import { PLACES } from '../places.ts';
import { run } from '../screen.ts';
import { toast } from '../ui.ts';
import { few, inShort } from './Appointments.tsx';

const AHEAD = 8;

/** What is on the days to come, in words: first the appointments, then the to-dos. */
function useDays() {
  useOutlineVersion();
  const appointments = useAppointments()?.appointments ?? [];
  const now = new Date();
  const { overdue, today, later } = agenda(outline, now, [...outline.walkMarked()].filter((n) => n.done === null).sort((a, b) => outline.compare(a.id, b.id)));
  const tasks = new Map<string, Task[]>([[formatDate(now), today], ...later.map((d) => [d.day, d.tasks] as const)]);
  const line = (day: string, most?: number) => {
    const all = [
      inShort(day, appointmentsOn(appointments, day), most),
      few((tasks.get(day) ?? []).map(({ node, due }) => `${labelOf(node.id)} ${describeTime(due!.date)}`.trim()), most),
    ].filter(Boolean);
    return <li key={day}><b>{describeDate(day, now)}</b> <span>{all.join(' · ') || '–'}</span></li>;
  };
  return { now, overdue, line };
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
  const { now, line } = useDays();
  if (day < formatDate(now)) return null;
  const week = planOfWeek(outline).map((n) => labelOf(n.id)).join(', ');
  return (
    <div className="planning">
      <ul aria-label="What is there already">
        {line(day, Infinity)}
        {week && <li><b>This week</b> <span>{week}</span></li>}
      </ul>
      {!blocksOn(outline, day).length && <p className="hint">Write a line such as “9-10:30 Report”, and it stands on Today, between the appointments.</p>}
    </div>
  );
}
