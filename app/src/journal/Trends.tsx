import { useMemo, useState } from 'react';
import {
  byWeekday, checkIns, describeGoal, formatDate, historyOf, isByWeek, isWeather, journal, keptIn, lately, parseDate, streak, trend, type CheckIn, type Day, type Goal, type Stretch,
} from '@swanflowy/core';
import { go } from '../address.ts';
import { outline } from '../data/engine.ts';
import { firstDayOfWeek } from '../locale.ts';
import { useOutlineVersion } from '../panels/chrome.tsx';
import { Empty } from '../panels/Empty.tsx';
import { PLACES } from '../panels/places.ts';
import { number } from './Calendar.tsx';
import { faceOf } from './CheckLine.tsx';
import { inContrast } from './JournalPage.tsx';
import { Plot } from './Plot.tsx';
import { WeatherSource } from './WeatherSource.tsx';

type By = 'week' | 'month';

/** What a check-in came to in words: "3 days", "75 min", "good (3.8)". */
function amount({ kind, unit }: CheckIn, v: number): string {
  if (kind === 'faces') return `${faceOf(v)} (${number(v)})`;
  if (kind === 'yes' || kind === 'words') return `${number(v)} ${v === 1 ? 'day' : 'days'}`;
  return `${number(v)}${unit && ` ${unit}`}`;
}
const onAverage = (c: CheckIn, v: number) => `${amount(c, v)} ${isByWeek(c) ? 'a week' : c.kind === 'count' ? 'a day' : 'on average'}`;

/** Every check-in over the last weeks or months. */
export function Trends() {
  const version = useOutlineVersion();
  const [by, setBy] = useState<By>('week');
  const today = formatDate(new Date());
  const days = useMemo(() => journal(outline), [version]);
  const all = checkIns(outline);
  // The weather is not something to do better at. It is in what goes along with a mood.
  const used = all.filter((c) => !isWeather(c)).map((c) => ({ c, history: historyOf(days, c, today) })).filter(({ history }) => history.size > 0);
  return (
    <div className="page trends">
      <header>
        <h1>Trends</h1>
        {used.length > 0 && (
          <div className="choices" role="radiogroup" aria-label="Show">
            {(['week', 'month'] as const).map((b) => <button key={b} role="radio" aria-checked={by === b} onClick={() => setBy(b)}>{b === 'week' ? 'Weeks' : 'Months'}</button>)}
          </div>
        )}
      </header>
      {!used.length && (
        <>
          <Empty title="Nothing to look back on yet">What you check in on the Journal or the Today page is here by the week, with how your goals are going.</Empty>
          <div className="buttons"><button onClick={() => go(PLACES.journal.to)}>Open the journal</button></div>
        </>
      )}
      {used.map(({ c, history }) => <Trend key={c.id} c={c} history={history} by={by} today={today} difference={inContrast(days, c, all)} />)}
      {all.some(isWeather) && <WeatherSource />}
    </div>
  );
}

function Trend({ c, history, by, today, difference }: { c: CheckIn; history: ReadonlyMap<string, number>; by: By; today: string; difference: string | null }) {
  const spans = trend(history, c, by, today, firstDayOfWeek());
  const form = isByWeek(c) ? 'columns' : 'dots';
  const isFaces = c.kind === 'faces';
  const say = (i: number) => {
    const { from, to, value } = spans[i]!;
    const said = value === null ? 'nothing known' : by === 'week' && isByWeek(c) ? amount(c, value) : onAverage(c, value);
    return `${nameOfSpan({ from, to }, by, today)}: ${said}`;
  };
  const tick = (v: number) => (isFaces ? faceOf(v) : number(v));
  const week = byWeekday(history);
  const order = Array.from({ length: 7 }, (_, i) => (firstDayOfWeek() + i) % 7);
  const dayName = (d: number, weekday: 'long' | 'narrow') => new Date(2023, 0, 1 + d).toLocaleDateString(undefined, { weekday });
  // A week is seven days of these, so a day has a seventh of it.
  const sayDay = (i: number) => `${dayName(order[i]!, 'long')}s: ${c.kind === 'yes' || c.kind === 'words' ? `${Math.round(week![order[i]!]! * 100)}% of them` : `${amount(c, week![order[i]!]!)} on average`}`;
  const values = week && order.map((d) => week[d]!);
  return (
    <section className="trend">
      <h2>{c.name}{c.goal && <small>{describeGoal(c.goal)}</small>}</h2>
      <div className="plots">
        <Plot values={spans.map((s) => s.value)} ticks={spans.map((s, i) => ticksOf(s, spans[i - 1], by))} form={form} isTime goal={c.goal} isFaces={isFaces} say={say} first={spans.length - 1} tick={tick} />
        {values && <Plot values={values} ticks={order.map((d) => dayName(d, 'narrow'))} form={form} isFaces={isFaces} say={sayDay} first={values.indexOf(Math.max(...values))} tick={c.kind === 'yes' || c.kind === 'words' ? (v) => `${Math.round(v * 100)}%` : tick} />}
      </div>
      <dl>{factsOf(c, history, today).map(([what, how]) => <div key={what}><dt>{what}</dt><dd>{how}</dd></div>)}</dl>
      {difference && <p>{difference}</p>}
    </section>
  );
}

const date = (day: string, options: Intl.DateTimeFormatOptions) => parseDate(day).toLocaleDateString(undefined, options);

function nameOfSpan({ from, to }: Pick<Stretch, 'from' | 'to'>, by: By, today: string): string {
  if (from <= today && today <= to) return `This ${by} so far`;
  return by === 'month' ? date(from, { month: 'long', year: 'numeric' }) : `${date(from, { month: 'short', day: 'numeric' })} to ${date(to, { month: 'short', day: 'numeric' })}`;
}

/** Below weeks, the month where it begins. */
const ticksOf = ({ from }: Stretch, before: Stretch | undefined, by: By) =>
  by === 'month' || (before && before.from.slice(0, 7) !== from.slice(0, 7)) ? date(from, { month: 'short' }) : '';

/** What there is to say about a check-in in numbers. */
function factsOf(c: CheckIn, history: ReadonlyMap<string, number>, today: string): [string, string][] {
  const facts: [string, string][] = [];
  const row = (what: string, goal: Goal) => {
    const { now, longest } = streak(history, goal, today, firstDayOfWeek());
    if (longest > 0) facts.push([what, `${now} ${goal.per}${now === 1 ? '' : 's'}${longest > now ? ` (longest: ${longest})` : ''}`]);
  };
  if (c.goal) {
    const { kept, of } = keptIn(history, c.goal, today, firstDayOfWeek());
    if (of > 1) facts.push(['Goal kept', `${kept} of the last ${of} ${c.goal.per}s`]);
    row('In a row', c.goal);
  } else if (c.kind === 'yes' || c.kind === 'words') row('In a row', { most: false, n: 1, per: 'day' });
  if (c.kind === 'count' && (!c.goal || c.goal.most)) row('Without, in a row', { most: true, n: 0, per: 'day' });
  const { now, before } = lately(history, c, today);
  if (now !== null) facts.push(['Last four weeks', onAverage(c, now)]);
  if (before !== null) facts.push(['Four weeks before', onAverage(c, before)]);
  return facts;
}
