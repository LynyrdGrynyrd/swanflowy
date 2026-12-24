import { useState } from 'react';
import { describeMoment, MIN_PASSWORD, type PasskeyInvite, type PasskeyList } from '@swanflowy/core';
import { deviceName, isNative } from '../data/api.ts';
import { api } from '../data/engine.ts';
import { canPasskey, makePasskey, signWithPasskey } from '../passkey.ts';
import { fail, toast } from '../ui.ts';
import { Secret } from './Connect.tsx';
import { NoAnswer, Part, useAttempt, useServer, type OnServer } from './Part.tsx';

/** Has a passkey say that it is the owner, in place of the password. */
async function confirmWithPasskey() {
  if (!canPasskey) throw new Error('This needs a passkey. Do it in your browser, at the address where you made one.');
  return signWithPasskey(await api.json<{ challenge: string }>('/api/passkeys/challenge'));
}

/** The password and the passkeys. */
export function SigningIn() {
  const { now, send } = useServer<PasskeyList>('/api/passkeys');
  const [form, open] = useState<'passkey' | 'password' | null>(null);
  // A server before version 0.14 has only the password.
  const { passkeys, only } = now || { passkeys: [], only: false };
  const isHere = passkeys.some((p) => p.address === location.origin);
  const hasWorked = passkeys.some((p) => p.seen);
  const allowOnly = async (only: boolean) => {
    await send({ json: { only, passkey: await confirmWithPasskey() } }, '/api/passkeys/only');
    toast(only ? 'Only passkeys are allowed from now on' : 'The password is allowed again');
  };
  const close = () => open(null);
  return (
    <Part title="Signing in" now={now === undefined || now === null ? null : only ? 'Only passkeys' : passkeys.length ? 'Password or passkey' : 'Password'}>
      {() => (now === undefined || now === null ? <NoAnswer now={now} /> : (
        <>
          {now && <p>A passkey signs you in with your fingerprint, your face or a PIN, in place of the password. There is nothing to guess, and no other website can trick you out of it. Each one belongs to the address where you made it.</p>}
          {passkeys.map((p) => (
            <div className="entry" key={p.id}>
              <div className="what">
                <span>{p.name}</span>
                <small>{p.address.replace('https://', '')}  ·  {p.seen ? `last used ${describeMoment(p.seen, false)}` : 'not used yet'}</small>
              </div>
              <button onClick={() => void send({ method: 'DELETE' }, `/api/passkeys/${p.id}`).then(() => toast(`${p.name} can’t sign in any more`), fail)}>Remove</button>
            </div>
          ))}
          {now && !canPasskey && <p>{isNative ? `To add one, open ${api.url.replace('https://', '')} in your browser.` : 'To add one, open Swanflowy at an https address with a name, not a number.'}</p>}
          {form === 'passkey' ? <NewPasskey only={only} send={send} close={close} /> : form === 'password' ? <NewPassword only={only} hasPasskeys={passkeys.length > 0} close={close} /> : (
            <div className="buttons">
              {now && canPasskey && (!only || isHere) && <button onClick={() => open('passkey')}>Add a passkey</button>}
              <button onClick={() => open('password')}>Change password</button>
            </div>
          )}
          {passkeys.length > 0 && (
            <>
              <label className="switch"><input type="checkbox" checked={only} disabled={!isHere || !canPasskey || !hasWorked} onChange={(e) => void allowOnly(e.target.checked).catch(fail)} />Only allow passkeys</label>
              <p>{hasWorked ? 'Then nobody gets in with the password, whoever knows it. Devices that are signed in stay so.' : 'You can turn this on after you signed in with a passkey once.'}{!isHere && hasWorked && ' Change this at an address that has a passkey.'}</p>
            </>
          )}
        </>
      ))}
    </Part>
  );
}

function NewPasskey({ only, send, close }: { only: boolean; send: OnServer<PasskeyList>['send']; close: () => void }) {
  const { busy, error, attempt } = useAttempt();
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    void attempt(async () => {
      const invite = await api.json<PasskeyInvite>('/api/passkeys/new', { json: only ? { passkey: await confirmWithPasskey() } : { password: data.get('password') } });
      await send({ json: { name: data.get('name'), passkey: await makePasskey(invite) } });
      toast('Next time, sign in with your passkey');
      close();
    });
  };
  return (
    <form className="stack banner" onSubmit={submit}>
      <label>Name, to tell them apart<input name="name" required maxLength={60} defaultValue={deviceName()} /></label>
      {only ? <p>First show one that you have, then make the new one.</p> : <label>Your password<Secret name="password" autoComplete="current-password" required autoFocus /></label>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="buttons"><button className="primary" disabled={busy}>Add</button><button type="button" onClick={close}>Cancel</button></div>
    </form>
  );
}

function NewPassword({ only, hasPasskeys, close }: { only: boolean; hasPasskeys: boolean; close: () => void }) {
  const { busy, error, attempt } = useAttempt();
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    void attempt(async () => {
      const proof = only ? { passkey: await confirmWithPasskey() } : { current: data.get('current') };
      const agentsToo = data.get('agents') !== null;
      await api.send('/api/password', { json: { ...proof, password: data.get('password'), keepAgents: !agentsToo } });
      toast(`Password changed. Other devices ${agentsToo ? 'and agents have to connect' : 'have to sign in'} again.`);
      close();
    });
  };
  return (
    <form className="stack banner" onSubmit={submit}>
      {!only && <label>Current password<Secret name="current" autoComplete="current-password" required autoFocus /></label>}
      <label>New password<Secret name="password" autoComplete="new-password" minLength={MIN_PASSWORD} required autoFocus={only} /></label>
      <label className="tick"><input name="agents" type="checkbox" defaultChecked />Disconnect all agents too</label>
      {hasPasskeys && <p>Your passkeys go on working.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="buttons"><button className="primary" disabled={busy}>Change password</button><button type="button" onClick={close}>Cancel</button></div>
    </form>
  );
}
