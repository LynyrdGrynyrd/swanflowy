import { Fuel, PenLine } from 'lucide-react';
import { GOALS, isCar, isDay, isMoments, thisWeekIn } from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { CheckLine, Questions } from '../journal/CheckLine.tsx';
import { Tracked } from '../journal/Tracked.tsx';
import { nameOf } from '../outline/names.ts';
import { isOff, setOff } from './OneThing.tsx';
import { openCapture, ui } from '../ui.ts';
import { Planning } from './Planning.tsx';

/** Below the title of an opened bullet, when that is more than a list: a day, the goals, a car, a page for plans, or moments with someone. */
export function AboutPage({ id }: { id: string }) {
  if (isDay(id)) return <><CheckLine day={id} /><Questions day={id} /></>;
  if (id === GOALS) return <Tracked />;
  if (isCar(outline, id)) return <div className="keep"><button className="primary" onClick={() => ui.set({ fillUp: { car: id } })}><Fuel size={16} />Add a fill-up</button></div>;
  if (thisWeekIn(outline, id)) return <Planning page={id} />;
  if (!isMoments(outline, id)) return null;
  return (
    <div className="keep">
      <button className="primary" onClick={() => openCapture({ as: 'note', to: id })}><PenLine size={16} />Write one down</button>
      {!outline.children(id).length && <p className="hint">The little things that you want to keep: something that was said, a first time, a photo, your voice. Each has its date, and agents don’t see them.</p>}
      {isOff(id) && <p className="hint">Today does not ask about {nameOf(id)} on this device. <button onClick={() => setOff(id, false)}>Ask again</button></p>}
    </div>
  );
}
