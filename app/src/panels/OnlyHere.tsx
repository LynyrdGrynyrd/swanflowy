import { useState, useSyncExternalStore } from 'react';
import { DAY, describeMoment } from '@swanflowy/core';
import { isNative } from '../data/api.ts';
import { missingNames } from '../data/missing.ts';
import { outline, sync } from '../data/engine.ts';
import { createStore, useStore } from '../store.ts';
import { fail, save, saved, toast, ui } from '../ui.ts';

const WEEK = 7 * DAY;
/** Ask right away at this many bullets. Smaller outlines get a week from the oldest saved bullet. */
const ENOUGH = 20;
// Neither a download link nor the Android share sheet confirms that the destination kept the file.
const CHECK = isNative ? 'Check the other app for the .zip.' : 'Check your downloads.';
const PREPARED = `Copy prepared. ${CHECK}` + (crypto.subtle ? '' : ' Use https to check the files.');

/** Older versions recorded dates even for incomplete copies. Only use them to time the reminder. */
export const copies = createStore({
  last: Number(saved('copied')), missing: Number(saved('copyMissing')), busy: '', refs: new Map<string, string>(),
});

async function copy() {
  if (copies.get().busy) return;
  if (ui.get().toast?.text === PREPARED) ui.set({ toast: null });
  copies.set({ busy: 'Reading…' });
  try {
    const { saveCopy } = await import('../data/copy.ts');
    const { saved: done, missing } = await saveCopy((busy) => copies.set({ busy }));
    if (!done) return;
    save('copyMissing', String(missing.size));
    if (!missing.size) {
      const last = Date.now();
      save('copied', String(last));
      copies.set({ last });
      toast(PREPARED);
    }
    copies.set({ missing: missing.size, refs: missing });
  } catch (error) {
    fail(error);
  } finally {
    copies.set({ busy: '' });
  }
}

export function SaveCopy({ children }: { children?: React.ReactNode }) {
  const { busy, missing, refs, last } = useStore(copies, (s) => s);
  useSyncExternalStore(outline.subscribe, () => refs.size && outline.treeVersion);
  const names = missingNames(refs);
  const local = useStore(sync, (s) => s.state === 'local');
  return (
    <>
      {missing > 0 && (
        <p className="error" role="alert" style={{ overflowWrap: 'anywhere' }}>
          <b>Copy prepared with {missing} {missing === 1 ? 'file' : 'files'} missing.</b>{' '}
          {names.length > 0 && `${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}. `}
          {last ? `Earlier copy prepared ${describeMoment(last, false)}. It may be incomplete. ${CHECK} ` : 'No earlier copy recorded. '}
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
            {last ? `Last prepared ${describeMoment(last, false)}. ` : ''}
            Save a copy somewhere private off this phone. To restore it, open Settings → Import and restore.
          </>
        )}
      </p>
      <SaveCopy><button onClick={wait}>Ask me next week</button></SaveCopy>
    </div>
  );
}
