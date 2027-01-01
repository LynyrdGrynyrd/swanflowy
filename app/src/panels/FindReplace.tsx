import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { outline, sync, useOutlineVersion } from '../data/engine.ts';
import { hasMod } from '../keys.ts';
import { undo } from '../outline/actions.ts';
import { nameOf } from '../outline/names.ts';
import { activeSpot } from '../outline/spot.ts';
import { inPieces } from '../pieces.ts';
import { caretNow } from '../screen.ts';
import { say, toast, ui, usesTouch } from '../ui.ts';
import { Veil } from '../Veil.tsx';
import { Change, count } from './Change.tsx';
import { applyReview, area, fieldKey, sameFields } from './reviewEdits.ts';
import { replaceMatches, type ReplaceRow, type ReplaceScan } from './replaceMatches.ts';
import { replaceText } from './replaceText.ts';
import './FindReplace.css';

const close = () => ui.set({ replace: false });
const BATCH = 30;
interface Preview extends ReplaceScan { version: number; query: string; stale: boolean }
interface Cursor { index: number; key?: string; offset?: number }

/** Remember the selected occurrence, including when the replacement itself contains the search word. */
function position(rows: ReplaceRow[], cursor: Cursor, total: number) {
  if (!total) return;
  let index = cursor.index % total;
  if (cursor.key) {
    let start = 0;
    for (const row of rows) {
      if (fieldKey(row) === cursor.key) {
        const hit = row.hits.findIndex((h) => h.start >= cursor.offset!);
        index = (start + (hit < 0 ? row.count : hit)) % total;
        break;
      }
      start += row.count;
    }
  }
  let within = index;
  for (const row of rows) {
    if (within < row.count) return { row, within, hit: row.hits[within]!, index };
    within -= row.count;
  }
}

function selection() {
  const spot = activeSpot();
  const caret = spot && caretNow();
  if (!spot || !caret || typeof caret.at !== 'number' || !caret.to || caret.at === caret.to) return;
  return { text: spot.el.textContent.slice(caret.at, caret.to), key: spot.row.cid + '/' + spot.field, offset: caret.at };
}

export function FindReplace({ root }: { root: string }) {
  const input = useRef<HTMLTextAreaElement>(null);
  const focusKey = useRef<string | undefined>(undefined);
  const [place] = useState(() => area(outline, root));
  const [initial] = useState(selection);
  const [find, setFind] = useState(initial?.text ?? '');
  const [replacement, setReplacement] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [composing, setComposing] = useState(false);
  const [cursor, setCursor] = useState<Cursor>({ index: 0, key: initial?.key, offset: initial?.offset });
  const [all, setAll] = useState(false);
  const [limit, setLimit] = useState(BATCH);
  const [excluded, setExcluded] = useState(new Set<string>());
  const [result, setResult] = useState<Preview>();
  const [failed, setFailed] = useState(false);
  useOutlineVersion();
  const version = outline.searchVersion;
  const available = place !== 'deleted' && area(outline, root) === place;
  const query = JSON.stringify([find, replacement, matchCase]);
  useEffect(() => {
    outline.finishRename();
    return sync.subscribe(() => { if (sync.get().state === 'signed-out') close(); });
  }, []);
  useEffect(() => {
    if (!available || composing) return;
    setFailed(false);
    return inPieces(replaceMatches(outline, root, find, replacement, matchCase), (scan) => {
      if (outline.searchVersion !== version) return;
      setResult((old) => {
        const stale = !!old && old.query === query && (old.stale || old.skipped !== scan.skipped || !sameFields(old.rows, scan.rows));
        return { ...scan, version, query, stale };
      });
    }, () => setFailed(true));
  }, [available, version, root, query, composing]);

  // Never show old words while rechecking a move, including a move into Private.
  const preview = available && !failed && !composing && result?.version === version && result.query === query ? result : undefined;
  const rows = preview && !preview.stale ? preview.rows : [];
  const total = rows.reduce((n, row) => n + row.count, 0);
  const selected = all ? rows.filter((row) => !excluded.has(fieldKey(row))) : [];
  const amount = selected.reduce((n, row) => n + row.count, 0);
  const current = useMemo(() => {
    const at = !all && position(rows, cursor, total);
    if (!at) return;
    const { row, within } = at;
    const single = row.count === 1 ? row : replaceText(row.before, find, replacement, matchCase, row.field, within);
    return { ...at, change: { ...row, after: single.after, count: 1 }, unsafe: 'unsafe' in single ? single.unsafe : undefined };
  }, [all, rows, cursor, total]);
  // A rescan can temporarily unmount a checked row or disable the focused action.
  useLayoutEffect(() => {
    const box = input.current?.closest('.find-replace');
    if (!preview || !box || !focusKey.current || document.activeElement !== document.body) return;
    const key = CSS.escape(focusKey.current);
    const control = box.querySelector<HTMLElement>(`[data-return="${key}"]:enabled, [data-again]`);
    (control ?? input.current)?.focus();
  }, [preview]);
  const navigate = (index: number) => {
    const at = position(rows, { index }, total);
    if (at) setCursor({ index: at.index, key: fieldKey(at.row), offset: at.hit.start });
  };
  const reset = (keepPosition = false) => {
    setAll(false);
    setLimit(BATCH);
    if (keepPosition) {
      if (current) navigate(current.index);
    } else {
      setCursor({ index: 0 });
      setExcluded(new Set());
    }
  };
  const changeFind = (value: string) => { setFind(value); reset(); };
  const changeReplacement = (value: string) => { setReplacement(value); setAll(false); };
  const ready = all ? amount > 0 : !!current && !current.unsafe;
  const commit = () => {
    if (!ready || !applyReview(outline, version, all ? selected : [current!.change])) return;
    const message = (replacement ? 'Replaced ' : 'Removed ') + count(all ? amount : 1, 'occurrence');
    if (all) {
      close();
      toast(message, { label: 'Undo', run: undo });
    } else if (current) {
      setResult(undefined);
      setCursor({ index: current.index, key: fieldKey(current.row), offset: current.hit.start + replacement.length });
      say(message);
    }
  };
  const pageName = available ? nameOf(root) : '';
  const status = failed ? 'Couldn’t check this page. Try a shorter phrase.'
    : !find ? 'Enter the words to find.'
    : !preview ? 'Looking…'
    : preview.stale ? 'Matches changed. Check them again before continuing.'
    : !total ? 'No matches to change.'
    : all ? count(amount, 'occurrence') + ' in ' + count(new Set(selected.map((row) => row.id)).size, 'bullet')
    : (current!.index + 1) + ' of ' + total;

  return <Veil close={close} form>
    <div className="dialog edit-review find-replace" role="dialog" aria-label="Find and replace"
      onCompositionStart={() => setComposing(true)}
      onCompositionEnd={({ target }) => {
        // Firefox can finish composing before the final input event. Keep its text through the next render.
        if (target instanceof HTMLTextAreaElement) {
          if (target === input.current) changeFind(target.value);
          else changeReplacement(target.value);
        }
        setComposing(false);
      }}
      onFocusCapture={(e) => { focusKey.current = e.target.dataset.return; }}
      onKeyDown={(e) => {
        if (composing || e.nativeEvent.isComposing || e.keyCode === 229) e.stopPropagation();
        else if (hasMod(e) && !e.altKey && e.key.toLowerCase() === 'f') {
          e.stopPropagation();
          e.preventDefault();
          input.current?.focus();
          input.current?.select();
        }
      }}>
      <section>
        <h2>Find and replace</h2>
        {!available ? <p role="alert">This page moved or was deleted.</p> : <>
          <p className="scope">In <b title={pageName}>{pageName}</b> and its sublists</p>
          <label>Find<textarea ref={input} rows={1} autoFocus={!initial && !usesTouch()} spellCheck={false} autoCorrect="off" autoCapitalize="none"
            value={find} onChange={(e) => changeFind(e.target.value)} /></label>
          <label>Replace with<textarea rows={1} autoFocus={!!initial && !usesTouch()} spellCheck={false} autoCorrect="off" autoCapitalize="none"
            value={replacement} onChange={(e) => changeReplacement(e.target.value)} /></label>
          <label className="case"><input type="checkbox" checked={matchCase} onChange={(e) => { setMatchCase(e.target.checked); reset(true); }} />Match case</label>
        </>}
      </section>
      {available && <div className="review">
        <div className="navigate">
          <span role="status">{status}</span>
          {!all && total > 1 && <div>
            <button className="icon" aria-label="Previous match" onClick={() => navigate(current!.index + total - 1)}><ChevronUp size={18} /></button>
            <button className="icon" aria-label="Next match" onClick={() => navigate(current!.index + 1)}><ChevronDown size={18} /></button>
          </div>}
        </div>
        {preview?.stale && <div className="buttons"><button data-again onClick={() => {
          setResult({ ...preview, stale: false }); setCursor({ index: 0 }); setLimit(BATCH);
        }}>Review again</button></div>}
        {!!preview?.skipped && !preview.stale && <p className="hint">Skipped {count(preview.skipped, 'field')}. {preview.reason}</p>}
        {!!total && !replacement && <p className="hint">An empty replacement removes the matched words.</p>}
        {current && (current.unsafe ? <p>{current.unsafe}</p> :
          <Change row={current.change} start={current.hit.start} highlight={{ before: current.hit.end - current.hit.start, after: replacement.length }} />)}
        {selected.length === 0 && all && !!rows.length && <p className="hint">Choose a title or note to change.</p>}
        {all && rows.slice(0, limit).map((row) => {
          const key = fieldKey(row);
          return <Change key={key} row={row} start={row.hits[0]!.start} checked={!excluded.has(key)} check={(include) => {
            const next = new Set(excluded);
            if (include) next.delete(key); else next.add(key);
            setExcluded(next);
          }} />;
        })}
        {all && rows.length > limit && <div className="buttons"><button onClick={() => setLimit(limit + BATCH)}>Show more</button></div>}
        <p className="hint">Literal text only. Accents and quotation marks must match. Includes completed bullets. Links, dates, tags, code and reminder lines stay as written.</p>
      </div>}
      <footer>
        <div className="buttons">
          <button onClick={close}>Cancel</button>
          {available && <>
            <button disabled={!total} onClick={() => setAll(!all)}>{all ? 'Back' : 'Review all'}</button>
            <button data-return="apply" className="primary" disabled={!ready} onClick={commit}>{replacement ? 'Replace' : 'Remove'}{all ? ' all' : ''}</button>
          </>}
        </div>
      </footer>
    </div>
  </Veil>;
}
