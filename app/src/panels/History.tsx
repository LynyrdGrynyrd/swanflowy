import { useEffect, useState } from 'react';
import { addTo, compareTexts, describeMoment, quoteDates, type Version } from '@swanflowy/core';
import { messageOf } from '../data/api.ts';
import { api, outline, syncNow } from '../data/engine.ts';
import { undo } from '../outline/actions.ts';
import { run } from '../screen.ts';
import { useStore } from '../store.ts';
import { toast, ui } from '../ui.ts';
import { useRowOf, Veil } from '../Veil.tsx';
import './dialogs.css';

export function History() {
  const close = () => ui.set({ history: null });
  const row = useRowOf(useStore(ui, (s) => s.history), close);
  return row ? <HistoryDialog key={row.cid} id={row.cid} close={close} /> : null;
}

/** What the bullet said before, with the words marked that it does not have any more. */
function HistoryDialog({ id, close }: { id: string; close: () => void }) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    // What was typed just now is not on the server yet.
    void syncNow().then(() => api.json<Version[]>(`/api/versions/${id}`)).then(setVersions, (error) => setProblem(`${messageOf(error)}. That is where the history is kept.`));
  }, []);
  const node = outline.get(id)!;
  const restore = (v: Version) => {
    close();
    outline.run((['text', 'note'] as const).map((f) => ({ t: 'text', id, f, base: node[f], v: v[f] })));
    toast('Restored', { label: 'Undo', run: undo });
  };
  const keep = (v: Version) => {
    close();
    // A repeating parent reopens completed children. Quote dates instead, in both fields.
    if (outline.isDeleted(id)) return toast('The original is in the trash');
    const copy = addTo(outline, id, [{ text: quoteDates(v.text), note: quoteDates(v.note), children: [] }]);
    if (run(copy.drafts)) toast('Kept the earlier words inside this bullet', { label: 'Undo', run: undo });
  };
  const earlier = versions?.filter((v) => v.text !== node.text || v.note !== node.note);
  const marked = (text: string, now: string) => compareTexts(text, now).map((part, i) => (part.gone ? <mark key={i}>{part.text}</mark> : part.text));
  return (
    <Veil close={close}>
      <div className="dialog history" role="dialog" aria-label="History">
        <h2>History</h2>
        {!!earlier?.length && <p className="hint">Keep both puts the earlier words inside this bullet. Dates are quoted so reminders stay off.</p>}
        {earlier?.map((v, i) => (
          <section key={i}>
            <header><small>{describeMoment(v.at)}</small>
              <button onClick={() => keep(v)}>Keep both</button>
              <button onClick={() => restore(v)}>Restore</button>
            </header>
            {v.text && <p>{marked(v.text, node.text)}</p>}
            {v.note && <p className="note">{marked(v.note, node.note)}</p>}
          </section>
        ))}
        {(problem || !earlier?.length) && <p className="none">{problem || (earlier ? 'No earlier versions yet.' : 'Looking…')}</p>}
      </div>
    </Veil>
  );
}
