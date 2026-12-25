import { useMemo, useState } from 'react';
import { ChartColumn, Pencil, Plus } from 'lucide-react';
import {
  checkIns, clearest, describeDate, describeGoal, formatDate, historyOf, isAnswer, isWeather, journal, keptIn, nodeLink, soFar, type CheckIn, type Day,
} from '@swanflowy/core';
import { go } from '../address.ts';
import { outline, useOutlineVersion } from '../data/engine.ts';
import { Empty } from '../Empty.tsx';
import { firstDayOfWeek } from '../locale.ts';
import { PLACES } from '../places.ts';
import { run } from '../screen.ts';
import { ui } from '../ui.ts';
import { Calendar, number, startOf, type Period } from './Calendar.tsx';
import { saveCheckIn } from './CheckInDialog.tsx';
import { CheckLine, Face, inside, inWords, Jot, Written } from './CheckLine.tsx';
import { STARTERS } from './starters.ts';
import { WeatherSource } from './WeatherSource.tsx';

export function JournalPage() {
  const version = useOutlineVersion();
  const [chosen, choose] = useState<string | null>(null);
  const [most, setMost] = useState(30);
  const today = formatDate(new Date());
  const [period, show] = useState<Period>({ at: today, year: false });
  const days = useMemo(() => journal(outline), [version]);
  const all = checkIns(outline);
  const mine = all.filter((c) => !isWeather(c));
  const shown = mine.find((c) => c.id === chosen) ?? mine.find((c) => c.kind !== 'words') ?? mine[0];
  const face = all.find((c) => c.kind === 'faces');
  // Below an earlier month are the days up to its end.
  const start = startOf(period);
  const isNow = today.startsWith(start);
  const before = isNow ? days : days.filter((d) => d.day.slice(0, start.length) <= start);
  // A question that was chosen leaves only its answers, to read one after the other.
  const entries = shown?.kind !== 'words' || !chosen ? before
    : before.map((d) => ({ ...d, written: d.written.filter((n) => isAnswer(n, shown)) })).filter((d) => d.written.length > 0);
  const edit = (id?: string) => ui.set({ checkIn: { id } });
  return (
    <div className="page journal">
      <header>
        <h1>Journal</h1>
        {all.length > 0 && days.length > 0 && <button onClick={() => go(PLACES.trends.to)}><ChartColumn size={16} />Trends</button>}
      </header>
      <div className="about">
        <CheckLine day={today} />
        <Jot day={today} more={days.some((d) => d.day === today && d.written.length > 0)} />
        {!all.length && days.length > 0 && <button className="jot" onClick={() => edit()}>Choose what to check in…</button>}
      </div>
      {!days.length && (
        <>
          <Empty title="Nothing here yet">
            {all.length ? 'Check in above, one tap each. It is on the Today page too, and all your days come together here.'
              : 'Write a line about your day, or check in with one tap: how you feel, how you slept, whether you went out. Choose what to begin with:'}
          </Empty>
          <div className="buttons">
            {STARTERS.slice(0, 4).filter((s) => !all.some((c) => c.name === s.name)).map((s) => <button key={s.name} onClick={() => run(saveCheckIn(s))}><Plus size={15} />{s.name}</button>)}
            {!all.length && <button onClick={() => edit()}>Something else…</button>}
          </div>
        </>
      )}
      {all.length > 0 && (
        <div className="chips" role="group" aria-label="Check-ins">
          {mine.map((c) => (
            <button key={c.id} aria-pressed={c === shown} aria-label={c === shown ? `${c.name}, change it` : c.name} onClick={() => (c === shown ? edit(c.id) : choose(c.id))}>
              {c.name}{c === shown && <Pencil size={13} />}
            </button>
          ))}
          <button aria-label="New check-in" title="New check-in" onClick={() => edit()}><Plus size={16} /></button>
        </div>
      )}
      {(all.length > 0 || days.length > 0) && <Calendar c={shown} days={days} period={period} show={show} />}
      {shown && isNow && <Findings c={shown} days={days} all={all} />}
      <section>
        {entries.slice(0, most).map((d) => <DayEntry key={d.day} {...d} all={all} face={face} />)}
        {entries.length > most && <div className="buttons"><button onClick={() => setMost(most + 100)}>Show more</button></div>}
      </section>
      {all.some(isWeather) && <WeatherSource />}
    </div>
  );
}

function DayEntry({ day, values, written, all, face }: Day & { all: CheckIn[]; face?: CheckIn }) {
  const link = nodeLink(day);
  const feeling = face && values.get(face.key);
  const words = all.filter((c) => c !== face && c.kind !== 'words' && values.has(c.key)).map((c) => (c.kind === 'faces' ? `${inside(c.name)} ${inWords(c, values.get(c.key)!)}` : inWords(c, values.get(c.key)!)));
  return (
    <a className="day" href={link} onClick={(e) => { e.preventDefault(); go(link); }}>
      {face && <span className="feeling">{feeling !== undefined && <Face value={feeling} size={24} filled />}</span>}
      <div>
        <h2>{describeDate(day)}{words.length > 0 && <span className="unseen">, </span>}<small>{words.join(' · ')}</small></h2>
        <Written nodes={written} most={4} />
      </div>
    </a>
  );
}

/** How the goal is going, and what makes a difference. */
function Findings({ c, days, all }: { c: CheckIn; days: Day[]; all: CheckIn[] }) {
  const today = formatDate(new Date());
  const history = historyOf(days, c, today);
  const lines: string[] = [];
  if (c.goal) {
    const { kept, of } = keptIn(history, c.goal, today, firstDayOfWeek());
    lines.push(`${number(soFar(history, c.goal, today, firstDayOfWeek()))} ${c.goal.per === 'day' ? 'today' : 'this week'}. The goal is ${describeGoal(c.goal)}${of > 1 ? `, kept ${c.goal.per === 'day' ? 'on' : 'in'} ${kept} of the last ${of} ${c.goal.per}s` : ''}.`);
  }
  const difference = inContrast(days, c, all);
  if (difference) lines.push(difference);
  return lines.length > 0 && <div className="findings">{lines.map((line) => <p key={line}>{line}</p>)}</div>;
}

/** What makes the clearest difference to a check-in, when anything does. */
export function inContrast(days: Day[], c: CheckIn, all: CheckIn[]): string | null {
  const found = clearest(days, c, all, formatDate(new Date()));
  return found && `Days with ${inside(found.by.name)}: ${number(found.with)} on average. Days without: ${number(found.without)}.`;
}
