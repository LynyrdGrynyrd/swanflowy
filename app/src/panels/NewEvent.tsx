import { useRef, useState } from 'react';
import { addDays, formatDate, parseDate, splitDue, titleOf, workDate, type NewEvent } from '@swanflowy/core';
import { openSettings } from '../address.ts';
import { askForAppointments, known } from '../appointments.ts';
import { api, outline } from '../data/engine.ts';
import { toast, ui } from '../ui.ts';
import { Veil } from '../Veil.tsx';
import { useAttempt } from './Part.tsx';

export const CALENDAR_API = 'https://console.cloud.google.com/apis/library/calendar-json.googleapis.com';

const close = () => ui.set({ newEvent: null });

/** The ids of events that Google may have, though its answer got lost. With the same one, trying again makes no second event. */
const ids = new Map<string, string>();
function idFor(bullet: string): string {
  // The server may be without https, where there is no randomUUID.
  if (!ids.has(bullet)) ids.set(bullet, Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join(''));
  return ids.get(bullet)!;
}

/** One after the other: one that was slow to arrive must not undo what was corrected after it. */
let last: Promise<unknown> = Promise.resolve();

/** On the same day. */
const hourAfter = (time: string) => (time < '23' ? time && `${String(Number(time.slice(0, 2)) + 1).padStart(2, '0')}${time.slice(2)}` : '23:59');

/** Makes a bullet an event in the owner's main calendar at Google. After that, the two have nothing to do with each other. */
export function NewEventBox({ bullet }: { bullet: string }) {
  // As it was when this was opened, so that nothing typed gets lost.
  const [isLeftOut] = useState(() => !known.get().last?.adds);
  return (
    <Veil close={close} form>
      <div className={`dialog ${isLeftOut ? 'new-year' : 'check-in'}`} role="dialog" aria-label="Add to Google Calendar">
        {isLeftOut ? (
          <>
            <h2>Add to Google Calendar</h2>
            <p>To add events, sign in with Google once more, and allow the calendar there.</p>
            <div className="buttons"><button onClick={() => { close(); openSettings('Google'); }}>Open the settings</button><button onClick={close}>Cancel</button></div>
          </>
        ) : <Fields bullet={bullet} />}
      </div>
    </Veil>
  );
}

function Fields({ bullet }: { bullet: string }) {
  const [filled] = useState(() => {
    // Another device can delete it while this is loading.
    const node = outline.get(bullet);
    return { title: titleOf(node?.text ?? '').slice(0, 1000), ...splitDue((node && workDate(node)?.date) ?? formatDate(new Date())) };
  });
  const [isAllDay, setAllDay] = useState(!filled.time);
  const [from, setFrom] = useState(filled.time || '09:00');
  // It follows the time before it, until it is changed.
  const [to, setTo] = useState<string | null>(null);
  const { busy, error, attempt } = useAttempt();
  const form = useRef<HTMLFormElement>(null);

  const add = async ({ title, day, from, to }: Record<string, string>) => {
    const at = (time?: string) => parseDate(`${day} ${time}`).getTime();
    const event: NewEvent = {
      id: idFor(bullet), title: title!, zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...(isAllDay ? { start: day!, end: formatDate(addDays(parseDate(day!), 1)) } : { start: at(from), end: at(to) }),
    };
    const sending = last.then(() => {
      // When the one before went well, it took the id away.
      ids.set(bullet, event.id);
      return api.send('/api/google/events', { json: event });
    });
    last = sending.catch(() => {});
    await sending;
    ids.delete(bullet);
    // Not another box that was opened meanwhile.
    if (form.current) close();
    toast('Added to Google Calendar');
    void askForAppointments();
  };

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const typed = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    void attempt(() => add(typed));
  };

  return (
    <form className="stack" ref={form} onSubmit={submit}>
      <h2>Add to Google Calendar</h2>
      <label>Title<input name="title" required pattern=".*\S.*" title="A name, such as Dentist" maxLength={1000} autoFocus autoComplete="off" defaultValue={filled.title} /></label>
      <div className="pair">
        <label>Day<input name="day" type="date" required min="1980-01-01" max="2999-12-31" defaultValue={filled.day} /></label>
        <label className="tick"><input type="checkbox" checked={isAllDay} onChange={(e) => setAllDay(e.target.checked)} />All day</label>
      </div>
      {!isAllDay && (
        <div className="pair">
          <label>From<input name="from" type="time" required value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>To<input name="to" type="time" required min={from} value={to ?? hourAfter(from)} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
      )}
      {error && <p className="error" role="alert">{error}{error.includes('Google Calendar API') && <>. <a href={CALENDAR_API} target="_blank" rel="noreferrer">Open it at Google</a></>}</p>}
      <div className="actions">
        <button type="button" onClick={close}>Cancel</button>
        <button className="primary" disabled={busy}>{busy ? 'One moment…' : 'Add'}</button>
      </div>
    </form>
  );
}
