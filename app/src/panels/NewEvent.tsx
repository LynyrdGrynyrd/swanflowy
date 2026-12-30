import { useEffect, useRef, useState } from 'react';
import { addDays, formatDate, parseDate, splitDue, titleOf, workDate, type NewEvent } from '@swanflowy/core';
import { openSettings } from '../address.ts';
import { askForAppointments, known } from '../appointments.ts';
import { api, disk, outline } from '../data/engine.ts';
import { toast, ui } from '../ui.ts';
import { Veil } from '../Veil.tsx';
import { useAttempt } from './Part.tsx';

export const CALENDAR_API = 'https://console.cloud.google.com/apis/library/calendar-json.googleapis.com';

const close = () => ui.set({ newEvent: null });

// Remember the request before sending it. A lost reply can outlive this tab.
// Keep the random id only. Signing out clears it with the other device settings.
const keyOf = (bullet: string) => 'calendarAttempt.' + bullet;
async function reserve(bullet: string, retry: string | undefined) {
  let id = '';
  await disk.changeMeta<string>(keyOf(bullet), (was) => {
    // A retry shown in this dialog may have finished on another tab. Never turn it into a new event.
    if (retry && retry !== was) throw new Error('The request changed in another tab. Check Calendar before adding a separate event.');
    id = was ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
    return id;
  });
  if (!id) throw new Error('Sign in again before adding an event.');
  return id;
}

const release = (bullet: string, id: string) =>
  disk.changeMeta<string>(keyOf(bullet), (was) => was === id ? undefined : was);
const sending = new Map<string, Promise<unknown>>();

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

  // Null while checking, undefined for a new event.
  const [retry, setRetry] = useState<string | null | undefined>(null);
  useEffect(() => {
    if (sending.has(bullet)) setRetry(undefined);
    else void disk.getMeta<string>(keyOf(bullet)).then(setRetry, () => setRetry(undefined));
  }, [bullet]);

  const add = async ({ title, day, from, to }: Record<string, string>) => {
    if (retry === null) return;
    const at = (time?: string) => parseDate(`${day} ${time}`).getTime();
    const event: NewEvent = {
      id: await reserve(bullet, retry), title: title!, zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...(isAllDay ? { start: day!, end: formatDate(addDays(parseDate(day!), 1)) } : { start: at(from), end: at(to) }),
    };
    const request = last.then(() => api.send('/api/google/events', { json: event }));
    sending.set(bullet, request);
    last = request.catch(() => {});
    try {
      await request;
      if (sending.get(bullet) === request) await release(bullet, event.id);
    } catch (error) {
      setRetry(event.id);
      throw error;
    } finally {
      if (sending.get(bullet) === request) sending.delete(bullet);
    }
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
      {retry && <p>The last event may already be in Google Calendar. Add tries again in the connected account.{' '}
        <button type="button" className="plain" disabled={busy} onClick={() => void attempt(async () => {
          await release(bullet, retry);
          setRetry(undefined);
        })}>Start a separate event</button>
      </p>}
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
        <button className="primary" disabled={busy || retry === null}>{busy ? 'One moment…' : 'Add'}</button>
      </div>
    </form>
  );
}
