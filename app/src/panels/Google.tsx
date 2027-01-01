import { useEffect, useRef, useState } from 'react';
import { describeMoment, type GoogleSettings } from '@swanflowy/core';
import { askForAppointments, forgetContacts } from '../appointments.ts';
import { isNative } from '../data/api.ts';
import { api } from '../data/engine.ts';
import { chooseFiles } from '../data/files.ts';
import { fail, toast } from '../ui.ts';
import { Veil } from '../Veil.tsx';
import { Copy } from './Agents.tsx';
import { googleClient } from './googleClient.ts';
import { CALENDAR_API } from './NewEvent.tsx';
import { AskForm, ServerPart, useAttempt, useServer } from './Part.tsx';

const CLIENT = 'https://console.cloud.google.com/auth/overview/personal';
const PEOPLE = 'https://console.cloud.google.com/apis/library/people.googleapis.com';
const signIn = (client: Record<string, string>) => api.json<{ address: string }>('/api/google', { json: client });

export function Google() {
  const { now, load, send } = useServer<GoogleSettings>('/api/google');
  const remove = async () => {
    try {
      await send({ method: 'DELETE' });
      toast(now && now.connected ? 'Disconnected' : 'Removed');
    } catch (error) {
      fail(error);
      load();
    }
    // The server can forget the account even if Google did not answer.
    forgetContacts();
    void askForAppointments();
  };
  return (
    <ServerPart title="Google" value={now} retry={load} now={({ connected, hasClient }) => connected ? 'On' : hasClient ? 'Client saved' : 'Off'}>
      {(google) => <Setup google={google} remove={remove} />}
    </ServerPart>
  );
}

function Setup({ google, remove }: { google: GoogleSettings; remove: () => Promise<void> }) {
  const { back, connected, hasClient, problem, may } = google;
  const [changing, change] = useState(false);
  const changeButton = useRef<HTMLButtonElement>(null);
  const cancel = () => {
    change(false);
    requestAnimationFrame(() => changeButton.current?.focus());
  };
  const [confirm, ask] = useState(false);
  const { busy, error, attempt } = useAttempt();
  const here = !connected || connected === back;
  const secure = /^https:|^http:\/\/localhost[:/]/.test(back);
  const canSignIn = !isNative && secure && here;
  const again = () => void attempt(async () => { location.href = (await signIn({})).address; });
  const forget = () => {
    ask(false);
    void attempt(remove);
  };
  if (canSignIn && (!hasClient || changing)) {
    return <NewClient back={back} events={!!may} problem={problem} close={changing ? cancel : null} />;
  }
  return (
    <>
      {isNative ? <p>To {connected ? 'sign in again' : 'connect'}, open Swanflowy in a browser.</p>
        : !here ? <p>You connected at {new URL(connected).origin}. To sign in again, open Swanflowy there.</p>
        : !secure ? <p>To connect, open Swanflowy at an address that begins with https. Google also accepts http on localhost.</p> : null}
      {connected ? <Access {...google} /> : hasClient && canSignIn && <p>Your server has the client. Sign in again to finish connecting.</p>}
      {problem && <p className="error" role="alert">{problem.includes('People API is off') ? <>
        The People API is off for your project at Google. <a href={PEOPLE} target="_blank" rel="noreferrer">Turn it on</a>,
        wait a few minutes and sign in again.
      </> : problem}</p>}
      {canSignIn && may && <Permissions />}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="buttons google-actions">
        {canSignIn && <>
          <button className="primary" disabled={busy} onClick={again}>Sign in again</button>
          <button ref={changeButton} disabled={busy} onClick={() => change(true)}>Change client</button>
        </>}
        {connected ? <button disabled={busy} onClick={() => ask(true)}>Disconnect</button>
          : hasClient && canSignIn && <button disabled={busy} onClick={forget}>Remove what is saved</button>}
      </div>
      {confirm && <Veil close={() => ask(false)}>
        <div role="dialog" className="dialog ask stack" aria-labelledby="disconnect-google" aria-describedby="disconnect-effect">
          <h2 id="disconnect-google">Disconnect Google?</h2>
          <p id="disconnect-effect">This removes the saved client and contacts from Swanflowy. Google may also disconnect other apps in the same project. Your original contacts stay at Google.</p>
          <div className="buttons">
            <button autoFocus onClick={() => ask(false)}>Cancel</button>
            <button className="danger" onClick={forget}>Disconnect</button>
          </div>
        </div>
      </Veil>}
    </>
  );
}

function Access({ count, read, may }: GoogleSettings) {
  return <>
    <h4>Contacts</h4>
    {may && !may.includes('contacts') ? <p>Your contacts are off. To use them, enable the <a href={PEOPLE} target="_blank" rel="noreferrer">People API</a> and sign in again.</p> : <>
      <p>{read === null ? 'Access granted. No contacts read since the server started.'
        : <>{count} {count === 1 ? 'contact' : 'contacts'}, read {describeMoment(read)}.</>}</p>
      <p>Mention somebody with <code>@</code> and part of their name. Birthdays appear on <i>Today</i> and in <i>To-dos</i>.</p>
    </>}
    {may && <>
      <h4>Calendar events</h4>
      {may.includes('events') ? <p>Permission granted. Choose <i>Add to Google Calendar…</i> in a bullet’s menu.</p>
        : <p>Adding to your calendar is off. To add events, enable the <a href={CALENDAR_API} target="_blank" rel="noreferrer">Google Calendar API</a> and sign in again.</p>}
      <p>To see a calendar here, subscribe to its feed under <i>Calendars</i>.</p>
    </>}
  </>;
}

function Permissions() {
  return <p>Choose all the permissions you want to keep. You can select contacts alone.
    Calendar access lets apps see, edit and delete events in calendars you own.
    Swanflowy only adds events you choose or updates one you retry.</p>;
}

function NewClient({ back, events, problem, close }: { back: string; events: boolean; problem?: string; close: (() => void) | null }) {
  const id = useRef<HTMLInputElement>(null);
  const secret = useRef<HTMLInputElement>(null);
  const choice = useRef(0);
  const [notice, setNotice] = useState<{ error?: string; ready?: boolean }>({});
  const clearNotice = () => { choice.current++; setNotice({}); };
  useEffect(() => {
    // A browser can keep the whole page alive for Back.
    const clear = () => { id.current?.form?.reset(); clearNotice(); };
    addEventListener('pagehide', clear);
    return () => removeEventListener('pagehide', clear);
  }, []);
  const choose = () => chooseFiles(async ([file]) => {
    if (!file) return;
    const selected = ++choice.current;
    // Never leave an earlier file ready to submit if a replacement fails.
    if (notice.ready) id.current?.form?.reset();
    const text = file.size <= 64 * 1024 ? await file.text().catch(() => null) : null;
    // A later selection, typing, or closing the panel wins over a slow file.
    if (choice.current !== selected || !id.current || !secret.current) return;
    if (text === null) return setNotice({ error: 'Could not read this file. Choose the small JSON file from Google or enter both fields.' });
    try {
      const client = googleClient(text, back);
      id.current.value = client.id;
      secret.current.value = client.secret;
      setNotice({ ready: true });
    } catch (error) {
      setNotice({ error: (error as Error).message });
    }
  }, { accept: '.json,application/json', multiple: false });
  const submit = async (typed: Record<string, string>) => {
    clearNotice();
    const { address } = await signIn(typed);
    if (!id.current) return;
    id.current.form?.reset();
    location.href = address;
  };
  return <>
    {problem && <p className="error" role="alert">{problem}</p>}
    <p><a href={CLIENT} target="_blank" rel="noreferrer">Create a client at Google</a> for a <i>Web application</i>.
      Use a separate project for Swanflowy. Disconnecting can also revoke access for other apps in that project.</p>
    <p>Copy this address into <i>Authorized redirect URIs</i>.</p>
    <Copy label="Redirect URI" text={back} />
    <p>In that project, enable the <a href={PEOPLE} target="_blank" rel="noreferrer">People API</a> for contacts and birthdays.{events &&
      <> To add events, enable the <a href={CALENDAR_API} target="_blank" rel="noreferrer">Google Calendar API</a>. To read a feed, use <i>Calendars</i>.</>}</p>
    <AskForm label="Sign in with Google" send={submit} close={close}>
      <button type="button" className="google-file" autoFocus={!!close} onClick={choose}>Choose Google client file</button>
      {notice.error ? <p className="error" role="alert">{notice.error}</p>
        : <p role="status">{notice.ready ? 'Both fields filled from the file.' : 'Use the JSON download or type both fields.'} Only these fields go to your server at sign-in.</p>}
      <label>Client ID<input ref={id} name="id" required autoComplete="off" spellCheck={false} onInput={clearNotice} /></label>
      <label>Client secret<input ref={secret} name="secret" type="password" required autoComplete="off" onInput={clearNotice} /></label>
      {events && <Permissions />}
    </AskForm>
  </>;
}
