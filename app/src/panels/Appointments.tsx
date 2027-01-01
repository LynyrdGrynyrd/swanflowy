import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { addressesIn, appointmentsOn, BIRTHDAYS, dateInside, DAY, describeTime, formatDate, isPlan, nodeLink, oneLine, type Shown } from '@swanflowy/core';
import { linkProps, openSettings } from '../address.ts';
import { useAppointments } from '../appointments.ts';
import { openCapture } from '../ui.ts';

export const clock = (d: Date) => describeTime(formatDate(d, true));

/** When it begins on this day, or ends when it began before. */
const timeOn = (day: string, { isAllDay, begins, ends }: Shown) => (isAllDay ? '' : formatDate(begins) === day ? clock(begins) : `until ${clock(ends)}`);

/** Of something that goes on for days, the last one. */
function lastDay(day: string, { begins, ends }: Shown): string {
  const last = formatDate(new Date(ends.getTime() - 1));
  return last > day && ends.getTime() - begins.getTime() > DAY ? `until ${dateInside(last)}` : '';
}

/** What is in the calendars on a day. With `now`, what is over steps back. */
type TaskRow = (id: string) => React.ReactNode;
export function AppointmentList({ day, shown, now, task }: { day: string; shown: Shown[]; now?: number; task?: TaskRow }) {
  if (!shown.length) return null;
  return (
    <ul className="appointments" aria-label="Appointments">
      {shown.map((a, i) => {
        const page = addressesIn(a.place ?? '')[0];
        const small = [lastDay(day, a), a.place?.replace(page ?? '', '').trim()].filter(Boolean).join('  ·  ');
        const time = timeOn(day, a);
        const words = [time, a.title || 'Busy'].filter(Boolean).join(' ');
        if (a.task && isPlan(a.calendar) && task) return (
          <li key={i} className="planned">
            <a className="block" title="Open the plan" {...linkProps(nodeLink(a.calendar))}>
              <time>{time}</time> <small>until {clock(a.ends)}</small>
            </a>
            {task(a.task)}
          </li>
        );
        return (
          <li key={i} className={now && a.ends.getTime() <= now ? 'over' : undefined}>
            {isPlan(a.calendar) ? (
              <>
                {time && <time>{time}</time>}
                <span><a className="block" title="Open the plan" {...linkProps(nodeLink(a.calendar))}>{a.title} <small>until {clock(a.ends)}</small></a></span>
              </>
            ) : (
              <button aria-label={`Write about ${words}`} onClick={() => openCapture({ as: 'note', to: day, appointment: oneLine(words) })}>
                {time && <time>{time}</time>}
                <span>{a.title || 'Busy'}{small && <small>{small}</small>}</span>
              </button>
            )}
            {page && <a href={page} target="_blank" rel="noreferrer" title={new URL(page).host} aria-label={`Open the page of ${a.title}`}><ExternalLink size={16} /></a>}
          </li>
        );
      })}
    </ul>
  );
}

/** "Dentist 9:00 AM, Standup, Call Ana and 2 more" */
export const few = (names: string[], most = 3) => names.slice(0, most).join(', ') + (names.length > most ? ` and ${names.length - most} more` : '');
/** The appointments of a day in a few words. */
export const inShort = (day: string, shown: Shown[], most?: number) => few(shown.map((a) => `${a.title || 'Busy'} ${timeOn(day, a)}`.trim()), most);

/** A day in one line, to plan around. */
export function AppointmentLine({ day }: { day: string }) {
  const shown = appointmentsOn(useAppointments()?.appointments ?? [], day);
  return shown.length > 0 && <p>In your calendar: {inShort(day, shown)}.</p>;
}

export function AppointmentsToday({ day, shown, task }: { day: string; shown: Shown[]; task: TaskRow }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  // By the evening of a day full of meetings, the to-dos would be far down.
  const [all, showAll] = useState(false);
  const over = shown.filter((a) => !a.task && a.ends.getTime() <= now);
  const isFolded = over.length > 1 && !all;
  // Something may be missing here, and that nobody would notice.
  const lost = useAppointments()?.calendars.filter((c) => c.problem && (c.read ?? 0) < now - DAY) ?? [];
  return (
    <>
      {isFolded && <button className="earlier" onClick={() => showAll(true)}>{over.length} earlier</button>}
      <AppointmentList day={day} task={task} shown={isFolded ? shown.filter((a) => !over.includes(a)) : shown} now={now} />
      {lost.length > 0 && <p className="hint">{lost.map((c) => c.name).join(' and ')} can’t be read, so there may be more. <button onClick={() => openSettings(lost.every((c) => c.id === BIRTHDAYS) ? 'Google' : 'Calendars')}>See why</button></p>}
    </>
  );
}
