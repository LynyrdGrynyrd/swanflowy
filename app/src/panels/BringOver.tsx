import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { fromJournalTable, fromTodoist, insertTrees, isDay, link, NOTES, openList, preparingOutline, remove, searchLink, type Draft, type TodoistData, type Tree } from '@swanflowy/core';
import { go, openBullet } from '../address.ts';
import { bringBack, reviewCopy, type CopyReview } from '../data/copy.ts';
import { api, outline, saveImport } from '../data/engine.ts';
import { chooseFiles } from '../data/files.ts';
import { isLost } from '../focus.ts';
import { readKeep } from '../data/keep.ts';
import { undo } from '../outline/actions.ts';
import { inPieces } from '../pieces.ts';
import { PLACES } from '../places.ts';
import { useStore } from '../store.ts';
import { fail, toast, ui } from '../ui.ts';
import { Veil } from '../Veil.tsx';
import { notesInTrash, RESTORE_NOTES } from './notesDestination.ts';

const count = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

function Review({ plan, cancel, restore }: { plan: CopyReview; cancel: () => void; restore: () => void }) {
  const stale = useSyncExternalStore(outline.subscribe, () => outline.searchVersion) !== plan.version;
  const { bullets, inTrash, fills, damaged, blocked, packed } = plan;
  return (
    <Veil close={cancel}>
      <div role="dialog" className="dialog ask stack" aria-labelledby="review-copy">
        <h2 id="review-copy">Restore this ZIP?</h2>
        {stale ? <p role="alert">The outline changed. Choose the ZIP again to review it.</p> : (
          <>
            <p>{bullets ? `${count(bullets, 'new bullet')}${inTrash === bullets ? ' will go to Trash' : ''}. ` : 'No new bullets. '}
              {inTrash > 0 && inTrash < bullets && `${inTrash.toLocaleString()} will go to Trash. `}
              {count(packed.size, 'file')} in the ZIP.</p>
            {fills > 0 && <p>Missing notes or files will be added to existing days and lists.</p>}
            {damaged > 0 && <p className="error">{count(damaged, 'damaged bullet')} will be left out.</p>}
            {blocked > 0 && <p className="error">{count(blocked, 'bullet')} will be left out because the original list is gone.</p>}
            <p>Existing edits stay as they are. Keep the ZIP until you’ve checked the result.</p>
          </>
        )}
        <div className="buttons">
          <button onClick={cancel}>{stale ? 'Close' : 'Cancel'}</button>
          {!stale && <button className="primary" onClick={restore}>Restore from ZIP</button>}
        </div>
      </div>
    </Veil>
  );
}

// Check again after reading the source. A second device can have deleted Notes meanwhile.
function checkNotes() {
  if (notesInTrash()) throw new Error(RESTORE_NOTES);
}

/** Everything that is imported goes into one new bullet, to sort out from there. */
function put(name: string, trees: Tree[], message: (bullets: number) => string, note?: (id: string) => string) {
  checkNotes();
  const { drafts } = insertTrees(outline, [{ text: name, children: trees }], NOTES, outline.children(NOTES).at(-1) ?? null);
  const root = drafts[0]!;
  if (note && root.t === 'create') root.node.note = note(root.id);
  outline.run([...openList(outline, NOTES), ...drafts]);
  openBullet(root.id);
  toast(message(drafts.length - 1), { label: 'Undo', run: undo }, 12_000);
}

export function BringOver({ hasServer }: { hasServer: boolean }) {
  const [busy, setBusy] = useState('');
  const [plan, setPlan] = useState<CopyReview>();
  const restoreSection = useRef<HTMLDetailsElement>(null);
  const reviewing = useRef(false);
  useLayoutEffect(() => {
    if (plan) reviewing.current = true;
    else if (reviewing.current && !busy) {
      reviewing.current = false;
      if (isLost()) restoreSection.current?.querySelector('button')?.focus();
    }
  }, [plan, busy]);
  const openRestore = useStore(ui, (s) => s.part === 'Import and restore');
  // A missing-file warning can lead here even when Settings is already open.
  useLayoutEffect(() => {
    if (!openRestore || !restoreSection.current) return;
    restoreSection.current.open = true;
    restoreSection.current.querySelector('button')?.focus();
    ui.set({ part: '' });
  }, [openRestore]);
  const [loading, setLoading] = useState<AbortController>();
  useLayoutEffect(() => () => loading?.abort(), [loading]);
  const during = (text: string, work: () => Promise<void>) => {
    setBusy(text);
    void work().catch(fail).finally(() => setBusy(''));
  };
  const cancel = () => {
    loading?.abort();
    setLoading(undefined);
    setBusy('');
  };
  const load = async (file: File) => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(controller);
    setBusy('Reading…');
    let next = 0;
    const progress = (step: string, n: number, total: number) => {
      if (performance.now() < next) return;
      setBusy(`${step} ${n.toLocaleString()} of ${total.toLocaleString()}…`);
      next = performance.now() + 150;
    };
    try {
      checkNotes();
      const text = await file.text();
      if (signal.aborted) return;
      const steps = preparingOutline(outline, `Imported from ${file.name}`, text, (n, total) => progress('Preparing', n, total), NOTES);
      const drafts = await new Promise<Draft[]>((resolve, reject) => {
        const stop = inPieces(steps, resolve, reject);
        signal.addEventListener('abort', () => { stop(); reject(signal.reason); }, { once: true });
      });
      if (!drafts.length) return toast('There are no bullets in that file');
      next = 0;
      checkNotes();
      const opening = openList(outline, NOTES);
      await outline.runImport([...opening, ...drafts], (entries) => saveImport(entries, signal, (n) => {
        // Throwing while IndexedDB queues the writes aborts the whole import.
        checkNotes();
        // Remove Cancel before the transaction is allowed to commit.
        if (n === drafts.length + opening.length) flushSync(() => setBusy('Finishing…'));
        else progress('Saving', Math.max(0, n - opening.length - 1), drafts.length - 1);
      }), 'capture');
      if (signal.aborted) return;
      openBullet(drafts[0]!.id);
      toast(`Imported ${count(drafts.length - 1, 'bullet')}`, { label: 'Undo', run: undo }, 12_000);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof Error && error.name === 'QuotaExceededError') toast('Storage is full. Free up space and import the file again.');
      else if (error instanceof Error && !error.message.trim()) toast('Could not import the file. Please try again.');
      else fail(error);
    } finally {
      if (!signal.aborted) {
        setLoading(undefined);
        setBusy('');
      }
    }
  };
  const keep = async (files: File[]) => {
    checkNotes();
    const { trees, tasks, missing } = await readKeep(files, (n, all) => n % 20 === 0 && setBusy(`Reading ${n} of ${all}…`));
    if (!tasks) return toast('There are no Keep notes in there. Choose the .zip that Google Takeout made.');
    const left = `${missing} ${missing === 1 ? 'file' : 'files'} missing`;
    const help = crypto.subtle ? 'Check the other parts of the export or the originals in Google Keep.' : 'Use https to import attached files.';
    put('Google Keep', trees, () => `Imported ${tasks} ${tasks === 1 ? 'note' : 'notes'}${missing ? '. ' + left : ''}`,
      (id) => missing ? `${left}. ${link('Show affected notes', searchLink('"Missing from Keep"', id))}. ${help}` : '');
  };
  const copy = async (review: CopyReview) => {
    setPlan(undefined);
    const { bullets, inTrash, damaged, blocked, fills } = review;
    const { files, damagedFiles, missing, canUndo } = await bringBack(review, setBusy);
    if (bullets) go(inTrash === bullets ? PLACES.trash.to : PLACES.outline.to);
    const left = [
      inTrash && `${inTrash.toLocaleString()} in Trash`,
      blocked && `${count(blocked, 'bullet')} left in the ZIP because the original list is gone`,
      damaged && `${damaged} damaged ${damaged === 1 ? 'bullet' : 'bullets'} left out`,
      damagedFiles && `${damagedFiles} damaged ${damagedFiles === 1 ? 'file' : 'files'} left out`,
      missing && `${missing} ${missing === 1 ? 'file was' : 'files were'} not in it`,
    ].filter(Boolean);
    const back = [bullets && `${bullets} ${bullets === 1 ? 'bullet' : 'bullets'}`, files && `${files} ${files === 1 ? 'file' : 'files'} of bullets that are here`].filter(Boolean);
    const what = back.length ? `Brought back ${back.join(' and ')}` : fills ? 'Added missing notes or files'
      : left.length ? 'No new bullets or files' : 'All of that copy is here already, or in the trash';
    toast([what, ...left].join('. '), canUndo ? { label: 'Undo', run: undo } : undefined, 12_000);
  };
  const journal = async (file: File) => {
    const { drafts, days, skipped } = fromJournalTable(outline, await file.text());
    const left = skipped ? `. ${skipped} ${skipped === 1 ? 'line has' : 'lines have'} no date like 2026-12-31` : '';
    if (!drafts.length) return toast(`There is nothing new in that file${left}`);
    outline.run(drafts);
    go(PLACES.journal.to);
    const takeBack = () => {
      undo();
      // That leaves the days themselves, because another device may have written in them.
      const made = drafts.flatMap((d) => (d.t === 'create' && isDay(d.id) ? [d.id] : []));
      outline.run(remove(outline, made.filter((day) => !outline.get(day)?.note && !outline.children(day).length)));
    };
    toast(`Imported ${days} ${days === 1 ? 'day' : 'days'}${left}`, { label: 'Undo', run: takeBack }, 12_000);
  };
  const todoist = async (token: FormDataEntryValue | null) => {
    checkNotes();
    const data = await api.json<TodoistData>('/api/import/todoist', { json: { token }, timeout: 130_000 });
    const { trees, tasks, unread } = fromTodoist(data);
    put('Todoist', trees, () => `Imported ${tasks} ${tasks === 1 ? 'task' : 'tasks'}${unread ? `. For ${unread} that repeat, set how yourself: search “Repeats:”` : ''}`);
  };
  return (
    <div className="transfer">
      {plan && <Review plan={plan} cancel={() => setPlan(undefined)} restore={() => during('Restoring…', () => copy(plan))} />}
      <p>Choose a source. Importing leaves the original data in place.</p>
      <details name="import" ref={restoreSection}>
        <summary>Restore from a Swanflowy ZIP</summary>
        <p>Choose the ZIP from <i>Save a copy</i>. You can review the counts before restoring. Deleted lists stay in Trash.</p>
        <button className="primary" disabled={busy !== ''} onClick={() => chooseFiles(([file]) => during('Reading…', async () => setPlan(await reviewCopy(file!))), { accept: '.zip,application/zip', multiple: false })}>{busy || 'Choose the copy'}</button>
      </details>
      <details name="import">
        <summary>From Todoist</summary>
        {!hasServer ? <p>Connect this phone to your server first.</p> : (
          <form className="stack" onSubmit={(e) => {
            e.preventDefault();
            const token = new FormData(e.currentTarget).get('token');
            during('Asking Todoist…', () => todoist(token));
          }}>
            <p>Import open tasks with their projects, sections, subtasks, dates, repeats, priorities, labels and comments. Completed tasks and extra reminders stay in Todoist.</p>
            <label>API token<input name="token" type="password" autoComplete="off" required /></label>
            <p>In Todoist, open Settings → Integrations → Developer and choose “Copy API token”. Swanflowy uses it once and discards it.</p>
            <button className="primary" disabled={busy !== ''}>{busy || 'Import from Todoist'}</button>
          </form>
        )}
      </details>
      <details name="import">
        <summary>From Google Keep</summary>
        <p>At takeout.google.com, deselect everything, select only Keep and create an export. Choose all the .zip files Google sends you together. Labels become tags, and pinned notes get a star. Reminders are not part of what Google exports.</p>
        <button className="primary" disabled={busy !== ''} onClick={() => chooseFiles((files) => during('Reading…', () => keep(files)), { accept: '.zip,.json,image/*' })}>{busy || 'Choose the export'}</button>
      </details>
      <details name="import" onToggle={(e) => {
        if (!e.currentTarget.open && loading && busy !== 'Finishing…') cancel();
      }}>
        <summary>From WorkFlowy, or a file</summary>
        <p>Export as OPML in WorkFlowy, or use a text file with one bullet per line.</p>
        <div className="buttons">
          {loading && busy !== 'Finishing…' && <button onClick={cancel}>Cancel import</button>}
          <button className="primary" aria-live="polite" disabled={busy !== ''} onClick={() => chooseFiles(([file]) => void load(file!), { accept: '.opml,.xml,.txt,.md,text/plain,text/xml', multiple: false })}>{busy || 'Import OPML or text'}</button>
        </div>
      </details>
      <details name="import">
        <summary>A journal, from a spreadsheet</summary>
        <p>Use a CSV with one row per day. Include a “date” column with dates like 2026-12-31. Use “text” for journal entries and a column per check-in, such as “Walk” or “Coffee (count, at most 3 a day)”. Existing days only get missing entries.</p>
        <button className="primary" disabled={busy !== ''} onClick={() => chooseFiles(([file]) => void journal(file!).catch(fail), { accept: '.csv,text/csv,text/plain', multiple: false })}>Import a journal</button>
      </details>
    </div>
  );
}
