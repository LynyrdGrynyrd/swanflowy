import { useState, useSyncExternalStore } from 'react';
import { DAY, describeMoment } from '@swanflowy/core';
import { saveCopy } from '../data/copy.ts';
import { outline, sync } from '../data/engine.ts';
import { createStore, useStore } from '../store.ts';
import { fail, save, saved, toast, ui } from '../ui.ts';

const WEEK = 7 * DAY;
/** With less than this there is not much to lose yet. */
const ENOUGH = 20;
const SAVED = crypto.subtle ? 'Saved a copy of everything' : 'Saved a copy. Use https to check the files.';

/** Older versions recorded the date even when files were missing. Keep the count but not the names between visits. */
const copied = Number(saved('copied'));
export const copies = createStore({
  last: copied, complete: copied === Number(saved('lastComplete')), missing: Number(saved('copyMissing')), busy: '', names: [] as string[],
});

async function copy() {
  if (copies.get().busy) return;
  if (ui.get().toast?.text === SAVED) ui.set({ toast: null });
  copies.set({ busy: 'Reading…' });
  try {
    const { saved: done, missing } = await saveCopy((busy) => copies.set({ busy }));
    if (!done) return;
    save('copyMissing', String(missing.length));
    if (!missing.length) {
      const last = Date.now();
      save('copied', String(last));
      if (crypto.subtle) save('lastComplete', String(last));
      copies.set({ last, complete: !!crypto.subtle });
      toast(SAVED);
    }
    copies.set({ missing: missing.length, names: missing });
  } catch (error) {
    fail(error);
  } finally {
    copies.set({ busy: '' });
  }
}

export function SaveCopy({ children }: { children?: React.ReactNode }) {
  const { busy, missing, names, last, complete } = useStore(copies, (s) => s);
  const local = useStore(sync, (s) => s.state === 'local');
  return (
    <>
      {missing > 0 && (
        <p className="error" role="alert" style={{ overflowWrap: 'anywhere' }}>
          <b>Saved with {missing} {missing === 1 ? 'file' : 'files'} missing.</b>{' '}
          {names.length > 0 && `${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}. `}
          {!last ? 'No complete copy yet.' : complete ? `Last complete copy: ${describeMoment(last, false)}.` : `Earlier copy: ${describeMoment(last, false)}. It may be incomplete.`}{' '}
          {local ? 'Bring the files back from another copy, then try again.' : 'Reconnect or bring the files back from another copy, then try again.'}
        </p>
      )}
      <div className="buttons">
        <button className="primary" disabled={busy !== ''} onClick={() => void copy()}>{busy || (missing ? 'Try again' : 'Save a copy')}</button>
        {children}
      </div>
    </>
  );
}

/** A phone without a server has the only copy of what is written on it. Once a week, ask for one somewhere else. */
export function OnlyHere() {
  const alone = useStore(sync, (s) => s.state === 'local');
  const enough = useSyncExternalStore(outline.subscribe, () => outline.size >= ENOUGH);
  const [later, setLater] = useState(() => Number(saved('copyLater')));
  const { last, missing } = useStore(copies, (s) => s);
  if (!alone || !enough || Date.now() - Math.max(last, later) < WEEK) return null;
  const wait = () => {
    save('copyLater', String(Date.now()));
    setLater(Date.now());
  };
  return (
    <div className="banner" role="status">
      <p>
        <b>What you write is only on this phone.</b>{' '}
        {!missing && <>{last ? `Your last copy is from ${describeMoment(last, false)}.` : 'When it is lost, so is everything in here.'} Save a copy somewhere else, such as Google Drive.</>}
      </p>
      <SaveCopy><button onClick={wait}>Ask me next week</button></SaveCopy>
    </div>
  );
}
