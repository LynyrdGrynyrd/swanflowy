import { useEffect, useState, useSyncExternalStore } from 'react';
import { DAY, describeDate, formatDate } from '@swanflowy/core';
import { connected, onSynced, outline, sync, syncNow } from '../data/engine.ts';
import { useStore } from '../store.ts';
import { save, saved } from '../ui.ts';

const LONG = 2 * DAY;

onSynced(() => save('synced', String(Date.now())));

/**
 * For an hour in a train, the small cloud at the top is enough. After two days without the server, nobody would notice
 * that nothing gets to the other devices and into the backups any more. Looks again when `day` changes.
 */
export function NotSynced({ day }: { day: string }) {
  const { state, message } = useStore(sync, (s) => s);
  const waiting = useSyncExternalStore(outline.subscribe, () => outline.pendingCount);
  const [late, setLate] = useState<{ since: number; why: string } | null>(null);
  const [hidden, setHidden] = useState('');
  useEffect(() => {
    const since = Number(saved('synced'));
    if (state === 'synced' || !connected()) setLate(null);
    // The message is there once it was tried.
    else if (state !== 'syncing' && message && since && Date.now() - since > LONG) setLate({ since, why: state === 'error' ? message : '' });
  }, [state, message, day]);
  if (!late || hidden === day) return null;
  return (
    <div className="banner" role="status">
      <p>
        <b>Not synced since {describeDate(formatDate(new Date(late.since)))}.</b>{' '}
        {waiting > 0 && `${waiting} edit${waiting > 1 ? 's are' : ' is'} only on this device. `}
        {late.why ? `${late.why}.` : 'Is your server on, and can this device reach it?'}
      </p>
      <div className="buttons">
        <button className="primary" onClick={() => void syncNow()}>Try again</button>
        <button onClick={() => setHidden(day)}>Hide until tomorrow</button>
      </div>
    </div>
  );
}
