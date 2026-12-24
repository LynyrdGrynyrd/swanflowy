import { useEffect, useState } from 'react';
import { formatDate, isDay, nodeLink, toAsk, type Ask, type Past } from '@swanflowy/core';
import { go } from '../address.ts';
import { outline } from '../data/engine.ts';
import { DayInWords, Written } from '../journal/CheckLine.tsx';
import { nameOf } from '../outline/names.ts';
import { useStore } from '../store.ts';
import { CLOSED, openCapture, redraw, save, saved, toast, ui } from '../ui.ts';
import { useOutlineVersion } from './chrome.tsx';
import { Beginnings } from './NewYear.tsx';

/** What this device was told not to ask any more: the ids of people, a page with its year, and the evening. */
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
/** What this device remembers for a day: that there is nothing to ask any more, nothing in the evening either, or that it was closed. */
const isToday = (key: string) => saved(key) === today();
const Head = ({ children, hush = 'notToday' }: { children: React.ReactNode; hush?: string }) => (
  <header><h2>{children}</h2><button onClick={() => { save(hush, today()); redraw(); }}>Not today</button></header>
);
const closeDay = () => ui.set({ ...CLOSED, closing: new Date() });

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
  const ask = toAsk(outline, new Date(), off());
  const isEvening = ask?.about === 'evening';
  const isHushed = isToday(isEvening ? 'notTonight' : 'notToday');
  return (
    <>
      {(!isEvening || isHushed) && <button className="jot" onClick={closeDay}>Close the day…</button>}
      {ask && !isHushed && <Asked ask={ask} />}
    </>
  );
}

function Asked({ ask }: { ask: Ask }) {
  return (
    <section className="ask">
      {ask.about === 'evening' && (
        <>
          <Head hush="notTonight">Close the day?</Head>
          <p>What is left, and what comes first tomorrow. Five minutes, and the evening is yours.</p>
          <div className="buttons">
            <button onClick={closeDay}>Begin</button>
            <button className="no" onClick={() => dontAsk(ask.key, 'Today won’t offer it in the evening')}>Don’t offer this</button>
          </div>
        </>
      )}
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
  const link = nodeLink(id);
  return (
    <a className="written" href={link} onClick={(e) => { e.preventDefault(); go(link); }}>
      <small className="asked">{[years > 1 ? `${years} years ago` : 'A year ago', !isDay(id) && nameOf(outline.get(id)!.parent)].filter(Boolean).join(' · ')}</small>
      {written.length ? <Written nodes={written} most={2} /> : <DayInWords day={day} />}
    </a>
  );
}
