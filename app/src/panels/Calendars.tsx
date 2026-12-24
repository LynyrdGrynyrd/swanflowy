import { useEffect, useState } from 'react';
import type { CalendarList } from '@swanflowy/core';
import { askForAppointments } from '../appointments.ts';
import { messageOf } from '../data/api.ts';
import { api } from '../data/engine.ts';
import { fail, toast } from '../ui.ts';
import { Part } from './Part.tsx';

/** A server before version 0.14 has no such thing, and then neither has this page. */
export function Calendars() {
  const [list, setList] = useState<CalendarList | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => void api.json<CalendarList>('/api/calendars').then(setList, () => {}), []);
  if (!list) return null;
  const change = async (json: Record<string, unknown>) => {
    setList(await api.json<CalendarList>('/api/calendars', { json }));
    void askForAppointments();
  };
  const add = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const calendar = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError('');
    try {
      await change(calendar);
      setAdding(false);
      toast('Its appointments are on Today and in Upcoming');
    } catch (x) {
      setError(messageOf(x));
    }
    setBusy(false);
  };
  return (
    <Part title="Calendars" now={list.some((c) => c.problem) ? <b className="error">Need attention</b> : list.map((c) => c.name).join(', ')}>
      {() => (
        <>
          <p>Shows your appointments on <i>Today</i> and in <i>Upcoming</i>. They are only to look at. What you change in your calendar shows here a little later.</p>
          {list.map((c) => (
            <div className="entry" key={c.id}>
              <div className="what">
                <span>{c.name}</span>
                <small>{c.host}</small>
                {c.problem && <small className="error">Last time: {c.problem}</small>}
              </div>
              <button aria-label={`Remove ${c.name}`} onClick={() => void change({ remove: c.id }).then(() => toast('Removed'), fail)}>Remove</button>
            </div>
          ))}
          {list.length > 0 && !adding ? <div className="buttons"><button onClick={() => setAdding(true)}>Add another calendar</button></div> : (
            <form className="stack service" onSubmit={(e) => void add(e)}>
              <label>Name<input name="name" maxLength={60} autoComplete="off" placeholder="Family" required /></label>
              <label>Private address<input name="address" type="url" autoComplete="off" placeholder="https://… or webcal://…" required /></label>
              <p>In Google Calendar on a computer, open Settings and click the calendar. Under <i>Integrate calendar</i>, copy the <i>Secret address in iCal format</i>. The ICS link of a calendar that you publish in Outlook.com works too, and so does the link of a public calendar in iCloud.</p>
              <p>Whoever has this address sees the whole calendar. Your server keeps it to itself. Agents see neither the address nor the appointments.</p>
              {error && <p className="error" role="alert">{error}.</p>}
              <div className="buttons">
                <button className="primary" disabled={busy}>{busy ? 'One moment…' : 'Add'}</button>
                {list.length > 0 && <button type="button" onClick={() => setAdding(false)}>Cancel</button>}
              </div>
            </form>
          )}
        </>
      )}
    </Part>
  );
}
