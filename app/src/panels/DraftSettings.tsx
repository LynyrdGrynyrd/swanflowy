import { useEffect, useRef, useState } from 'react';
import { describeMoment } from '@swanflowy/core';
import { forms, isForm, type Draft } from '../data/drafts.ts';
import { localDrafts } from '../data/engine.ts';
import { nameOf } from '../outline/names.ts';
import { useStore } from '../store.ts';
import { fail } from '../ui.ts';
import { Part } from './Part.tsx';

export function SavedDrafts() {
  return <Part title="Read saved drafts">{() => <Copies />}</Part>;
}

function Copies() {
  const session = useStore(localDrafts.state, (s) => s.session);
  const action = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [items, setItems] = useState<Draft[]>();
  useEffect(() => {
    setSure(false);
    setItems(undefined);
    if (!session) return;
    let live = true;
    const refresh = () => void localDrafts.available().then((items) => { if (live) setItems(items); }, fail);
    refresh();
    addEventListener('focus', refresh);
    return () => {
      live = false;
      removeEventListener('focus', refresh);
    };
  }, [session]);
  const clear = async () => {
    action.current?.focus();
    setBusy(true);
    try {
      await localDrafts.clear();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <p>Unfinished entries are saved on this device. Reopen the same box to continue. Choose attachments again after a restart.</p>
      <p id="draft-privacy">Anyone using this app here can read these drafts. They stay out of sync, exports and backups. Signing out removes them.</p>
      {session && items?.map((d) => <div key={d.id} className="draft-copy">
        <small>{isForm(d.key) ? forms[d.key] : d.key.startsWith('tomorrow:') ? 'Three for tomorrow' : 'Quick add'} · {describeMoment(d.at, false)}</small>
        {d.fillUp ? <p>
          {d.fillUp.car ? nameOf(d.fillUp.car) : d.fillUp.name} · {d.fillUp.day || 'No day'} · {d.fillUp.full ? 'Filled up' : 'Not full'}<br />
          Odometer {d.fillUp.odometer || '—'} · Gallons {d.fillUp.gallons || '—'} · Price paid {d.fillUp.cost || '—'}
        </p> : <p>{d.text}</p>}
      </div>)}
      <p id="draft-count" role="status">
        {!session ? 'Couldn’t check for saved drafts.' : items?.length === 0 && 'No saved drafts on this device.'}
      </p>
      {sure && <p role="alert" id="draft-delete">Delete all saved drafts on this device? Open tabs keep their own text. Editing it saves a new draft.</p>}
      <div className="buttons">
        {/* A second press of Enter cancels. Deleting takes a separate move. */}
        <button ref={action} aria-disabled={busy || !items?.length} aria-describedby={items?.length ? 'draft-privacy' : 'draft-count'}
          onClick={() => !busy && items?.length && setSure(!sure)}>
          {sure ? 'Cancel' : 'Delete saved drafts'}
        </button>
        {sure && <button disabled={busy} aria-describedby="draft-delete" onClick={() => void clear()}>Delete drafts</button>}
      </div>
    </>
  );
}
