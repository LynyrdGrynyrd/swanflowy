import { useEffect, useState } from 'react';
import { describeMoment, type PasskeyInvite, type PasskeyList } from '@swanflowy/core';
import { deviceName, isNative, messageOf } from '../data/api.ts';
import { api } from '../data/engine.ts';
import { canPasskey, makePasskey, signWithPasskey } from '../passkey.ts';
import { createStore, useStore } from '../store.ts';
import { fail, toast } from '../ui.ts';
import { Secret } from './Connect.tsx';
import { Part } from './Part.tsx';

const store = createStore<{ now: PasskeyList | null }>({ now: null });

/** What `Passkeys` below found, or null. */
export const usePasskeys = () => useStore(store, (s) => s.now);

/** Has a passkey say that it is the owner, in place of the password. */
export async function confirmWithPasskey() {
  if (!canPasskey) throw new Error('This needs a passkey. Do it in your browser, at the address where you made one.');
  return signWithPasskey(await api.json<{ challenge: string }>('/api/passkeys/challenge'));
}

/** An older server has no such thing, and then neither has this page. */
export function Passkeys() {
  const list = usePasskeys();
  const [adding, setAdding] = useState(false);
  useEffect(() => void api.json<PasskeyList>('/api/passkeys').then((now) => store.set({ now }), () => store.set({ now: null })), []);
  if (!list) return null;
  const { passkeys, only } = list;
  const send = (path: string, init: Parameters<typeof api.send>[1]) => api.json<PasskeyList>(path, init).then((now) => store.set({ now }));
  const isHere = passkeys.some((p) => p.address === location.origin);
  const allowOnly = async (only: boolean) => {
    await send('/api/passkeys/only', { json: { only, passkey: await confirmWithPasskey() } });
    toast(only ? 'Only passkeys are allowed from now on' : 'The password is allowed again');
  };
  return (
    <Part title="Passkeys" now={only ? 'Nothing else allowed' : passkeys.length || 'None'}>
      {() => (
        <>
          <p>A passkey signs you in with your fingerprint, your face or a PIN, in place of the password. There is nothing to guess, and no other website can trick you out of it. Each one belongs to the address where you made it.</p>
          {passkeys.map((p) => (
            <div className="entry" key={p.id}>
              <div className="what">
                <span>{p.name}</span>
                <small>{p.address.replace('https://', '')}  ·  {p.seen ? `last used ${describeMoment(p.seen, false)}` : 'not used yet'}</small>
              </div>
              <button onClick={() => void send(`/api/passkeys/${p.id}`, { method: 'DELETE' }).then(() => toast(`${p.name} can’t sign in any more`), fail)}>Remove</button>
            </div>
          ))}
          {!canPasskey ? (
            <p>{isNative ? `To add one, open ${api.url.replace('https://', '')} in your browser.` : 'To add one, open Swanflowy at an https address with a name, not a number.'}</p>
          ) : adding ? <NewPasskey only={only} close={() => setAdding(false)} /> : (!only || isHere) && (
            <div className="buttons"><button onClick={() => setAdding(true)}>Add a passkey</button></div>
          )}
          {passkeys.length > 0 && (
            <>
              <label className="switch"><input type="checkbox" checked={only} disabled={!isHere || !canPasskey || !passkeys.some((p) => p.seen)} onChange={(e) => void allowOnly(e.target.checked).catch(fail)} />Only allow passkeys</label>
              <p>{passkeys.some((p) => p.seen) ? 'Then nobody gets in with the password, whoever knows it. Devices that are signed in stay so.' : 'You can turn this on after you signed in with a passkey once.'}{!isHere && passkeys.some((p) => p.seen) && ' Change this at an address that has a passkey.'}</p>
            </>
          )}
        </>
      )}
    </Part>
  );
}

function NewPasskey({ only, close }: { only: boolean; close: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    try {
      const invite = await api.json<PasskeyInvite>('/api/passkeys/new', { json: only ? { passkey: await confirmWithPasskey() } : { password: data.get('password') } });
      const now = await api.json<PasskeyList>('/api/passkeys', { json: { name: data.get('name'), passkey: await makePasskey(invite) } });
      store.set({ now });
      toast('Next time, sign in with your passkey');
      close();
    } catch (x) {
      setError(messageOf(x));
      setBusy(false);
    }
  };
  return (
    <form className="stack banner" onSubmit={(e) => void submit(e)}>
      <label>Name, to tell them apart<input name="name" required maxLength={60} defaultValue={deviceName()} /></label>
      {only ? <p>First show one that you have, then make the new one.</p> : <label>Your password<Secret name="password" autoComplete="current-password" required autoFocus /></label>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="buttons"><button className="primary" disabled={busy}>Add</button><button type="button" onClick={close}>Cancel</button></div>
    </form>
  );
}
