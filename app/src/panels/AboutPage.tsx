import { CreditCard, Fuel, PenLine } from 'lucide-react';
import { addDays, cardColumn, dayPlanned, formatDate, GOALS, isCar, isDay, isMoments, JOURNAL, nodeLink, NOTES, openList, parseDate, thisWeekIn } from '@swanflowy/core';
import { linkProps } from '../address.ts';
import { outline, useOutlineVersion } from '../data/engine.ts';
import { CheckLine, Questions, Written } from '../journal/CheckLine.tsx';
import { Later } from '../Later.tsx';
import { undo } from '../outline/actions.ts';
import { nameOf } from '../outline/names.ts';
import { run } from '../screen.ts';
import { openCapture, toast, ui } from '../ui.ts';
import { isOff, setOff } from './dontAsk.ts';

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
  if (isDay(id)) {
    const day = parseDate(id);
    return (
      <>
        <div className="day-links">
          <a {...linkProps(nodeLink(formatDate(addDays(day, -1))))}>Day before</a>
          <a {...linkProps(nodeLink(formatDate(addDays(day, 1))))}>Day after</a>
        </div>
        {outline.isDeleted(id) ? <DeletedDay id={id} /> : id <= formatDate(new Date()) && <><CheckLine day={id} /><Questions day={id} /></>}
      </>
    );
  }
  const planned = dayPlanned(id);
  if (planned) return <Later key="day" load={() => import('./Planning.tsx')}>{({ AroundPlan }) => <AroundPlan day={planned} />}</Later>;
  if (id === GOALS) return <Later key="goals" load={() => import('../journal/Tracked.tsx')}>{({ Tracked }) => <Tracked />}</Later>;
  // The first notes need no notebook.
  if (id === NOTES) return <Later key="notebook" quiet load={() => import('./NewNotebook.tsx')}>{({ NewNotebook }) => <NewNotebook />}</Later>;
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

/** Offer a preview without putting an editor inside a deleted page. */
function DeletedDay({ id }: { id: string }) {
  useOutlineVersion();
  const journal = outline.get(JOURNAL) && outline.isDeleted(JOURNAL);
  const lines = outline.children(id).flatMap((key) => outline.content(key) ?? []);
  const restore = () => {
    if (run(openList(outline, journal ? JOURNAL : id))) toast('Restored', { label: 'Undo', run: undo });
  };
  return (
    <>
      <p className="empty">{journal ? 'Journal' : 'This day'} is in the trash. <button onClick={restore}>Restore {journal ? 'Journal' : 'day'}</button></p>
      <div className="written"><Written nodes={lines} most={3} /></div>
    </>
  );
}
