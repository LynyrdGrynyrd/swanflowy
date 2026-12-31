import { CreditCard, Fuel, PenLine } from 'lucide-react';
import { cardColumn, dayPlanned, formatDate, GOALS, isCar, isDay, isMoments, NOTES, thisWeekIn } from '@swanflowy/core';
import { localDrafts, outline, useOutlineVersion } from '../data/engine.ts';
import { CheckLine, Questions } from '../journal/CheckLine.tsx';
import { nameOf } from '../outline/names.ts';
import { isOff, setOff } from './OneThing.tsx';
import { openCapture, ui } from '../ui.ts';
import { NewNotebook } from './NewNotebook.tsx';
import { Later } from './Part.tsx';

/** One of yours and one of the two of you, each with a place to write. Both can be renamed or deleted. */
export const HEADINGS = ['Mine', 'Ours'];

/** Says why they are there, until something is written. */
export function AboutHeadings({ id }: { id: string }) {
  useOutlineVersion();
  const words = [...outline.walk(id)].flatMap((n) => n.text || []);
  return words.join() === HEADINGS.join() && <p className="empty"><i>Mine</i> is for you alone, <i>Ours</i> for you and someone close to you.</p>;
}

/** Below the title of an opened bullet, when that is more than a list: a day, its plan, the goals, the notes, a car, a page for plans or for cards, or moments with someone. */
export function AboutPage({ id }: { id: string }) {
  // On a day that is still to come there is nothing to check in.
  if (isDay(id)) return id <= formatDate(new Date()) && <><CheckLine day={id} /><Questions day={id} /></>;
  const planned = dayPlanned(id);
  if (planned) return <Later key="day" load={() => import('./Planning.tsx')}>{({ AroundPlan }) => <AroundPlan day={planned} />}</Later>;
  if (id === GOALS) return <Later key="goals" load={() => import('../journal/Tracked.tsx')}>{({ Tracked }) => <Tracked />}</Later>;
  // The first notes need no notebook.
  if (id === NOTES) return (outline.children(id).length > 0 || !!localDrafts.forms.notebook) && <div className="keep"><NewNotebook /></div>;
  if (isCar(outline, id)) return <div className="keep"><button className="primary" onClick={() => ui.set({ fillUp: { car: id } })}><Fuel size={16} />Add a fill-up</button></div>;
  if (thisWeekIn(outline, id)) return <Later key="week" load={() => import('./Planning.tsx')}>{({ Planning }) => <Planning page={id} />}</Later>;
  if (cardColumn(outline, id)) return <div className="keep"><button className="primary" onClick={() => ui.set({ newCard: id })}><CreditCard size={16} />New card or account</button></div>;
  if (!isMoments(outline, id)) return null;
  return (
    <div className="keep">
      <button className="primary" onClick={() => openCapture({ as: 'note', to: id })}><PenLine size={16} />Write one down</button>
      {!outline.children(id).length && <p className="hint">The little things that you want to keep: something that was said, a first time, a photo, your voice. Each has its date, and agents don’t see them.</p>}
      {isOff(id) && <p className="hint">Today does not ask about {nameOf(id)} on this device. <button onClick={() => setOff(id, false)}>Ask again</button></p>}
    </div>
  );
}
