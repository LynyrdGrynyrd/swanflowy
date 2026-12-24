import { useMemo } from 'react';
import { checkIns, describeGoal, formatDate, historyOf, journal, keptIn, soFar } from '@swanflowy/core';
import { go } from '../address.ts';
import { outline } from '../data/engine.ts';
import { firstDayOfWeek } from '../locale.ts';
import { useOutlineVersion } from '../panels/chrome.tsx';
import { PLACES } from '../panels/places.ts';
import { number } from './Calendar.tsx';

/** On top of the page with goals: how those are going that can be told from the journal. */
export function Tracked() {
  const version = useOutlineVersion();
  const today = formatDate(new Date());
  const days = useMemo(() => journal(outline), [version]);
  const link = (to: string) => ({ href: to, onClick: (e: React.MouseEvent) => { e.preventDefault(); go(to); } });
  const tracked = checkIns(outline).flatMap((c) => (c.goal ? [{ ...c, goal: c.goal }] : []));
  if (!tracked.length) {
    return <p className="hint">What you check in can have a goal too, like three walks a week. It is then followed here. <a {...link(PLACES.journal.to)}>Open the journal</a></p>;
  }
  return (
    <div className="tracked">
      {tracked.map((c) => {
        const history = historyOf(days, c, today);
        const now = soFar(history, c.goal, today, firstDayOfWeek());
        const { kept, of } = keptIn(history, c.goal, today, firstDayOfWeek());
        const isOver = c.goal.most && now > c.goal.n;
        return (
          <a key={c.id} {...link(PLACES.trends.to)}>
            <b>{c.name}</b><span>{c.goal.per === 'day' && !history.has(today) ? 'nothing yet' : `${number(now)}${c.unit && ` ${c.unit}`}`} {c.goal.per === 'day' ? 'today' : 'this week'}</span>
            <i><i data-level={isOver ? 'over' : undefined} style={{ width: `${Math.min(100, (now / (c.goal.n || 1)) * 100)}%` }} /></i>
            <small>{describeGoal(c.goal)}{isOver ? ', which is more than you want' : ''}{of > 1 && ` · kept ${kept} of the last ${of} ${c.goal.per}s`}</small>
          </a>
        );
      })}
    </div>
  );
}
