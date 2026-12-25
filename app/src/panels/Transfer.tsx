import { useEffect, useRef, useState } from 'react';
import { Bookmark } from 'lucide-react';
import { formatDate, fromJournalTable, fromOpml, fromText, fromTodoist, insertTrees, isDay, remove, ROOT, toJournalTable, toOpml, toText, type TodoistData, type Tree } from '@swanflowy/core';
import { go, openBullet, START } from '../address.ts';
import { isNative } from '../data/api.ts';
import { bringBack } from '../data/copy.ts';
import { api, outline } from '../data/engine.ts';
import { chooseFiles, saveFile } from '../data/files.ts';
import { readKeep } from '../data/keep.ts';
import { undo } from '../outline/actions.ts';
import { write } from '../outline/commands.ts';
import { PLACES } from '../places.ts';
import { fail, toast } from '../ui.ts';
import { useCopy } from './OnlyHere.tsx';

/** Everything that is imported goes into one new bullet, to sort out from there. */
function put(name: string, trees: Tree[], message: (bullets: number) => string) {
  const { drafts } = insertTrees(outline, [{ text: name, children: trees }], ROOT, null);
  outline.run(drafts);
  openBullet(drafts[0]!.id);
  toast(message(drafts.length - 1), { label: 'Undo', run: undo }, 12_000);
}

export function BringOver({ hasServer }: { hasServer: boolean }) {
  const [busy, setBusy] = useState('');
  const load = async (file: File) => {
    const text = await file.text();
    const trees = /<opml[\s>]/i.test(text.slice(0, 2000)) ? fromOpml(text) : fromText(text, true);
    if (!trees.length) return toast('There are no bullets in that file');
    put(`Imported from ${file.name}`, trees, (n) => `Imported ${n} bullets`);
  };
  const keep = async (files: File[]) => {
    setBusy('Reading…');
    try {
      const { trees, tasks } = await readKeep(files, (n, all) => n % 20 === 0 && setBusy(`Reading ${n} of ${all}…`));
      if (!tasks) return toast('There are no Keep notes in there. Choose the .zip that Google Takeout made.');
      put('Google Keep', trees, () => `Imported ${tasks} ${tasks === 1 ? 'note' : 'notes'}`);
    } finally {
      setBusy('');
    }
  };
  const copy = async (file: File) => {
    setBusy('Reading…');
    try {
      const { bullets, files, damaged, damagedFiles, missing } = await bringBack(file, setBusy);
      if (bullets) go(START);
      const left = [
        damaged && `${damaged} damaged ${damaged === 1 ? 'bullet' : 'bullets'} left out`,
        damagedFiles && `${damagedFiles} damaged ${damagedFiles === 1 ? 'file' : 'files'} left out`,
        missing && `${missing} ${missing === 1 ? 'file was' : 'files were'} not in it`,
      ].filter(Boolean);
      const back = [bullets && `${bullets} ${bullets === 1 ? 'bullet' : 'bullets'}`, files && `${files} ${files === 1 ? 'file' : 'files'} of bullets that are here`].filter(Boolean);
      const what = back.length ? `Brought back ${back.join(' and ')}` : 'All of that copy is here already, or in the trash';
      toast([what, ...left].join('. '), bullets ? { label: 'Undo', run: undo } : undefined, 12_000);
    } finally {
      setBusy('');
    }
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
  const todoist = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy('Asking Todoist…');
    try {
      const data = await api.json<TodoistData>('/api/import/todoist', { json: { token: new FormData(e.currentTarget).get('token') }, timeout: 130_000 });
      const { trees, tasks, unread } = fromTodoist(data);
      put('Todoist', trees, () => `Imported ${tasks} ${tasks === 1 ? 'task' : 'tasks'}${unread ? `. For ${unread} that repeat, set how yourself: search “Repeats:”` : ''}`);
    } catch (error) {
      fail(error);
    } finally {
      setBusy('');
    }
  };
  return (
    <div className="transfer">
      <p>What you import goes into one new bullet, or into the days of your journal. You can undo it, and nothing changes in the other app.</p>
      <details name="import">
        <summary>From a copy of Swanflowy</summary>
        <p>The .zip from <i>Save a copy</i>. Everything goes back to where it was. What you have here stays as it is.</p>
        <button className="primary" disabled={busy !== ''} onClick={() => chooseFiles(([file]) => void copy(file!).catch(fail), { accept: '.zip,application/zip', multiple: false })}>{busy || 'Choose the copy'}</button>
      </details>
      <details name="import">
        <summary>From Todoist</summary>
        {!hasServer ? <p>Connect this phone to your server first.</p> : (
          <form className="stack" onSubmit={(e) => void todoist(e)}>
            <p>Brings all open tasks with their projects, sections, subtasks, dates, repeats, priorities, labels and comments. Completed tasks and extra reminders stay behind.</p>
            <label>API token<input name="token" type="password" autoComplete="off" required /></label>
            <p>In Todoist: Settings, Integrations, Developer, “Copy API token”. It is used once and not kept.</p>
            <button className="primary" disabled={busy !== ''}>{busy || 'Import from Todoist'}</button>
          </form>
        )}
      </details>
      <details name="import">
        <summary>From Google Keep</summary>
        <p>At takeout.google.com, deselect everything, select only Keep and create an export. Google sends you a .zip; choose it here as it is. Labels become tags, and pinned notes get a star. Reminders are not part of what Google exports.</p>
        <button className="primary" disabled={busy !== ''} onClick={() => chooseFiles((files) => void keep(files).catch(fail), { accept: '.zip,.json,image/*' })}>{busy || 'Choose the export'}</button>
      </details>
      <details name="import">
        <summary>From WorkFlowy, or a file</summary>
        <p>In WorkFlowy, export as OPML, then import that file here. Text with one bullet per line works too.</p>
        <button className="primary" onClick={() => chooseFiles(([file]) => void load(file!).catch(fail), { accept: '.opml,.xml,.txt,.md,text/plain,text/xml', multiple: false })}>Import OPML or text</button>
      </details>
      <details name="import">
        <summary>A journal, from a spreadsheet</summary>
        <p>A .csv file with a line for each day. The first line names the columns: “date”, “text” for what you wrote, and one for each check-in, such as “Walk” or “Coffee (count, at most 3 a day)”. Dates look like 2026-12-31. Days you already have only get what they miss.</p>
        <button className="primary" onClick={() => chooseFiles(([file]) => void journal(file!).catch(fail), { accept: '.csv,text/csv,text/plain', multiple: false })}>Import a journal</button>
      </details>
    </div>
  );
}

export function Export() {
  const day = () => formatDate(new Date());
  const top = () => outline.children(ROOT);
  const { busy, copy } = useCopy();
  const safe = useKept();
  return (
    <>
      <p>A copy has everything in it: bullets, journal, trash, photos and files. Keep it somewhere else than on this device. Anyone who has the file can read it.</p>
      {safe !== null && <p>{safe ? 'Android keeps what is in this app, also when space runs low.' : 'Android may clear this app when space runs low, so a copy matters.'}</p>}
      <div className="buttons"><button className="primary" disabled={busy !== ''} onClick={() => void copy()}>{busy || 'Save a copy'}</button></div>
      <p>For other apps, there are only the bullets, without files:</p>
      <div className="buttons">
        <button onClick={() => void saveFile(`swanflowy-${day()}.opml`, new Blob([toOpml(outline, top())], { type: 'text/x-opml' })).catch(fail)}>Export OPML</button>
        <button onClick={() => void saveFile(`swanflowy-${day()}.txt`, new Blob([toText(outline, top())], { type: 'text/plain' })).catch(fail)}>Export text</button>
      </div>
      <p>For a spreadsheet, there is the journal, with a line for each day. Swanflowy can read that file again. Photos, files, voice notes and stars are not in it.</p>
      <div className="buttons">
        <button onClick={() => void saveFile(`swanflowy-journal-${day()}.csv`, new Blob([toJournalTable(outline)], { type: 'text/csv' })).catch(fail)}>Export the journal</button>
      </div>
    </>
  );
}

/** Whether Android agreed not to clear what this app stores. The app asks at each start. Null where that is not the question. */
function useKept(): boolean | null {
  const [kept, setKept] = useState<boolean | null>(null);
  useEffect(() => {
    if (isNative) void (navigator.storage?.persisted?.() ?? Promise.resolve(false)).then(setKept, () => setKept(false));
  }, []);
  return kept;
}

/** A bookmark that opens quick add with the page you are reading: its title, its address, and what you selected in it. */
const bookmark = () => `javascript:${encodeURIComponent(`(() => {
  const text = [document.title, location.href, String(getSelection()).slice(0, 5000)].filter(Boolean).join('\\n');
  open('${location.origin}/#/add?as=note&text=' + encodeURIComponent(text));
})()`)}`;

export function Clipper() {
  const link = useRef<HTMLAnchorElement>(null);
  // React does not let such an address through by itself.
  useEffect(() => link.current?.setAttribute('href', bookmark()), []);
  // The window of the installed app has no bookmarks bar to drag it to.
  const inBrowser = matchMedia('(display-mode: browser)').matches;
  return (
    <>
      <p>
        {inBrowser ? 'Drag this to your bookmarks bar. Or press it, and paste what it copies as the address of a new bookmark.' : 'Open Swanflowy in a tab of your browser. This place then has a button to drag to your bookmarks bar.'}
        {' '}On any page, it opens quick add with the title, the link, and the text you selected.
      </p>
      {inBrowser && (
        <div className="buttons">
          <a ref={link} className="bookmark" onClick={(e) => { e.preventDefault(); void write(bookmark(), 'Copied. Paste it as the address of a new bookmark.'); }}><Bookmark size={16} />Save to Swanflowy</a>
        </div>
      )}
    </>
  );
}
