import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { formatDate } from '@swanflowy/core';
import { ArrowUpDown } from 'lucide-react';
import { outline, sync, useOutlineVersion } from '../data/engine.ts';
import { hasMod } from '../keys.ts';
import { undo } from '../outline/actions.ts';
import { nameOf } from '../outline/names.ts';
import { useStore } from '../store.ts';
import { toast, ui } from '../ui.ts';
import { Veil } from '../Veil.tsx';
import { area } from './reviewEdits.ts';
import { applySort, canSortList, inOrder, readList, sameList } from './sortList.ts';
import './Change.css';
import './SortDialog.css';

const close = () => ui.set({ sortList: false });
const BATCH = 30;

export function SortButton({ root }: { root: string }) {
  return canSortList(outline, root) && (
    <button onClick={() => ui.set({ sortList: true })}><ArrowUpDown size={17} /><span>Sort this list…</span></button>
  );
}

export function SortDialog({ root }: { root: string }) {
  const showDone = useStore(ui, (s) => s.showDone);
  const version = useOutlineVersion();
  const [openedIn] = useState(() => area(outline, root));
  // Date labels such as “Tomorrow” are part of the visible title, even if no bullet changed.
  const today = formatDate(new Date());
  const [attempt, recheck] = useReducer((n: number) => n + 1, 0);
  const current = useMemo(() => readList(outline, root, showDone, openedIn), [root, version, showDone, openedIn, today, attempt]);
  const [list, setList] = useState(current);
  const [descending, setDescending] = useState(false);
  const [limit, setLimit] = useState(BATCH);
  const review = useRef<HTMLDivElement>(null);
  const again = useRef<HTMLButtonElement>(null);
  const rows = useMemo(() => inOrder(list.rows, descending), [list, descending]);
  const stale = !sameList(list, current);
  const changed = rows.some((row, i) => row.position !== i + 1);
  const ready = !current.blocked && !stale && changed;
  useEffect(() => sync.subscribe(() => { if (sync.get().state === 'signed-out') close(); }), []);
  // A sync or the final Show more can remove the button under the keyboard.
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active === document.body || active?.matches(':disabled')) (again.current ?? review.current)?.focus({ preventScroll: true });
  }, [current, stale, limit, ready]);
  const commit = () => {
    const state = ui.get();
    if (!ready || state.query || state.page !== 'outline' || state.root !== root) return;
    // The click may arrive after midnight but before the page's next clock tick.
    if (!applySort(outline, list, rows, state.showDone)) return recheck();
    close();
    toast('Sorted ' + rows.length + ' bullets', { label: 'Undo', run: undo });
  };
  const title = current.blocked || stale ? '' : nameOf(root);
  return <Veil close={close}>
    <div className="dialog edit-review sort-list" role="dialog" aria-label="Sort this list"
      onKeyDown={(e) => { if (hasMod(e) && e.key.toLowerCase() === 'f') e.stopPropagation(); }}>
      <section>
        <h2>Sort this list</h2>
        {title && <>
          <p title={title}>{title}</p>
          <div className="chips" role="group" aria-label="Order by title">
            <button aria-pressed={!descending} onClick={() => setDescending(false)}>A–Z</button>
            <button aria-pressed={descending} onClick={() => setDescending(true)}>Z–A</button>
          </div>
        </>}
      </section>
      <div className="review" key={String(descending)} ref={review} tabIndex={0} role="region" aria-label="Sort preview">
        {current.blocked ? <p role="alert">{current.blocked}</p> : stale ? <>
          <p role="alert">The list changed. Check the new order before sorting.</p>
          <div className="buttons"><button ref={again} onClick={() => { setList(current); setLimit(BATCH); }}>Review again</button></div>
        </> : <>
          <p role="status">{changed ? rows.length + ' bullets · ' + (descending ? 'Z–A' : 'A–Z') : 'Already in this order'}</p>
          <p className="hint">Sublists move with their bullets. Blank titles stay last.</p>
          <ol aria-label="Proposed order">
            {rows.slice(0, limit).map((row, i) => <li key={row.id}>
              <div><span>{row.done && <span aria-label="Completed">✓ </span>}{row.title || <i>Untitled</i>}</span>
                {row.position !== i + 1 && <small>Was {row.position}</small>}
              </div>
            </li>)}
          </ol>
          {rows.length > limit && <div className="buttons"><button onClick={() => setLimit(limit + BATCH)}>Show more</button></div>}
        </>}
      </div>
      <footer><div className="buttons">
        <button onClick={close}>Cancel</button>
        <button className="primary" disabled={!ready} onClick={commit}>Sort</button>
      </div></footer>
    </div>
  </Veil>;
}
