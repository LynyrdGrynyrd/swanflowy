import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { formatDate } from '@swanflowy/core';
import { outline, sync, useOutlineVersion } from '../data/engine.ts';
import { undo } from '../outline/actions.ts';
import { focusLater } from '../screen.ts';
import { fail, toast, ui, UNSELECTED } from '../ui.ts';
import { area } from './reviewEdits.ts';
import { insertTemplate, readTemplate, sameSource } from './template.ts';
import './Change.css';
import './TemplateDialog.css';

const close = () => ui.set({ template: null });
const BATCH = 30;

export function TemplateDialog({ source, root }: { source: string; root: string }) {
  const version = useOutlineVersion();
  const [openedIn] = useState(() => area(outline, source));
  const [day, setDay] = useState(() => formatDate(new Date()));
  const [attempt, recheck] = useReducer((n: number) => n + 1, 0);
  const current = useMemo(() => readTemplate(outline, source, day, openedIn), [source, day, version, openedIn, attempt]);
  const [reviewed, setReviewed] = useState(current);
  const [limit, setLimit] = useState(BATCH);
  const review = useRef<HTMLDivElement>(null);
  const again = useRef<HTMLButtonElement>(null);
  const stale = !sameSource(reviewed, current);
  const blocked = current.blocked || (!outline.isInside(source, root) && 'This list is no longer on this page.');
  const ready = !blocked && !stale;
  useEffect(() => sync.subscribe(() => { if (sync.get().state === 'signed-out') close(); }), []);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active === document.body || active?.matches(':disabled')) (again.current ?? review.current)?.focus({ preventScroll: true });
  }, [current, stale, limit, ready]);

  const commit = () => {
    const state = ui.get();
    if (!ready || state.query || state.page !== 'outline' || state.template !== source || state.root !== root) return;
    try {
      const id = insertTemplate(outline, current);
      if (!id) return recheck();
      ui.set({ ...UNSELECTED, template: null });
      focusLater({ id, key: id, at: 0 });
      toast('Inserted copy', { label: 'Undo', run: undo });
    } catch (error) {
      fail(error);
    }
  };
  return <>
    <section>
      <h2>Use as template</h2>
      <label>Date<input type="date" autoFocus={!matchMedia('(pointer: coarse)').matches}
        value={day} onChange={(e) => setDay(e.target.value)} /></label>
    </section>
    <div className="review" ref={review} tabIndex={0} role="region" aria-label="Template preview">
      {blocked ? <p role="alert">{blocked}</p> : stale ? <>
        <p role="alert">The list changed. Check the new preview before inserting a copy.</p>
        <div className="buttons"><button ref={again} onClick={() => { setReviewed(current); setLimit(BATCH); }}>Review again</button></div>
      </> : <>
        <p role="status">{current.rows.length} {current.rows.length === 1 ? 'bullet' : 'bullets'} · {
          current.count ? current.count + (current.count === 1 ? ' date' : ' dates') : 'No dates to fill in'
        }</p>
        <p className="hint">{current.count ? 'The copy goes below the original. Dates stay as plain text.' :
          'Use {{date}} in a title or note to fill in the date. The copy goes below the original.'}</p>
        <table>
          <thead><tr><th scope="col">Original</th><th scope="col">Copy</th></tr></thead>
          <tbody>{current.rows.slice(0, limit).map((row) => <tr key={row.id} style={{ paddingInlineStart: Math.min(row.depth, 5) * 9 }}>
            <td>{row.text || <i>Untitled</i>}{row.note && <small>{row.note}</small>}</td>
            <td>{row.title || <i>Untitled</i>}{row.body && <small>{row.body}</small>}</td>
          </tr>)}</tbody>
        </table>
        {current.rows.length > limit && <div className="buttons"><button onClick={() => setLimit(limit + BATCH)}>Show more</button></div>}
      </>}
    </div>
    <footer><div className="buttons">
      <button onClick={close}>Cancel</button>
      <button className="primary" disabled={!ready} onClick={commit}>Insert copy</button>
    </div></footer>
  </>;
}
