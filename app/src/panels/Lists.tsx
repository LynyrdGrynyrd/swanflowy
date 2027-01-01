import { memo, useEffect, useState } from 'react';
import {
  addressesIn, agenda, agendaOfDates, appointmentsOn, DAY, describeDate, finishedToday, formatDate, IDEAS, ideas, ideaToRevisit, INBOX, moveTo, openList,
  parseDate, plainText, tagsIn, titleOf, withAppointments, withJournal, type Node, type Task,
} from '@swanflowy/core';
import { openBullet, reveal } from '../address.ts';
import { useAppointments } from '../appointments.ts';
import { outline, useOutlineVersion } from '../data/engine.ts';
import { Empty } from '../Empty.tsx';
import { removeRows, toggleDoneRows, undo } from '../outline/actions.ts';
import { Fold } from '../outline/Fold.tsx';
import { labelOf, nameOf, pathOf } from '../outline/names.ts';
import { CheckMark } from '../outline/RowView.tsx';
import { rowOf, run, titleRow } from '../screen.ts';
import { toast } from '../ui.ts';
import { AppointmentList } from './Appointments.tsx';
import { AddButton, entries, Entry, timeOf } from './pages.tsx';

/** A day needs no journal entry before it can show its dates. Repeating
 * to-dos remember only their latest completion and cannot be reopened here. */
export const OnThisDay = memo(function OnThisDay({ day }: { day: string }) {
  const [{ dated, finished }, show] = useState<{ dated: Task[]; finished: Node[] }>({ dated: [], finished: [] });
  useEffect(() => {
    // Completions can be anywhere. Never scan the whole outline on each keystroke.
    const date = parseDate(day);
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => show({ dated: agendaOfDates(outline, date).today, finished: finishedToday(outline, date) }), 250);
    };
    const stop = outline.subscribe(refresh);
    refresh();
    return () => { stop(); clearTimeout(timer); };
  }, [day]);
  if (!dated.length && !finished.length) return null;
  const item = (node: Node, time?: string) => {
    const title = labelOf(node.id);
    const done = time === undefined;
    // Another tab may have completed or deleted it while the list waits to refresh.
    const current = () => outline.get(node.id) === node && !outline.isDeleted(node.id);
    return (
      <div key={node.id} className={done ? 'entry done' : 'entry'}>
        {!done && node.kind === 'todo' && (
          <button className="check" role="checkbox" aria-checked={false} aria-label={`Complete ${title}`} onClick={() => current() && toggleDoneRows([titleRow(node.id)])}><CheckMark /></button>
        )}
        <button className="what" onClick={() => current() && reveal(node.id)}>
          <span>{title}</span><small>{pathOf(node.id) || nameOf(node.parent)}</small>
        </button>
        {time && <time>{time}</time>}
      </div>
    );
  };
  return (
    <section className="day-tasks" aria-label="On this day">
      {!!dated.length && <h2>On this day</h2>}
      {dated.map((t) => item(t.node, timeOf(t)))}
      {!!finished.length && <Fold title={`Done (${finished.length})`}>{() => finished.map((n) => item(n))}</Fold>}
    </section>
  );
});

// Keep the old address. Unlike Today, this page names every source, including Inbox.
export function Upcoming() {
  useOutlineVersion();
  const now = new Date();
  const day = formatDate(now);
  const { overdue, today, later, undated } = withJournal(outline, agenda(outline, now), now);
  const appointments = useAppointments()?.appointments ?? [];
  const shown = appointmentsOn(appointments, day);
  const days = withAppointments(later, appointments, now);
  const source = (n: Node) => pathOf(n.id) || nameOf(n.parent);
  return (
    <div className="page">
      <h1>To-dos</h1>
      {!overdue.length && !today.length && !shown.length && !days.length && !undated.length && (
        <Empty title="No open to-dos">Add a to-do here or turn a bullet into one in any list.</Empty>
      )}
      {overdue.length > 0 && (
        <section className="overdue">
          <h2>Overdue</h2>
          {entries(overdue, (t) => describeDate(t.due!.date, now), source)}
        </section>
      )}
      {(today.length > 0 || shown.length > 0) && (
        <section>
          <h2>Today</h2>
          <AppointmentList day={day} shown={shown} />
          {entries(today, timeOf, source)}
        </section>
      )}
      {days.length > 0 && <h2>Later</h2>}
      {days.map(({ day, tasks, shown }) => (
        <section key={day}>
          <h3>{describeDate(day, now)}</h3>
          <AppointmentList day={day} shown={shown} />
          {entries(tasks, timeOf, source)}
        </section>
      ))}
      {undated.length > 0 && (
        <Fold title={<h2>Without a date ({undated.length})</h2>} unfolded>{() => entries(undated, timeOf, source)}</Fold>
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
