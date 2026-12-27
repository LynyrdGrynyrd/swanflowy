import { useState, useSyncExternalStore } from 'react';
import { DAY, describeMoment } from '@swanflowy/core';
import { isNative } from '../data/api.ts';
import { saveCopy } from '../data/copy.ts';
import { outline, sync } from '../data/engine.ts';
import { createStore, useStore } from '../store.ts';
import { fail, save, saved, toast, ui } from '../ui.ts';

const WEEK = 7 * DAY;
/** Ask right away at this many bullets. Smaller outlines get a week from the oldest saved bullet. */
const ENOUGH = 20;
// A download link cannot tell us whether the browser kept the file.
const SAVED = isNative
  ? crypto.subtle ? 'Saved a copy of everything' : 'Saved a copy. Use https to check the files.'
  : 'Copy prepared. Check your downloads.' + (crypto.subtle ? '' : ' Use https to check the files.');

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
      const complete = isNative && !!crypto.subtle;
      if (complete) save('lastComplete', String(last));
      copies.set({ last, complete });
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
          <b>{isNative ? 'Saved' : 'Copy prepared'} with {missing} {missing === 1 ? 'file' : 'files'} missing.</b>{' '}
          {names.length > 0 && `${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}. `}
          {!last ? 'No complete copy yet.'
            : !isNative ? `Earlier copy prepared ${describeMoment(last, false)}. Check your downloads.`
            : complete ? `Last complete copy: ${describeMoment(last, false)}.`
            : `Earlier copy: ${describeMoment(last, false)}. It may be incomplete.`}{' '}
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

/** Once a week, remind people without a server to keep a copy off the phone. */
export function OnlyHere() {
  const alone = useStore(sync, (s) => s.state === 'local');
  const first = useSyncExternalStore(outline.subscribe, () => {
    if (!alone || outline.size >= ENOUGH) return 0;
    return Math.min(...outline.all().map((n) => n.created));
  });
  const [later, setLater] = useState(() => Number(saved('copyLater')));
  const { last, missing } = useStore(copies, (s) => s);
  if (!alone || Date.now() - Math.max(first, last, later) < WEEK) return null;
  const wait = () => {
    save('copyLater', String(Date.now()));
    setLater(Date.now());
  };
  return (
    <div className="banner" role="status">
      <p>
        <b>Your changes stay on this phone.</b>{' '}
        {!missing && (
          <>
            {last ? `Your last copy is from ${describeMoment(last, false)}. ` : ''}
            Save a copy somewhere private off this phone. To restore it, open Settings → Bring things over.
          </>
        )}
      </p>
      <SaveCopy><button onClick={wait}>Ask me next week</button></SaveCopy>
    </div>
  );
}
