import { useState } from 'react';
import { fromOpml, fromText, fromTodoist, insertTrees, ROOT, toOpml, toText, type TodoistData, type Tree } from '@swanflowy/core';
import { isNative } from '../data/api.ts';
import { api, outline } from '../data/engine.ts';
import { saveFile } from '../data/files.ts';
import { readKeep } from '../data/keep.ts';
import { undo } from '../outline/actions.ts';
import { openBullet } from '../address.ts';
import { toast } from '../ui.ts';

const fail = (e: unknown) => toast(e instanceof Error ? e.message : 'That didn’t work');

/** Everything that is imported goes into one new bullet, to sort out from there. */
function put(name: string, trees: Tree[], message: (bullets: number) => string) {
  const { drafts } = insertTrees(outline, [{ text: name, children: trees }], ROOT, null);
  outline.run(drafts);
  openBullet(drafts[0]!.id);
  toast(message(drafts.length - 1), { label: 'Undo', run: undo }, 12_000);
}

function choose(accept: string, multiple: boolean, use: (files: File[]) => Promise<void>) {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = multiple;
  // Android's file chooser does not know all of these, so accept anything there.
  if (!isNative) input.accept = accept;
  input.onchange = () => {
    if (input.files?.length) void use([...input.files]).catch(fail);
  };
  input.click();
}

export function Transfer({ hasServer }: { hasServer: boolean }) {
  const [busy, setBusy] = useState('');
  const day = () => new Date().toISOString().slice(0, 10);
  const top = () => outline.children(ROOT);
  const load = () => choose('.opml,.xml,.txt,.md,text/plain,text/xml', false, async ([file]) => {
    const text = await file!.text();
    const trees = /<opml[\s>]/i.test(text.slice(0, 2000)) ? fromOpml(text) : fromText(text);
    if (!trees.length) return toast('There are no bullets in that file');
    put(`Imported from ${file!.name}`, trees, (n) => `Imported ${n} bullets`);
  });
  const keep = () => choose('.zip,.json,image/*', true, async (files) => {
    setBusy('Reading…');
    try {
      const { trees, tasks } = await readKeep(files, (n, all) => n % 20 === 0 && setBusy(`Reading ${n} of ${all}…`));
      if (!tasks) return toast('There are no Keep notes in there. Choose the .zip that Google Takeout made.');
      put('Google Keep', trees, () => `Imported ${tasks} ${tasks === 1 ? 'note' : 'notes'}`);
    } finally {
      setBusy('');
    }
  });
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
    <>
      <section className="transfer">
        <h2>Bring things over</h2>
        <p>What you import goes into one new bullet. You can undo it, and nothing changes in the other app.</p>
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
          <button className="primary" disabled={busy !== ''} onClick={keep}>{busy || 'Choose the export'}</button>
        </details>
        <details name="import">
          <summary>From WorkFlowy, or a file</summary>
          <p>In WorkFlowy, export as OPML, then import that file here. Text with one bullet per line works too.</p>
          <button className="primary" onClick={load}>Import OPML or text</button>
        </details>
      </section>
      <section>
        <h2>Export</h2>
        <p>An export contains all bullets but not the attached files.</p>
        <div className="buttons">
          <button onClick={() => void saveFile(`swanflowy-${day()}.opml`, new Blob([toOpml(outline, top())], { type: 'text/x-opml' })).catch(fail)}>Export OPML</button>
          <button onClick={() => void saveFile(`swanflowy-${day()}.txt`, new Blob([toText(outline, top())], { type: 'text/plain' })).catch(fail)}>Export text</button>
        </div>
      </section>
    </>
  );
}
