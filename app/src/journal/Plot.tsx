import { useState } from 'react';
import type { Goal } from '@swanflowy/core';

interface Props {
  /** Null where nothing is known. */
  values: readonly (number | null)[];
  /** What stands below each of them. */
  ticks: readonly string[];
  /** Columns from zero for what adds up, dots on a scale of their own for what is an average. */
  form: 'columns' | 'dots';
  /** Whether one follows from the other. Then dots have a line between them, and the last one is still going on. */
  isTime?: boolean;
  goal?: Goal | null;
  isFaces?: boolean;
  /** One of them in words, for the line above. */
  say: (i: number) => string;
  /** The one that is told as long as nobody points at another. */
  first: number;
  tick: (v: number) => string;
}

/** A small chart. Pointing at a column, or a tap, tells what it stands for. */
export function Plot({ values, ticks, form, isTime = false, goal, isFaces = false, say, first, tick }: Props) {
  const [pointed, point] = useState<number | null>(null);
  const here = pointed ?? first;
  const known = values.filter((v) => v !== null);
  const [low, high] = [Math.min(...known), Math.max(...known)];
  const all = goal ? [low, high, goal.n] : [low, high];
  const [from, to] = isFaces ? [0.6, 5.4] : form === 'columns' ? [0, Math.max(...all) || 1] : room(Math.min(...all), Math.max(...all));
  const height = (v: number) => ((v - from) / (to - from)) * 100;
  // A line for the goal, and for the ends where that leaves room.
  const ends = isFaces ? [5, 1] : form === 'columns' ? [high] : high === low ? [high] : [high, low];
  const lines = [...(goal ? [goal.n] : []), ...ends.filter((v) => v > 0 && !(goal && Math.abs(height(v) - height(goal.n)) < 22))];
  const n = values.length;
  const path = values.map((v, i) => (v === null ? '' : `${values[i - 1] == null ? 'M' : 'L'}${i + 0.5} ${100 - height(v)}`)).join('');
  return (
    <figure className="plot" role="img" aria-label={values.flatMap((v, i) => (v === null ? [] : [say(i)])).join('; ')}>
      <figcaption>{say(here)}</figcaption>
      <div className={form} onPointerLeave={() => point(null)}>
        {lines.map((v, i) => <i key={v} className={goal && i === 0 ? 'line aim' : 'line'} style={{ bottom: `${height(v)}%` }}><small>{tick(v)}</small></i>)}
        {form === 'dots' && isTime && <svg viewBox={`0 0 ${n} 100`} preserveAspectRatio="none"><path d={path} vectorEffect="non-scaling-stroke" /></svg>}
        {values.map((v, i) => (
          <span key={i} data-here={i === here || undefined} data-now={(isTime && i === n - 1) || undefined} onPointerEnter={() => point(i)} onPointerDown={() => point(i)}>
            {v !== null && (
              <b
                style={form === 'columns' ? { height: `${height(v)}%` } : { bottom: `${height(v)}%` }}
                data-mood={isFaces ? Math.min(5, Math.max(1, Math.round(v))) : undefined} data-level={goal?.most && v > goal.n ? 'over' : undefined}
              />
            )}
          </span>
        ))}
      </div>
      <div className="ticks">{ticks.map((t, i) => <small key={i}>{t}</small>)}</div>
    </figure>
  );
}

/** Some air above and below, also when all are the same. */
function room(low: number, high: number): [number, number] {
  const air = (high - low) * 0.18 || Math.abs(high) * 0.1 || 1;
  return [low - air, high + air];
}
