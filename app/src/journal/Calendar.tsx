import { addsUp, formatDate, historyOf, isKept, isYesOrNo, levels, nodeLink, parseDate, soFar, toFace, type CheckIn, type Day } from '@swanflowy/core';
import { go as navigate } from '../address.ts';
import { firstDayOfWeek } from '../locale.ts';
import { Face, inWords } from './CheckLine.tsx';

/** What the calendar shows: the month that `at` is in, or the whole year. */
export interface Period { at: string; year: boolean }
export const startOf = ({ at, year }: Period) => at.slice(0, year ? 4 : 7);

export const number = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 1 });
/** "7.5 h" */
export const withUnit = ({ unit }: Pick<CheckIn, 'unit'>, v: number) => `${number(v)}${unit && ` ${unit}`}`;

/** A month with its days to click, or a year at a glance, in the colors of one check-in. */
export function Calendar({ c, days, period, show }: { c?: CheckIn; days: Day[]; period: Period; show: (period: Period) => void }) {
  const { at, year } = period;
  const today = formatDate(new Date());
  const history = c ? historyOf(days, c, today) : new Map<string, number>();
  const level = c && levels(history, c.kind);
  /** Whether that day, or the week up to it, had more than the goal allows. */
  const isOver = (day: string) => !!c?.goal?.most && !!history.get(day) && !isKept(c.goal, soFar(history, c.goal, day, firstDayOfWeek()));
  const color = (day: string) => {
    const v = history.get(day);
    return v === undefined || !level ? {} : { [c.kind === 'faces' ? 'data-mood' : 'data-level']: isOver(day) ? 'over' : level(v) };
  };
  const written = new Set(days.filter((d) => d.written.length).map((d) => d.day));
  const inWord = (day: string) => {
    const v = history.get(day);
    return [parseDate(day).toLocaleDateString(undefined, { dateStyle: 'full' }), c && v !== undefined && inWords(c, v), isOver(day) && 'over the limit', written.has(day) && 'something written'].filter(Boolean).join(', ');
  };
  const d = parseDate(at);
  const [y, m] = [d.getFullYear(), d.getMonth()];
  const go = (y: number, m: number, year: boolean) => {
    const first = formatDate(new Date(y, m, 1));
    show({ at: first > today ? today : first, year });
  };
  const inPeriod = [...history].filter(([day]) => day.startsWith(startOf(period)));
  const daysIn = (m: number) => Array.from({ length: new Date(y, m + 1, 0).getDate() }, (_, i) => formatDate(new Date(y, m, i + 1)));
  /** Puts the first day of a month below its day of the week. */
  const under = (m: number) => ({ gridColumnStart: ((new Date(y, m, 1).getDay() - firstDayOfWeek() + 7) % 7) + 1 });
  const isLast = today.startsWith(startOf(period));
  const step = (n: number) => (year ? go(y + n, m, true) : go(y, m + n, false));
  const move = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('button')];
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!by) return;
    e.preventDefault();
    all[all.indexOf(e.target as HTMLElement) + by]?.focus();
  };
  return (
    <section className="calendar">
      <header>
        <button aria-label={year ? 'Previous year' : 'Previous month'} onClick={() => step(-1)}>‹</button>
        <h2>{year ? y : d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>
        <button aria-label={year ? 'Next year' : 'Next month'} disabled={isLast} onClick={() => step(1)}>›</button>
        <div className="choices" role="radiogroup" aria-label="Show">
          <button role="radio" aria-checked={!year} onClick={() => show({ at, year: false })}>Month</button>
          <button role="radio" aria-checked={year} onClick={() => show({ at, year: true })}>Year</button>
        </div>
      </header>
      {year ? (
        <div className="year">
          {Array.from({ length: 12 }, (_, m) => {
            const month = new Date(y, m, 1);
            return (
              <button key={m} disabled={formatDate(month) > today} aria-label={month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })} onClick={() => go(y, m, false)}>
                <small>{month.toLocaleDateString(undefined, { month: 'short' })}</small>
                {daysIn(m).map((day, i) => <i key={day} title={history.has(day) ? inWord(day) : undefined} {...color(day)} style={i ? undefined : under(m)} />)}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="days" onKeyDown={move}>
          {Array.from({ length: 7 }, (_, i) => new Date(2023, 0, 1 + firstDayOfWeek() + i)).map((d) => <span key={d.getDay()} aria-hidden>{d.toLocaleDateString(undefined, { weekday: 'narrow' })}</span>)}
          {daysIn(m).map((day, i) => (
            <button
              key={day} data-day={day} {...color(day)} data-written={written.has(day) || undefined} aria-label={inWord(day)} aria-current={day === today ? 'date' : undefined}
              disabled={day > today} tabIndex={day === (isLast ? today : at) ? 0 : -1} onClick={() => navigate(nodeLink(day))}
              style={i ? undefined : under(m)}
            >{i + 1}</button>
          ))}
        </div>
      )}
      {c && <Summary c={c} values={inPeriod.map(([, v]) => v)} over={inPeriod.filter(([day]) => isOver(day)).length} />}
    </section>
  );
}

/** A month or year of one check-in in a line. */
function Summary({ c, values, over }: { c: CheckIn; values: number[]; over: number }) {
  if (!values.length) return null;
  const sum = values.reduce((a, b) => a + b, 0);
  const some = values.filter((v) => v > 0).length;
  if (c.kind === 'faces') {
    const count = (face: number) => values.filter((v) => toFace(v) === face).length;
    return <div className="tally">{[1, 2, 3, 4, 5].map((n) => <span key={n}><Face value={n} size={24} filled />{count(n)}</span>)}</div>;
  }
  const on = `on ${some} of ${values.length} ${values.length === 1 ? 'day' : 'days'}`;
  return (
    <p>
      {isYesOrNo(c.kind) ? `${on[0]!.toUpperCase()}${on.slice(1)}.` : addsUp(c) ? `${withUnit(c, sum)} in all, ${on}.` : `${withUnit(c, sum / values.length)} on average.`}
      {over > 0 && <> <i data-level="over" />Over the limit on {over} {over === 1 ? 'day' : 'days'}.</>}
    </p>
  );
}
