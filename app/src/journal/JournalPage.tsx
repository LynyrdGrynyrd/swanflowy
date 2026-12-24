import { useMemo, useState, type ReactNode } from 'react';
import { Book, ChevronLeft, ChevronRight, Pencil, Plus } from 'lucide-react';
import {
  addDays, checkIns, clearest, describeDate, describeGoal, formatDate, historyOf, journal, keptIn, levels, nodeLink, parseDate, soFar, weekOf, type CheckIn, type Day,
} from '@swanflowy/core';
import { go, openDay } from '../address.ts';
import { outline } from '../data/engine.ts';
import { firstDayOfWeek } from '../locale.ts';
import { useOutlineVersion } from '../panels/chrome.tsx';
import { Empty } from '../panels/Empty.tsx';
import { run } from '../screen.ts';
import { ui } from '../ui.ts';
import { saveCheckIn } from './CheckInDialog.tsx';
import { CheckLine, Face, inside, inWords, Jot, Written } from './CheckLine.tsx';

/** To begin with. Anything else can be made, and these can be changed. */
const STARTERS: Pick<CheckIn, 'name' | 'kind' | 'unit' | 'goal'>[] = [
  { name: 'Mood', kind: 'faces', unit: '', goal: null }, { name: 'Sleep', kind: 'number', unit: 'h', goal: null },
  { name: 'Walk', kind: 'yes', unit: '', goal: null }, { name: 'Water', kind: 'count', unit: '', goal: null },
];

export function JournalPage() {
  const version = useOutlineVersion();
  const [chosen, choose] = useState<string | null>(null);
  const [most, setMost] = useState(30);
  const [back, setBack] = useState(0);
  const days = useMemo(() => journal(outline), [version]);
  const all = checkIns(outline);
  const shown = all.find((c) => c.id === chosen) ?? all[0];
  const face = all.find((c) => c.kind === 'faces');
  const from = addDays(parseDate(weekOf(formatDate(new Date()), firstDayOfWeek())), -7 * (WEEKS - 1 + back * STEP));
  const until = formatDate(addDays(from, 7 * WEEKS - 1));
  const entries = back ? days.filter((d) => d.day <= until) : days;
  const today = formatDate(new Date());
  const edit = (id?: string) => ui.set({ checkIn: { id } });
  return (
    <div className="page journal">
      <h1>Journal</h1>
      <div className="about">
        <CheckLine day={today} />
        <Jot day={today} more={days.some((d) => d.day === today && d.written.length > 0)} />
      </div>
      {days.length > 0 && all.length > 0 && (
        <div className="chips" role="group" aria-label="Check-ins">
          {all.map((c) => (
            <button key={c.id} aria-pressed={c === shown} aria-label={c === shown ? `${c.name}, change it` : c.name} onClick={() => (c === shown ? edit(c.id) : choose(c.id))}>
              {c.name}{c === shown && <Pencil size={13} />}
            </button>
          ))}
          <button aria-label="New check-in" title="New check-in" onClick={() => edit()}><Plus size={16} /></button>
        </div>
      )}
      {shown && days.length > 0 && (
        <LookingBack key={shown.id} c={shown} days={days} all={all} from={from} isNow={!back}>
          {days.at(-1)!.day < formatDate(addDays(from, 7 * (WEEKS - ON_PHONE))) && <button onClick={() => setBack(back + 1)}><ChevronLeft size={15} />Earlier</button>}
          {back > 0 && <button onClick={() => setBack(back - 1)}>Later<ChevronRight size={15} /></button>}
        </LookingBack>
      )}
      {!days.length && (
        <Empty icon={Book} title="Nothing here yet">
          {all.length ? 'Check in above, one tap each. It is on the Today page too, and all your days come together here.'
            : 'Write a line about your day, or check in with one tap: how you feel, how you slept, whether you went out. Choose what to begin with:'}
        </Empty>
      )}
      {!days.length && (
        <div className="buttons">
          {STARTERS.filter((s) => !all.some((c) => c.name === s.name)).map((s) => <button key={s.name} onClick={() => run(saveCheckIn(s))}><Plus size={15} />{s.name}</button>)}
          <button onClick={() => edit()}>Something else…</button>
        </div>
      )}
      <section>
        {entries.slice(0, most).map((d) => <DayEntry key={d.day} {...d} all={all} face={face} />)}
        {entries.length > most && <div className="buttons"><button onClick={() => setMost(most + 100)}>Show more</button></div>}
      </section>
    </div>
  );
}

function DayEntry({ day, values, written, all, face }: Day & { all: CheckIn[]; face?: CheckIn }) {
  const link = nodeLink(day);
  const feeling = face && values.get(face.key);
  const words = all.filter((c) => c !== face && values.has(c.key)).map((c) => (c.kind === 'faces' ? `${inside(c.name)} ${inWords(c, values.get(c.key)!)}` : inWords(c, values.get(c.key)!)));
  return (
    <a className="day" href={link} onClick={(e) => { e.preventDefault(); go(link); }}>
      {face && <span className="feeling">{feeling !== undefined && <Face value={feeling} size={24} />}</span>}
      <div>
        <h2>{describeDate(day)}<small>{words.join(' · ')}</small></h2>
        <Written nodes={written} most={4} />
      </div>
    </a>
  );
}

/** How many are shown, how many of them on a phone, and how far it goes back at once. */
const WEEKS = 26;
const ON_PHONE = 16;
const STEP = 13;
const number = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 1 });

/** Half a year of one check-in, a column for each week, with what stands out in words. */
function LookingBack({ c, days, all, from, isNow, children }: { c: CheckIn; days: Day[]; all: CheckIn[]; from: Date; isNow: boolean; children: ReactNode }) {
  const today = formatDate(new Date());
  const firstDay = firstDayOfWeek();
  const history = historyOf(days, c, today);
  const level = levels(history, c.kind);
  const weeks = Array.from({ length: WEEKS }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(from, w * 7 + d)));
  const stop = isNow ? today : formatDate(weeks.at(-1)!.at(-1)!);
  const move = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const at = (e.target as HTMLElement).dataset.day;
    const step = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!at || !step) return;
    e.preventDefault();
    e.currentTarget.querySelector<HTMLElement>(`[data-day="${formatDate(addDays(parseDate(at), step))}"]`)?.focus();
  };
  return (
    <section className="looking-back">
      <div className="heat" role="group" aria-label={`${c.name} by day`} onKeyDown={move}>
        {weeks.map((week, w) => {
          const first = w > 0 && week.find((d) => d.getDate() === 1);
          return [
            <span key={w}>{first && first.toLocaleDateString(undefined, { month: 'short', year: first.getMonth() ? undefined : 'numeric' })}</span>,
            ...week.map((d) => {
              const day = formatDate(d);
              if (day > today) return <i key={day} />;
              const v = history.get(day);
              return (
                <button
                  key={day} data-day={day} data-level={v === undefined ? undefined : level(v)} className={w < WEEKS / 2 ? undefined : 'right'} tabIndex={day === stop ? 0 : -1}
                  aria-label={`${describeDate(day)}: ${v === undefined ? '–' : inWords(c, v)}`} onClick={() => openDay(day)}
                />
              );
            }),
          ];
        })}
      </div>
      <div className="below-heat">
        {children}
        <div className="scale" aria-hidden>
          {c.kind === 'yes' ? <>No <i data-level={1} /><i data-level={5} /> Yes</> : <>Low {[1, 2, 3, 4, 5].map((n) => <i key={n} data-level={n} />)} High</>}
        </div>
      </div>
      {isNow && <Findings c={c} days={days} all={all} history={history} today={today} firstDay={firstDay} />}
    </section>
  );
}

function Findings({ c, days, all, history, today, firstDay }: { c: CheckIn; days: Day[]; all: CheckIn[]; history: Map<string, number>; today: string; firstDay: number }) {
  const lines: string[] = [];
  if (c.goal) {
    const { kept, of } = keptIn(history, c.goal, today, firstDay);
    lines.push(`${number(soFar(history, c.goal, today, firstDay))} ${c.goal.per === 'day' ? 'today' : 'this week'}. The goal is ${describeGoal(c.goal)}${of > 1 ? `, kept ${c.goal.per === 'day' ? 'on' : 'in'} ${kept} of the last ${of} ${c.goal.per}s` : ''}.`);
  } else {
    const since = formatDate(addDays(parseDate(today), -29));
    const lately = [...history].filter(([day]) => day >= since).map(([, v]) => v);
    const sum = lately.reduce((a, b) => a + b, 0);
    if (c.kind === 'yes') lines.push(`On ${sum} of the last 30 days.`);
    else if (lately.length > 1) lines.push(`${number(sum / lately.length)}${c.kind === 'faces' ? ' of 5' : c.unit && ` ${c.unit}`} on average in the last 30 days.`);
  }
  const contrast = clearest(days, c, all, today);
  if (contrast) lines.push(`Days with ${inside(contrast.by.name)}: ${number(contrast.with)} on average. Days without: ${number(contrast.without)}.`);
  return <>{lines.map((line) => <p key={line}>{line}</p>)}</>;
}
