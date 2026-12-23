import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Plus } from 'lucide-react';
import { layout, parseQuery, ROOT, searching, siblingsBetween, type Query, type Row, type SearchResult } from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { inPieces } from '../pieces.ts';
import { useStore } from '../store.ts';
import { linger, live, peekFocus, takeFocus, TITLE, ui } from '../ui.ts';
import { addChild } from './actions.ts';
import { Board } from './Board.tsx';
import { setCaret } from './caret.ts';
import { attachEditor, editableOf } from './editor.ts';
import { Files, RowView, Texts, useNode } from './RowView.tsx';

const CHUNK = 150;
const NONE: ReadonlySet<string> = new Set();

export function selectedRows(): Row[] {
  const { selection } = ui.get();
  const a = selection && live.layout.byKey.get(selection.anchor);
  const b = selection && live.layout.byKey.get(selection.head);
  return a && b ? siblingsBetween(live.layout.byKey.values(), a, b) : [];
}

export function OutlineView() {
  const root = useStore(ui, (s) => s.root);
  const query = useStore(ui, (s) => s.query);
  const showDone = useStore(ui, (s) => s.showDone);
  const selection = useStore(ui, (s) => s.selection);
  const tick = useStore(ui, (s) => s.tick);
  const tree = useSyncExternalStore(outline.subscribe, () => outline.treeVersion);
  const container = useRef<HTMLDivElement>(null);

  // In a very large outline the results come a moment later; until then, those of the letters before stay.
  const [latest, setLatest] = useState<{ query: string; root: string; q: Query; result: SearchResult } | null>(null);
  useLayoutEffect(() => {
    const q = parseQuery(query);
    if (!q) return setLatest(null);
    return inPieces(searching(outline, root, q, showDone), (result) => setLatest({ query, root, q, result }));
  }, [query, root, showDone]);
  const found = query && latest?.root === root ? latest : null;

  const view = useMemo(() => {
    live.search = found?.result ?? null;
    return (live.layout = layout(outline, root, { showDone: showDone || (found?.q.wantsDone ?? false), linger, search: found?.result }));
  }, [tree, tick, root, showDone, found]);

  // Long lists are drawn in pieces, as they are scrolled to.
  const [limit, setLimit] = useState(CHUNK);
  useEffect(() => setLimit(CHUNK), [root, query]);
  const target = peekFocus();
  const targetIndex = target ? view.rows.findIndex((r) => r.key === target.key || r.id === target.id) : -1;
  const drawn = Math.max(limit, targetIndex >= limit ? targetIndex + CHUNK : 0);
  useEffect(() => void (drawn > limit && setLimit(drawn)), [drawn, limit]);
  const sentinel = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setLimit((n) => n + CHUNK * 2);
    }, { rootMargin: '1200px' });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  useLayoutEffect(() => {
    const focus = takeFocus();
    if (!focus) return;
    const keys = [...view.byKey.values()].filter((r) => r.id === focus.id).map((r) => r.key);
    const key = focus.id === TITLE || focus.key === TITLE ? TITLE : focus.key && view.byKey.has(focus.key) ? focus.key : (keys[0] ?? null);
    if (key === null) return;
    const field = focus.field ?? 'text';
    let el = editableOf(container.current!, key, field);
    if (!el && field === 'note') el = editableOf(container.current!, key, 'text');
    if (!el) return;
    if (ui.get().selection) ui.set({ selection: null });
    if (document.activeElement !== el) el.focus({ preventScroll: true });
    setCaret(el, focus.at === undefined || focus.at === 'end' ? (el.textContent ?? '').length : focus.at);
    el.scrollIntoView({ block: 'nearest' });
  });

  useEffect(() => attachEditor(container.current!), []);

  const selected = useMemo(() => (selection ? new Set(selectedRows().map((r) => r.key)) : NONE), [selection, view]);
  const boardRoot = view.boards.has('') && root !== ROOT;
  const nothing = !view.rows.length && !boardRoot;

  return (
    <div className="outline" ref={container}>
      {root !== ROOT && <Title id={root} />}
      {boardRoot ? <Board row={null} cid={root} selected={selected} /> : (
        <div className={`rows${selected.size ? ' selecting' : ''}`}>
          {view.rows.slice(0, drawn).flatMap((row) => {
            const line = <RowView key={row.key} row={row} selected={selected.has(row.key)} />;
            return row.board ? [line, <Board key={`${row.key} board`} row={row} cid={row.cid} selected={selected} />] : [line];
          })}
          {drawn < view.rows.length && <div ref={sentinel} className="sentinel" />}
        </div>
      )}
      {nothing && found && <p className="empty">Nothing matches “{found.query}”.{!showDone && ' Completed bullets are hidden.'}</p>}
      {!query && !boardRoot && (
        <button className={nothing ? 'start' : 'add-row'} aria-label="Add bullet" onClick={() => addChild(null, root, 'last')}>
          <Plus size={16} />{nothing && 'Start writing'}
        </button>
      )}
    </div>
  );
}

function Title({ id }: { id: string }) {
  const node = useNode(id);
  if (!node) return null;
  const row: Row = { key: TITLE, id, cid: id, depth: -1, parent: null, hasChildren: false, open: true, loop: false, board: false };
  return (
    <header className={`title${node.done !== null ? ' done' : ''}`} data-key={TITLE}>
      <Texts row={row} node={node} title />
      <Files node={node} />
    </header>
  );
}
