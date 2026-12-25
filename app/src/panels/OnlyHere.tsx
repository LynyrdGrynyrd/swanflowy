import { useState, useSyncExternalStore } from 'react';
import { DAY, describeMoment } from '@swanflowy/core';
import { saveCopy } from '../data/copy.ts';
import { outline, sync } from '../data/engine.ts';
import { useStore } from '../store.ts';
import { fail, save, saved, toast } from '../ui.ts';

const WEEK = 7 * DAY;
/** With less than this there is not much to lose yet. */
const ENOUGH = 20;

/** When a copy was last saved from this device; 0 when never. */
export const lastCopy = () => Number(saved('copied'));

/** Saves a copy. `busy` is what to say meanwhile. */
export function useCopy(): { busy: string; copy: () => Promise<boolean> } {
  const [busy, setBusy] = useState('');
  const copy = async () => {
    setBusy('Reading…');
    try {
      const { saved: done, missing } = await saveCopy(setBusy);
      if (done) {
        save('copied', String(Date.now()));
        toast(missing ? `Saved a copy without ${missing} ${missing === 1 ? 'file, which is' : 'files, which are'} damaged or not on this device` : 'Saved a copy of everything');
      }
      return done;
    } catch (error) {
      fail(error);
      return false;
    } finally {
      setBusy('');
    }
  };
  return { busy, copy };
}

/** A phone without a server has the only copy of what is written on it. Once a week, ask for one somewhere else. */
export function OnlyHere() {
  const alone = useStore(sync, (s) => s.state === 'local');
  const enough = useSyncExternalStore(outline.subscribe, () => outline.size >= ENOUGH);
  const [later, setLater] = useState(() => Number(saved('copyLater')));
  const { busy, copy } = useCopy();
  const last = lastCopy();
  if (!alone || !enough || Date.now() - Math.max(last, later) < WEEK) return null;
  const wait = () => {
    save('copyLater', String(Date.now()));
    setLater(Date.now());
  };
  return (
    <div className="banner" role="status">
      <p>
        <b>What you write is only on this phone.</b>{' '}
        {last ? `Your last copy is from ${describeMoment(last, false)}.` : 'When it is lost, so is everything in here.'}{' '}
        Save a copy somewhere else, such as Google Drive.
      </p>
      <div className="buttons">
        <button className="primary" disabled={busy !== ''} onClick={() => void copy()}>{busy || 'Save a copy'}</button>
        <button onClick={wait}>Ask me next week</button>
      </div>
    </div>
  );
}
