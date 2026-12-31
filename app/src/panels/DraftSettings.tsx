import { useEffect, useRef, useState } from 'react';
import { describeMoment } from '@swanflowy/core';
import { forms, isForm, type Draft } from '../data/drafts.ts';
import { localDrafts } from '../data/engine.ts';
import { nameOf } from '../outline/names.ts';
import { useStore } from '../store.ts';
import { fail } from '../ui.ts';
import { Part } from './Part.tsx';

export function DraftRecovery() {
  const on = useStore(localDrafts.state, (s) => !!s.session);
  return <Part title="Draft recovery" now={on ? 'On' : 'Off'}>{() => <Options on={on} />}</Part>;
}

function Options({ on }: { on: boolean }) {
  const action = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [items, setItems] = useState<Draft[]>([]);
  useEffect(() => {
    if (!on) {
      setSure(false);
      setItems([]);
      return;
    }
    let live = true;
    const refresh = () => void localDrafts.available().then((items) => { if (live) setItems(items); }, fail);
    refresh();
    addEventListener('focus', refresh);
    return () => {
      live = false;
      removeEventListener('focus', refresh);
    };
  }, [on, sure]);
  const toggle = async () => {
    if (on) action.current?.focus();
    setBusy(true);
    try {
      await localDrafts.enable(!on);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <p id="draft-storage">Keep unfinished entries from Quick add, Three for tomorrow, New notebook, Moments and Fill-up. Reopen the same box to continue.
        Drafts stay on this device and are left out of backups. Choose attachments again after a restart.</p>
      <p id="draft-privacy">Anyone using this app here can read these drafts. Signing out or turning this off removes the saved drafts.</p>
      {on && items.length > 0 && <details>
        <summary>Read saved drafts ({items.length})</summary>
        {items.map((d) => <div key={d.id} className="draft-copy">
          <small>{isForm(d.key) ? forms[d.key] : d.key.startsWith('tomorrow:') ? 'Three for tomorrow' : 'Quick add'} · {describeMoment(d.at, false)}</small>
          {d.fillUp ? <p>
            {d.fillUp.car ? nameOf(d.fillUp.car) : d.fillUp.name} · {d.fillUp.day || 'No day'} · {d.fillUp.full ? 'Filled up' : 'Not full'}<br />
            Odometer {d.fillUp.odometer || '—'} · Gallons {d.fillUp.gallons || '—'} · Price paid {d.fillUp.cost || '—'}
          </p> : <p>{d.text}</p>}
        </div>)}
      </details>}
      {on && sure && <p role="alert" id="draft-delete">Delete all saved drafts on this device? Open tabs still remember their own text until they close.</p>}
      <div className="buttons">
        {/* A second press of Enter cancels. Deleting takes a separate move. */}
        <button ref={action} aria-disabled={busy} aria-describedby={on ? undefined : 'draft-storage draft-privacy'}
          onClick={() => !busy && (on ? setSure(!sure) : void toggle())}>
          {!on ? 'Keep drafts on this device' : sure ? 'Cancel' : 'Turn off draft recovery'}
        </button>
        {on && sure && <button disabled={busy} aria-describedby="draft-delete" onClick={() => void toggle()}>Delete drafts and turn off</button>}
      </div>
    </>
  );
}
