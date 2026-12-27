import { useEffect, useState, useSyncExternalStore } from 'react';
import { DAY, describeDate, formatDate, PRIVATE } from '@swanflowy/core';
import { checkMissingFiles } from '../data/copy.ts';
import { connected, onSynced, outline, sync, syncNow, usePendingCount } from '../data/engine.ts';
import { useStore } from '../store.ts';
import { fail, save, saved, toast } from '../ui.ts';

const LONG = 2 * DAY;

onSynced(() => save('synced', String(Date.now())));

/**
 * For an hour in a train, the small cloud at the top is enough. After two days without the server, nobody would notice
 * that nothing gets to the other devices and into the backups any more. Looks again when `day` changes.
 */
export function NotSynced({ day }: { day: string }) {
  const { state, message } = useStore(sync, (s) => s);
  const waiting = usePendingCount();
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

/** A restored reference has no upload to retry until the bytes are found. */
export function MissingFiles() {
  const refs = useStore(sync, (s) => s.missingAfterRestore);
  const remembered = useStore(sync, (s) => s.restoreWarningSaved);
  const [busy, setBusy] = useState(false);
  // A move to Private or the trash must hide the name on every page right away.
  useSyncExternalStore(outline.subscribe, () => refs.size && outline.treeVersion);
  if (!refs.size) return null;
  const names = [...refs].map(([hash, id]) => {
    if (outline.isDeleted(id)) return 'File in the trash';
    if (outline.isInside(id, PRIVATE)) return 'File in Private';
    return outline.get(id)?.files.find((f) => f.hash === hash)?.name ?? 'Removed file';
  });
  const check = async () => {
    setBusy(true);
    try {
      await checkMissingFiles();
      toast(sync.get().missingAfterRestore.size ? 'Some files are still missing.' : 'No files left to recover.');
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="banner" role="alert" style={{ overflowWrap: 'anywhere' }}>
      <p>
        <b>{names.length} {names.length === 1 ? 'file' : 'files'} still missing after restore.</b>{' '}
        {names.slice(0, 3).join(', ')}{names.length > 3 && '…'}
      </p>
      {names.length > 3 && <details><summary>All missing files</summary><ul>{names.map((name, i) => <li key={i}>{name}</li>)}</ul></details>}
      <p>
        In Settings → Bring things over, choose a copy with the files.
        {connected() && ' If you restored them elsewhere, check again to read the files from your server.'}
      </p>
      {!remembered && <p>Keep this page open. This device couldn’t save the warning.</p>}
      <div className="buttons">
        <button disabled={busy} onClick={() => void check()}>{busy ? 'Checking…' : 'Check files again'}</button>
      </div>
    </div>
  );
}
