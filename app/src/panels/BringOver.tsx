import { useLayoutEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { fromJournalTable, fromTodoist, insertTrees, isDay, link, preparingOutline, remove, ROOT, searchLink, type Draft, type TodoistData, type Tree } from '@swanflowy/core';
import { go, openBullet } from '../address.ts';
import { bringBack } from '../data/copy.ts';
import { api, outline, saveImport } from '../data/engine.ts';
import { chooseFiles } from '../data/files.ts';
import { readKeep } from '../data/keep.ts';
import { undo } from '../outline/actions.ts';
import { inPieces } from '../pieces.ts';
import { PLACES } from '../places.ts';
import { fail, toast } from '../ui.ts';

/** Everything that is imported goes into one new bullet, to sort out from there. */
function put(name: string, trees: Tree[], message: (bullets: number) => string, note?: (id: string) => string) {
  const { drafts } = insertTrees(outline, [{ text: name, children: trees }], ROOT, null);
  const root = drafts[0]!;
  if (note && root.t === 'create') root.node.note = note(root.id);
  outline.run(drafts);
  openBullet(root.id);
  toast(message(drafts.length - 1), { label: 'Undo', run: undo }, 12_000);
}

export function BringOver({ hasServer }: { hasServer: boolean }) {
  const [busy, setBusy] = useState('');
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
      const text = await file.text();
      if (signal.aborted) return;
      const steps = preparingOutline(outline, `Imported from ${file.name}`, text, (n, total) => progress('Preparing', n, total));
      const drafts = await new Promise<Draft[]>((resolve, reject) => {
        const stop = inPieces(steps, resolve, reject);
        signal.addEventListener('abort', () => { stop(); reject(signal.reason); }, { once: true });
      });
      if (!drafts.length) return toast('There are no bullets in that file');
      next = 0;
      await outline.runImport(drafts, (entries) => saveImport(entries, signal, (n) => {
        // Remove Cancel before the transaction is allowed to commit.
        if (n === drafts.length) flushSync(() => setBusy('Finishing…'));
        else progress('Saving', n - 1, drafts.length - 1);
      }));
      if (signal.aborted) return;
      openBullet(drafts[0]!.id);
      toast(`Imported ${drafts.length - 1} bullets`, { label: 'Undo', run: undo }, 12_000);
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
    const { trees, tasks, missing } = await readKeep(files, (n, all) => n % 20 === 0 && setBusy(`Reading ${n} of ${all}…`));
    if (!tasks) return toast('There are no Keep notes in there. Choose the .zip that Google Takeout made.');
    const left = `${missing} ${missing === 1 ? 'file' : 'files'} missing`;
    const help = crypto.subtle ? 'Check the other parts of the export or the originals in Google Keep.' : 'Use https to import attached files.';
    put('Google Keep', trees, () => `Imported ${tasks} ${tasks === 1 ? 'note' : 'notes'}${missing ? '. ' + left : ''}`,
      (id) => missing ? `${left}. ${link('Show affected notes', searchLink('"Missing from Keep"', id))}. ${help}` : '');
  };
  const copy = async (file: File) => {
    const { bullets, files, damaged, damagedFiles, missing } = await bringBack(file, setBusy);
    if (bullets) go(PLACES.outline.to);
    const left = [
      damaged && `${damaged} damaged ${damaged === 1 ? 'bullet' : 'bullets'} left out`,
      damagedFiles && `${damagedFiles} damaged ${damagedFiles === 1 ? 'file' : 'files'} left out`,
      missing && `${missing} ${missing === 1 ? 'file was' : 'files were'} not in it`,
    ].filter(Boolean);
    const back = [bullets && `${bullets} ${bullets === 1 ? 'bullet' : 'bullets'}`, files && `${files} ${files === 1 ? 'file' : 'files'} of bullets that are here`].filter(Boolean);
    const what = back.length ? `Brought back ${back.join(' and ')}` : 'All of that copy is here already, or in the trash';
    toast([what, ...left].join('. '), bullets ? { label: 'Undo', run: undo } : undefined, 12_000);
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
    const data = await api.json<TodoistData>('/api/import/todoist', { json: { token }, timeout: 130_000 });
    const { trees, tasks, unread } = fromTodoist(data);
    put('Todoist', trees, () => `Imported ${tasks} ${tasks === 1 ? 'task' : 'tasks'}${unread ? `. For ${unread} that repeat, set how yourself: search “Repeats:”` : ''}`);
  };
  return (
    <div className="transfer">
      <p>What you import goes into one new bullet, or into the days of your journal. You can undo it, and nothing changes in the other app.</p>
      <details name="import">
        <summary>From a copy of Swanflowy</summary>
        <p>The .zip from <i>Save a copy</i>. Everything goes back to where it was. What you have here stays as it is.</p>
        <button className="primary" disabled={busy !== ''} onClick={() => chooseFiles(([file]) => during('Reading…', () => copy(file!)), { accept: '.zip,application/zip', multiple: false })}>{busy || 'Choose the copy'}</button>
      </details>
      <details name="import">
        <summary>From Todoist</summary>
        {!hasServer ? <p>Connect this phone to your server first.</p> : (
          <form className="stack" onSubmit={(e) => {
            e.preventDefault();
            const token = new FormData(e.currentTarget).get('token');
            during('Asking Todoist…', () => todoist(token));
          }}>
            <p>Brings all open tasks with their projects, sections, subtasks, dates, repeats, priorities, labels and comments. Completed tasks and extra reminders stay behind.</p>
            <label>API token<input name="token" type="password" autoComplete="off" required /></label>
            <p>In Todoist: Settings, Integrations, Developer, “Copy API token”. It is used once and not kept.</p>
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
        <p>In WorkFlowy, export as OPML, then import that file here. Text with one bullet per line works too.</p>
        <div className="buttons">
          {loading && busy !== 'Finishing…' && <button onClick={cancel}>Cancel import</button>}
          <button className="primary" aria-live="polite" disabled={busy !== ''} onClick={() => chooseFiles(([file]) => void load(file!), { accept: '.opml,.xml,.txt,.md,text/plain,text/xml', multiple: false })}>{busy || 'Import OPML or text'}</button>
        </div>
      </details>
      <details name="import">
        <summary>A journal, from a spreadsheet</summary>
        <p>A .csv file with a line for each day. The first line names the columns: “date”, “text” for what you wrote, and one for each check-in, such as “Walk” or “Coffee (count, at most 3 a day)”. Dates look like 2026-12-31. Days you already have only get what they miss.</p>
        <button className="primary" disabled={busy !== ''} onClick={() => chooseFiles(([file]) => void journal(file!).catch(fail), { accept: '.csv,text/csv,text/plain', multiple: false })}>Import a journal</button>
      </details>
    </div>
  );
}
