import { describeMoment, type GoogleSettings } from '@swanflowy/core';
import { askForAppointments, forgetContacts } from '../appointments.ts';
import { isNative } from '../data/api.ts';
import { api } from '../data/engine.ts';
import { fail, toast } from '../ui.ts';
import { Copy } from './Agents.tsx';
import { CALENDAR_API } from './NewEvent.tsx';
import { AskForm, ServerPart, useAttempt, useServer } from './Part.tsx';

const CLIENT = 'https://console.cloud.google.com/auth/overview/personal';
const PEOPLE = 'https://console.cloud.google.com/apis/library/people.googleapis.com';

/** Goes on at Google, which sends the owner back to the server. */
const signIn = async (client: Record<string, string>) => {
  location.href = (await api.json<{ address: string }>('/api/google', { json: client })).address;
};

/** After disconnecting. What the server has now is only known when it answers. */
function forget() {
  forgetContacts();
  void askForAppointments();
}

/** Who the owner knows, from their address book at Google, and events for their calendar there. A server before version 0.22 has no such thing, and then neither has this page. */
export function Google() {
  const { now, load, send } = useServer<GoogleSettings>('/api/google');
  const remove = (done: string) => void send({ method: 'DELETE' }).then(() => toast(done), (error) => {
    fail(error);
    load();
  }).then(forget);
  return (
    <ServerPart title="Google" value={now} now={({ connected }) => (connected ? 'On' : 'Off')}>
      {(google) => (
        <>
          <p>Mention somebody from your Google contacts: type <code>@</code> and a part of the name. Click the mention for their phone number, email and birthday. Birthdays are also on <i>Today</i> and in <i>Upcoming</i>.</p>
          {google.may && <p>To put a bullet into your calendar, choose <i>Add to Google Calendar…</i> in its menu. Nothing else is changed at Google.</p>}
          {google.connected ? <Connected {...google} connected={google.connected} disconnect={() => remove('Disconnected')} />
            : isNative ? <p>To connect, open Swanflowy in a browser.</p>
            : !/^https:|^http:\/\/localhost[:/]/.test(google.back) ? <p>To connect, open Swanflowy at an address that begins with https. Google does not send you back to another one.</p>
            : <Connect {...google} remove={() => remove('Removed')} />}
        </>
      )}
    </ServerPart>
  );
}

function Connect({ back, hasClient, problem, may, remove }: GoogleSettings & { remove: () => void }) {
  const kept = { required: !hasClient, placeholder: hasClient ? 'Saved on your server' : undefined };
  return (
    <>
      {problem && <p className="error">{problem}.</p>}
      <p>This needs a client of your own at Google, once. It is free, and only works with your account.</p>
      <ol>
        <li><a href={CLIENT} target="_blank" rel="noreferrer">Make a client at Google</a>, in a new project that is only for this. Choose <i>Web application</i>, and enter this as the authorized redirect URI:<Copy label="Redirect URI" text={back} /></li>
        <li>Turn on the <a href={PEOPLE} target="_blank" rel="noreferrer">People API</a>{may && <> and the <a href={CALENDAR_API} target="_blank" rel="noreferrer">Google Calendar API</a></>} for the same project.</li>
        <li>Copy the client ID and the client secret to here.</li>
      </ol>
      <AskForm label="Sign in with Google" send={signIn} close={null}>
        <label>Client ID<input name="id" autoComplete="off" spellCheck={false} {...kept} /></label>
        <label>Client secret<input name="secret" type="password" autoComplete="off" {...kept} /></label>
        <p>Your server keeps the key to itself. Agents see neither the key nor your contacts, only the names that you write.</p>
      </AskForm>
      {hasClient && <div className="buttons"><button onClick={remove}>Remove what is saved</button></div>}
    </>
  );
}

function Connected({ back, connected, count, read, problem, may, disconnect }: GoogleSettings & { connected: string; disconnect: () => void }) {
  const { busy, error, attempt } = useAttempt();
  const allow = `To turn that on, sign in again${isNative ? ' in a browser' : ''}, and allow it at Google.`;
  return (
    <>
      {read !== null && <p>{count} {count === 1 ? 'contact' : 'contacts'}, read {describeMoment(read)}.</p>}
      {may && !may.includes('contacts') && <p>Your contacts are off. {allow}</p>}
      {may && !may.includes('events') && <p>Adding to your calendar is off. {allow}</p>}
      {problem && <p className="error">Last time: {problem}{problem.includes('People API') && <>. <a href={PEOPLE} target="_blank" rel="noreferrer">Turn it on</a></>}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {back !== connected && !isNative && <p>You connected at {new URL(connected).origin}. To sign in again, open Swanflowy there.</p>}
      <p>Disconnecting also ends what else uses the same project at Google.</p>
      <div className="buttons">
        {back === connected && !isNative && <button disabled={busy} onClick={() => void attempt(() => signIn({}))}>Sign in again</button>}
        <button onClick={disconnect}>Disconnect</button>
      </div>
    </>
  );
}
