import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ROOT } from '@swanflowy/core';
import { searchIn, setQuery } from '../address.ts';
import { outline, sync, useOutlineVersion } from '../data/engine.ts';
import { undo } from '../outline/actions.ts';
import { nameOf, pathOf } from '../outline/names.ts';
import { inPieces } from '../pieces.ts';
import { useStore } from '../store.ts';
import { toast, ui, usesTouch } from '../ui.ts';
import { Veil } from '../Veil.tsx';
import { applyReview, fieldKey, sameFields } from './reviewEdits.ts';
import { area, isTagName, tagMatches, type TagRow, type TagScan } from './tagMatches.ts';
import './RenameTag.css';

const close = () => ui.set({ renameTag: false });
const count = (n: number, word: string) => n + ' ' + word + (n === 1 ? '' : 's');
const BATCH = 30;

export function RenameTag({ query, root, from }: { query: string; root: string; from: string }) {
  const open = useStore(ui, (s) => s.renameTag);
  if (!isTagName(query)) return null;
  return <>
    <button onClick={() => { outline.finishRename(); ui.set({ renameTag: true }); }}>Rename tag…</button>
    {open && createPortal(<Dialog query={query} root={root} local={root === ROOT ? from : root} />, document.body)}
  </>;
}

function Dialog({ query, root, local }: { query: string; root: string; local: string }) {
  const [scope, setScope] = useState(root);
  const [excluded, setExcluded] = useState(new Set<string>());
  const [source, setSource] = useState(query);
  const [value, setValue] = useState(query);
  const [originalArea] = useState(() => area(outline, local));
  useOutlineVersion();
  useEffect(() => sync.subscribe(() => { if (sync.get().state === 'signed-out') close(); }), []);
  const canUseLocal = local !== ROOT && originalArea !== 'deleted' && area(outline, local) === originalArea;
  const name = value.trim();
  const target = name.startsWith('#') ? name : '#' + name;
  return <Veil close={close} form>
    <div className="dialog rename-tag" role="dialog" aria-label="Rename tag">
      <section>
        <h2>Rename {source}</h2>
        <div className="chips" role="group" aria-label="Where to rename">
          {canUseLocal && <button aria-pressed={scope === local} onClick={() => setScope(local)}>Only in {nameOf(local)}</button>}
          <button aria-pressed={scope === ROOT} onClick={() => setScope(ROOT)}>Whole outline</button>
        </div>
        <p className="hint">{scope === ROOT ? 'Leaves out Private, Journal, Moments, Newer versions and Trash.' : 'Includes the originals of mirrors in this list.'}</p>
        <label>New tag
          <input autoFocus={!usesTouch()} autoCapitalize="none" autoCorrect="off" spellCheck={false}
            onFocus={(e) => e.currentTarget.select()} value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
      </section>
      {scope !== ROOT && !canUseLocal
        ? <p role="alert">This list moved or was deleted. <button onClick={close}>Close</button></p>
        : <Review key={scope + '/' + source} scope={scope} source={source} target={isTagName(target) ? target : ''}
            choose={setSource} excluded={excluded} setExcluded={setExcluded} />}
    </div>
  </Veil>;
}

interface Preview { version: number; target: string; scan: TagScan; stale: boolean }

function Review({ scope, source, target, choose, excluded, setExcluded }: {
  scope: string; source: string; target: string; choose: (tag: string) => void;
  excluded: Set<string>; setExcluded: (ids: Set<string>) => void;
}) {
  useOutlineVersion();
  const version = outline.searchVersion;
  const [result, setResult] = useState<Preview>();
  const [failed, setFailed] = useState(false);
  const [limit, setLimit] = useState(BATCH);
  const [merge, setMerge] = useState(false);
  useEffect(() => { setMerge(false); setLimit(BATCH); }, [target]);
  useEffect(() => {
    setFailed(false);
    return inPieces(tagMatches(outline, scope, source, target), (scan) => {
      if (outline.searchVersion !== version) return;
      setResult((old) => {
        const stale = !!old && (old.stale || (old.target === target && old.scan.existing !== scan.existing) ||
          old.scan.protectedCount !== scan.protectedCount || !sameFields(old.scan.rows, scan.rows));
        return { version, target, scan, stale };
      });
    }, () => setFailed(true));
  }, [scope, source, target, version]);

  // Do not render old snippets while checking a change, even for one frame.
  const current = result?.version === version && result.target === target && !failed ? result : undefined;
  const scan = current && !current.stale ? current.scan : undefined;
  const changed = !!target && source !== target;
  const selected = scan?.rows.filter((row) => !excluded.has(fieldKey(row))) ?? [];
  const bullets = count(new Set(selected.map((row) => row.id)).size, 'bullet');
  const merging = changed && !!scan?.existing;
  const ready = changed && !!selected.length && (!merging || merge);
  const submit = () => {
    if (!ready || !applyReview(outline, version, selected)) return;
    close();
    if (scope !== ui.get().root) searchIn(scope);
    setQuery(target);
    toast('Renamed tag in ' + bullets, { label: 'Undo', run: undo });
  };
  return <>
    <div className="review">
      <div role="status">
        {failed ? 'Couldn’t prepare these changes. Try a shorter tag or a smaller list.'
          : !current ? 'Looking for tags…'
          : current.stale ? 'The matches changed. Check them before renaming.'
          : !target ? 'Use one tag without spaces or a colon.'
          : !scan?.rows.length ? 'No editable matches for ' + source + ' here.'
          : bullets + ' · ' + count(selected.reduce((sum, row) => sum + row.count, 0), 'occurrence')}
      </div>
      {current?.stale && <div className="buttons"><button onClick={() => {
        setResult({ ...current, stale: false }); setMerge(false); setLimit(BATCH);
      }}>Review again</button></div>}
      {scan && <>
        {!!scan.protectedCount && <p className="hint">Skipped {count(scan.protectedCount, 'check-in or structured tag')}.</p>}
        {scan.variants.some((tag) => tag !== source) && <div className="chips" role="group" aria-label="Choose a spelling">
          {Array.from(new Set([source, ...scan.variants])).map((tag) =>
            <button key={tag} aria-pressed={source === tag} onClick={() => choose(tag)}>{tag}{tag !== tag.normalize() ? ' (separate accents)' : ''}</button>)}
        </div>}
        {scan.rows.slice(0, limit).map((row) => {
          const key = fieldKey(row);
          return <Change key={key} row={row} changed={changed} checked={!excluded.has(key)} check={(include) => {
            const next = new Set(excluded);
            if (include) next.delete(key); else next.add(key);
            setExcluded(next);
          }} />;
        })}
        <p className="hint">Includes completed bullets. Code and links stay as written. Each check includes all matches in that title or note.</p>
        {scan.rows.length > limit && <div className="buttons"><button onClick={() => setLimit(limit + BATCH)}>Show more</button></div>}
      </>}
    </div>
    <footer>
      {merging && <label><input type="checkbox" checked={merge} onChange={(e) => setMerge(e.target.checked)} />
        Merge with {target} (already in {count(scan!.existing, 'bullet')})</label>}
      <div className="buttons">
        <button onClick={close}>Cancel</button>
        <button className="primary" disabled={!ready} onClick={submit}>{merging ? 'Merge tags' : 'Rename tag'}</button>
      </div>
    </footer>
  </>;
}

/** Keep the first change in view even when the tag is at the end of a long note. */
function Change({ row, changed, checked, check }: { row: TagRow; changed: boolean; checked: boolean; check: (on: boolean) => void }) {
  const [expanded, setExpanded] = useState(false);
  const long = Math.max(row.before.length, row.after.length) > 300;
  const excerpt = (text: string) => {
    if (!long || expanded) return text;
    const first = Math.max(0, row.start - 70);
    const end = first + 180;
    return (first ? '…' : '') + text.slice(first, end) + (text.length > end ? '…' : '');
  };
  const path = [pathOf(row.id), row.field === 'note' ? nameOf(row.id) + ' · Note' : ''].filter(Boolean).join(' › ');
  return <div className="change">
    <label>
      <input type="checkbox" checked={checked} onChange={(e) => check(e.target.checked)} />
      <span>
        {path && <small>{path}</small>}
        <span>{excerpt(row.before)}</span>
        {changed && <span className="after">→ {excerpt(row.after)}</span>}
      </span>
    </label>
    {long && <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? 'Show less' : 'Show in full · ' + count(row.count, 'occurrence')}
    </button>}
  </div>;
}
