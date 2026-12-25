import { useEffect, useState } from 'react';
import { blocksOn, formatDate, isDay, isEvening, nodeLink, toAsk, type Ask, type Past } from '@swanflowy/core';
import { linkProps, openPlan } from '../address.ts';
import { outline, useOutlineVersion } from '../data/engine.ts';
import { DayInWords, Written } from '../journal/CheckLine.tsx';
import { nameOf } from '../outline/names.ts';
import { useStore } from '../store.ts';
import { CLOSED, openCapture, redraw, save, saved, toast, ui } from '../ui.ts';
import { Beginnings } from './NewYear.tsx';

/** What this device was told not to ask any more: the ids of people, and a page with its year. */
const off = () => new Set(saved('dontAsk')?.split(' '));
export const isOff = (key: string) => off().has(key);
export function setOff(key: string, isOff: boolean) {
  const keys = off();
  keys[isOff ? 'add' : 'delete'](key);
  save('dontAsk', [...keys].join(' '));
  redraw();
}
function dontAsk(key: string, said: string) {
  setOff(key, true);
  toast(said, { label: 'Undo', run: () => setOff(key, false) });
}

const today = () => formatDate(new Date());
/** What this device remembers for a day: that there is nothing to ask any more, or that it was closed. */
const isToday = (key: string) => saved(key) === today();
const Head = ({ children }: { children: React.ReactNode }) => (
  <header><h2>{children}</h2><button onClick={() => { save('notToday', today()); redraw(); }}>Not today</button></header>
);

/** Draws it again with every new hour. A phone can have the page open from the morning on. */
function useHour() {
  const [, setHour] = useState(() => new Date().getHours());
  useEffect(() => {
    const timer = setInterval(() => setHour(new Date().getHours()), 60_000);
    return () => clearInterval(timer);
  }, []);
}

/** The one place on *Today* that asks something, or has something to look back at when there is nothing to ask. */
export function OneThing() {
  useOutlineVersion();
  useStore(ui, (s) => s.tick);
  useHour();
  // Whoever took leave of the day has nothing more to answer.
  if (isToday('closed')) return null;
  const ask = isToday('notToday') ? null : toAsk(outline, new Date(), off());
  const isMorning = new Date().getHours() < 12;
  return (
    <>
      {/* In the morning nobody thinks of the end of the day, and in the afternoon it is late for a plan. */}
      {isMorning && !blocksOn(outline, today()).length && <button className="jot" onClick={() => openPlan(today())}>Plan the day…</button>}
      {!isMorning && <button className="jot" data-now={isEvening(outline) || undefined} onClick={() => ui.set({ ...CLOSED, closing: new Date() })}>Close the day…</button>}
      {ask && <Asked ask={ask} />}
    </>
  );
}

function Asked({ ask }: { ask: Ask }) {
  return (
    <section className="ask">
      {ask.about === 'year' && (
        <>
          <Head>{nameOf(ask.page)} for {ask.year + 1}?</Head>
          <Beginnings page={ask.page} year={ask.year}><button className="no" onClick={() => dontAsk(ask.key, `${nameOf(ask.page)} stay as they are`)}>Not this year</button></Beginnings>
        </>
      )}
      {ask.about === 'moment' && (
        <>
          <Head>A moment with {nameOf(ask.key)}?</Head>
          <div className="buttons">
            <button onClick={() => openCapture({ as: 'note', to: ask.key })}>Write one down</button>
            <button className="no" onClick={() => dontAsk(ask.key, `Today won’t ask about ${nameOf(ask.key)}`)}>Don’t ask about {nameOf(ask.key)}</button>
          </div>
        </>
      )}
      {ask.about === 'past' && <><Head>On this day</Head>{ask.past.map((p) => <Then key={p.id} {...p} />)}</>}
    </section>
  );
}

function Then({ id, day, written }: Past) {
  const years = new Date().getFullYear() - Number(day.slice(0, 4));
  return (
    <a className="written" {...linkProps(nodeLink(id))}>
      <small className="asked">{[years > 1 ? `${years} years ago` : 'A year ago', !isDay(id) && nameOf(outline.get(id)!.parent)].filter(Boolean).join(' · ')}</small>
      {written.length ? <Written nodes={written} most={2} /> : <DayInWords day={day} />}
    </a>
  );
}
