import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { CalendarDays, IndentIncrease, MoreVertical, Paperclip, Plus, SquareCheck } from 'lucide-react';
import { canMove, isDay, isMoments, isPage, layout, linkMention, mentioning, moveTo, nodeLink, NOTES, openList, OWN, parseQuery, respelling, ROOT, searching, titleOf, YEARLY, type Node, type Query, type Row, type SearchResult, type Steps } from '@swanflowy/core';
import { dayNamed, linkProps, reveal, searchIn } from '../address.ts';
import { useHasContacts } from '../appointments.ts';
import { outline, useOutlineVersion } from '../data/engine.ts';
import { inPieces } from '../pieces.ts';
import { FIXED } from '../places.ts';
import { caretNow, isApart, linger, live, onDeletedNotes, peekFocus, run, selectedRows, takeFocus, TITLE, titleRow } from '../screen.ts';
import { AboutHeadings, AboutPage } from '../panels/AboutPage.tsx';
import { DraftReminder } from '../panels/DraftRecovery.tsx';
import { KeepSearch } from '../panels/KeepSearch.tsx';
import { Later } from '../panels/Part.tsx';
import { useStore } from '../store.ts';
import { said, say, setPreference, toast, ui, UNSELECTED } from '../ui.ts';
import { isCovered } from '../Veil.tsx';
import { addChild, showAs, undo } from './actions.ts';
import { Board } from './Board.tsx';
import { endIn, setCaret } from './caret.ts';
import { attachEditor } from './editor.ts';
import { Fold } from './Fold.tsx';
import { markWords } from './highlight.ts';
import { arrive } from './motion.ts';
import { labelOf, nameOf, pathOf } from './names.ts';
import { Check, Files, More, RowView, Texts, useNode } from './RowView.tsx';
import { editableOf } from './spot.ts';
import { Table } from './Table.tsx';

const CHUNK = 150;
const NONE: ReadonlySet<string> = new Set();

interface Found {
  incoming: number;
  root: string;
  query: string;
  q: Query;
  result: SearchResult;
  /** Nothing matched what was typed, and this is what is shown instead. */
  instead?: string;
}

/** A search that forgives a typo. */
function* finding(root: string, query: string, q: Query, showDone: boolean): Steps<Found> {
  const incoming = outline.incomingSearchVersion;
  // A plain date adds dated bullets to the ordinary word matches. Quoted words stay literal.
  const day = dayNamed(query);
  if (day) {
    const date = parseQuery('date:' + day)!;
    const literal = q.testInside;
    q = { ...q, testInside: (n, missing) => literal(n, missing) || date.testInside(n, date.parts) };
  }
  const result = yield* searching(outline, root, q, showDone);
  const instead = day || result.shown.size ? null : yield* respelling(outline, query);
  const other = instead ? parseQuery(instead) : null;
  if (instead && other) {
    const second = yield* searching(outline, root, other, showDone);
    if (second.shown.size) return { incoming, root, query, q: other, result: second, instead };
  }
  return { incoming, root, query, q, result };
}

// A nested edit can have stopped matching. Keep the route to it visible as well as the edit.
function keepWorkingRows(before: SearchResult, next: SearchResult) {
  next.keep = before.keep;
  next.expanded = before.expanded;
  if (!before.keep.size && !before.expanded.size) return;
  for (const row of live.layout.rows) {
    if (!before.keep.has(row.id) && !before.expanded.has(row.key)) continue;
    next.shown.add(row.key);
    for (let p = row.parent; p; p = p.parent) next.shown.add(p.key);
  }
}

export function OutlineView() {
  const root = useStore(ui, (s) => s.root);
  const query = useStore(ui, (s) => s.query);
  const from = useStore(ui, (s) => s.from);
  const hasContacts = useHasContacts();
  const person = useSyncExternalStore(outline.subscribe, () => hasContacts && !query && isMoments(outline, root) ? outline.get(root)?.text : undefined);
  const showDone = useStore(ui, (s) => s.showDone);
  const selection = useStore(ui, (s) => s.selection);
  const picked = useStore(ui, (s) => s.picked);
  const tick = useStore(ui, (s) => s.tick);
  useStore(ui, (s) => s.refocus);
  const tree = useSyncExternalStore(outline.subscribe, () => outline.treeVersion);
  const container = useRef<HTMLDivElement>(null);
  const inTrash = onDeletedNotes(root);
  // A selection made before another device deleted Notes must not apply to hidden rows or return on restore.
  useLayoutEffect(() => { if (inTrash) ui.set(UNSELECTED); }, [inTrash]);

  // In a very large outline the results come a moment later; until then, those of the letters before stay.
  const [latest, setLatest] = useState<Found | null>(null);
  const [searchingNow, setSearchingNow] = useState(false);
  useLayoutEffect(() => {
    const q = inTrash ? null : parseQuery(query);
    setSearchingNow(!!q);
    if (!q) return setLatest(null);
    return inPieces(finding(root, query, q, showDone), (next) => {
      setLatest(next);
      setSearchingNow(false);
    });
  }, [query, root, showDone, inTrash]);
  const found = !inTrash && query && latest?.root === root ? latest : null;

  // An incoming edit can change a finished search. Leave the rows alone during editing
  // or selection and catch up as soon as the user returns to the search or its controls.
  const incoming = useSyncExternalStore(outline.subscribe, () => query ? outline.incomingSearchVersion : 0);
  useLayoutEffect(() => {
    if (!found || found.query !== query || searchingNow || found.incoming === incoming || picked || selection) return;
    const ready = () => {
      const [at, page] = [document.activeElement, container.current!];
      // The form that gives the search a name would go with the last match.
      const isFree = page.contains(at) ? at!.matches('.chips button') : !page.querySelector('.chips input');
      return isFree && !isCovered() && !document.body.classList.contains('dragging');
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stop: (() => void) | undefined;
    const refresh = () => {
      clearTimeout(timer);
      stop?.();
      if (!ready()) return;
      timer = setTimeout(() => {
        if (!ready()) return;
        stop = inPieces(finding(root, query, parseQuery(query)!, showDone), (next) => {
          if (!ready()) return;
          keepWorkingRows(found.result, next.result);
          setLatest(next);
        });
      }, 100);
    };
    document.addEventListener('focusin', refresh);
    document.addEventListener('uncovered', refresh);
    refresh();
    return () => {
      clearTimeout(timer);
      stop?.();
      document.removeEventListener('focusin', refresh);
      document.removeEventListener('uncovered', refresh);
    };
  }, [found, query, root, showDone, searchingNow, incoming, picked, selection]);

  // Once the typing is over.
  useEffect(() => {
    if (!found || searchingNow) return;
    let count: number | undefined;
    const timer = setTimeout(() => {
      say(`${found.result.hits || 'Nothing'} found${found.instead ? ` for “${found.instead.trim()}”` : ''}`);
      count = said.get().n;
    }, 1000);
    return () => {
      clearTimeout(timer);
      // The live region stays on the next page. Only remove our own message.
      if (count === said.get().n) said.set({ text: '' });
    };
  }, [found, searchingNow]);

  const legacy = useMemo(() => root === NOTES && !query ? homeRows() : [], [tree, root, query]);
  const before = live.layout;
  const view = useMemo(() => {
    live.search = found?.result ?? null;
    // Notes is the implicit parent of ordinary lists. Show it in a global search only when it matches.
    const notes = outline.get(NOTES);
    let top: string[] | undefined;
    if (inTrash) top = legacy;
    else if (legacy.length && notes?.view === 'list') top = [...outline.children(NOTES), ...legacy];
    else if (found && root === ROOT && notes?.parent === ROOT && found.result.shown.has(NOTES) && !found.q.testInside(notes, found.q.parts)) {
      top = outline.children(ROOT).flatMap((id) => id === NOTES ? outline.children(NOTES) : [id]);
    }
    return (live.layout = layout(outline, root, { showDone: showDone || (found?.q.wantsDone ?? false), linger, apart: isApart, search: found?.result, top }));
  }, [tree, tick, root, showDone, found, legacy, inTrash]);

  // Long lists are drawn in pieces, as they are scrolled to.
  const [limit, setLimit] = useState(CHUNK);
  useEffect(() => setLimit(CHUNK), [root, query]);
  // Changing a moment's date can move its editor while the caret is in it.
  const editing = ui.get().editing;
  const row = before !== view && editing && before.byKey.get(editing.key);
  const moved = row && isMoments(outline, row.parent?.cid ?? root) && view.rows[before.rows.indexOf(row)]?.key !== row.key ? caretNow() : null;
  const target = peekFocus() ?? moved;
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

  useLayoutEffect(() => arrive(root), [root]);
  // Before the caret is placed, or the first text would be edited without the buttons for it.
  useLayoutEffect(() => attachEditor(container.current!), []);

  useLayoutEffect(() => {
    const focus = takeFocus() ?? moved;
    if (!focus) return;
    const key = focus.id === TITLE || focus.key === TITLE ? TITLE : focus.key && view.byKey.has(focus.key) ? focus.key : [...view.byKey.values()].find((r) => r.id === focus.id)?.key;
    if (key === undefined) return;
    const field = focus.field ?? 'text';
    let el = editableOf(container.current!, key, field);
    if (!el && field === 'note') el = editableOf(container.current!, key, 'text');
    if (!el) return;
    ui.set(UNSELECTED);
    if (document.activeElement !== el) el.focus({ preventScroll: true });
    setCaret(el, focus.at === undefined || focus.at === 'end' ? endIn(el) : focus.at, focus.to);
    el.scrollIntoView({ block: 'nearest' });
  });

  // Tab goes to the first text, and the arrows from there to the others.
  useLayoutEffect(() => {
    const [first, ...others] = container.current!.querySelectorAll<HTMLElement>('[data-field=text]');
    for (const el of others) if (el.tabIndex === 0) el.tabIndex = -1;
    if (first) first.tabIndex = 0;
  }, [view]);

  useLayoutEffect(() => markWords(container.current!, found?.q.words ?? []), [view, found, drawn]);
  useEffect(() => () => markWords(document.body, []), []);
  // Paper has no scrolling: everything has to be there.
  useEffect(() => {
    const all = () => flushSync(() => setLimit(Infinity));
    addEventListener('beforeprint', all);
    return () => removeEventListener('beforeprint', all);
  }, []);

  const Whole = view.boards.has('') ? Board : view.tables.has('') ? Table : null;
  const nothing = !view.rows.length && !Whole;

  // Paste and Undo put the caret back after the edited text renders. The other rows can stay as they are.
  const lines = useMemo(() => {
    const selected = picked ? new Set(picked) : selection ? new Set(selectedRows().map((r) => r.key)) : NONE;
    // What is inside a selected bullet goes along with it.
    const isAlong = ({ parent }: Row): boolean => parent !== null && (selected.has(parent.key) || isAlong(parent));
    const lookOf = (row: Row) => (selected.has(row.key) ? ' selected' : selected.size && isAlong(row) ? ' along' : '');
    if (Whole) return <Whole row={null} cid={root} lookOf={lookOf} />;
    return (
      // A list with levels, and not a tree: in a tree the arrows open and close, here they move the caret.
      <div className={`rows${selected.size ? ' selecting' : ''}`} role="list">
        {view.rows.slice(0, drawn).flatMap((row) => {
          const line = <RowView key={row.key} row={row} look={lookOf(row)} />;
          if (row.view === 'list') return [line];
          const Below = row.view === 'board' ? Board : Table;
          return [line, <Below key={`${row.key} ${row.view}`} row={row} cid={row.cid} lookOf={lookOf} />];
        })}
        {drawn < view.rows.length && <div ref={sentinel} className="sentinel" />}
      </div>
    );
  }, [view, root, picked, selection, Whole, drawn, sentinel]);

  const day = query && dayNamed(query);
  const body = inTrash ? (
    <>
      <p className="empty">Notes is in the trash. <button onClick={() => run(openList(outline, NOTES))}>Restore Notes</button></p>
      <DraftReminder key={'draft:' + root} />
      {!!legacy.length && <p className="hint">You can still edit these items from Home.</p>}
      {lines}
    </>
  ) : (
    <>
      {root !== ROOT && <Title id={root} />}
      {!!legacy.length && <FromHome ids={legacy} />}
      {query.trim() && (
        <div className="chips">
          {day && <a {...linkProps(nodeLink(day))}><CalendarDays size={15} />Journal · {nameOf(day)}</a>}
          {from !== ROOT && <button aria-pressed={root !== ROOT} onClick={() => searchIn(root === ROOT ? from : ROOT)}>Only in {nameOf(from)}</button>}
          {searchingNow ? <span className="hint">Searching…</span> : <KeepSearch key={query} query={query} root={root} isEmpty={!found?.result.shown.size || !!found.instead} />}
        </div>
      )}
      {hasContacts && (person || /^\s*@[\p{L}\p{M}\p{N}_:'’-]+\s*$/u.test(query)) && (
        <Later quiet load={() => import('../panels/Person.tsx')}>{({ Person }) => <Person mention={person ? titleOf(person) : query} moments={!!person} />}</Later>
      )}
      {!searchingNow && found?.instead && <p className="hint instead">Nothing matches “{found.query.trim()}”. This is for “{found.instead.trim()}”.</p>}
      {lines}
      {!searchingNow && !day && nothing && found && <p className="empty">Nothing {root !== ROOT && 'here '}matches “{found.query}”.{!showDone && <> Completed bullets are hidden. <button onClick={() => setPreference({ showDone: true })}>Show them</button></>}</p>}
      {!query && nothing && root in FIXED && <p className="empty">{FIXED[root]!.about}</p>}
      {!query && nothing && <DraftReminder key={'draft:' + root} />}
      {!query && !Whole && !isMoments(outline, root) && (
        <button className={nothing ? 'start' : 'add-row'} aria-label={nothing ? undefined : 'Add bullet'} onClick={() => addChild(null, root, 'last')}>
          <Plus size={16} />{nothing && 'Start writing'}
        </button>
      )}
      {!query && YEARLY.includes(root) && <AboutHeadings id={root} />}
      {!query && nothing && root === NOTES && <Hints />}
      {!query && isDay(root) && <Later quiet load={() => import('../panels/pages.tsx')}>{({ OnThisDay }) => <OnThisDay key={root} day={root} />}</Later>}
      {!query && root !== ROOT && <LinkedFrom key={root} id={root} />}
    </>
  );
  return (
    <div className={`outline${picked ? ' picking' : ''}`} ref={container} aria-busy={searchingNow}>
      {body}
      <p id="about-bullet" hidden />
    </div>
  );
}

const KEYS: [React.ReactNode, string][] = [
  ['Enter', 'starts the next bullet'], ['Tab', 'puts it under the one above'], ['/', 'turns it into a to-do, a heading, a board…'],
  ['@', 'gives it a date, like @friday 5pm'], ['#', 'tags it'], ['[[', 'links to another bullet'],
];
/** The buttons above the keyboard of a phone. */
const BUTTONS: [React.ReactNode, string][] = [
  [<IndentIncrease size={20} />, 'puts it under the one above'], [<SquareCheck size={20} />, 'makes it a to-do'], [<CalendarDays size={19} />, 'gives it a date'],
  [<Paperclip size={19} />, 'adds a photo or a file'], [<MoreVertical size={20} />, 'has everything else'],
];

/** For someone who sees an empty outline for the first time. */
const Hints = () => {
  const touch = matchMedia('(pointer: coarse)').matches;
  return (
    <>
      {touch && <p className="empty">While you write, there are buttons above the keyboard:</p>}
      <dl className={`hints${touch ? ' touch' : ''}`}>
        {(touch ? BUTTONS : KEYS).map(([what, does]) => <div key={does}><dt>{touch ? what : <kbd>{what}</kbd>}</dt><dd>{does}</dd></div>)}
      </dl>
    </>
  );
};

/** The bullets that point to the opened one, and those that only say its name. */
function LinkedFrom({ id }: { id: string }) {
  const version = useOutlineVersion();
  const person = isMoments(outline, id);
  const [mentions, setMentions] = useState<Node[]>([]);
  const name = outline.get(id)?.text;
  // It looks at every bullet, so opening one does not wait for it, and neither does writing its name.
  useEffect(() => {
    let stop: (() => void) | undefined;
    const timer = setTimeout(() => { stop = inPieces(mentioning(outline, id), setMentions); }, 300);
    return () => { clearTimeout(timer); stop?.(); };
  }, [id, name, person ? version : 0]);
  const linked = outline.linkedFrom(id);
  // One that was changed since then may say something else, or have its link.
  const mentioned = mentions.filter((n) => (outline.get(n.id) === n && !outline.isDeleted(n.id)) || linkMention(outline, n, id).length);
  const list = (found: Node[], canLink = false) => () => (
    <div className="results">
      {found.map((n) => (
        <div key={n.id}>
          <button onClick={() => reveal(n.id)}><span className={n.done !== null ? 'struck' : ''}>{nameOf(n.id)}</span><small>{pathOf(n.id)}</small></button>
          {canLink && (!person || linkMention(outline, n, id).length > 0) && (
            <button className="link-it" aria-label={`Link ${nameOf(n.id)}`} onClick={() => { run(linkMention(outline, n, id)); say('Linked'); }}>Link</button>
          )}
        </div>
      ))}
    </div>
  );
  return (
    <>
      {linked.length > 0 && <Fold title="Linked from" className="linked" unfolded={linked.length <= 5}>{list(linked)}</Fold>}
      {mentioned.length > 0 && <Fold title="Mentioned, without a link" className="linked" unfolded={person && mentioned.length <= 5}>{list(mentioned, true)}</Fold>}
    </>
  );
}

// Old apps can still write here. Never move these on load, on sync or after Undo.
const builtIns = Object.keys(OWN);
function homeRows() {
  return outline.children(ROOT).filter((id) => !isApart(id) && !outline.isInside(NOTES, id));
}

function FromHome({ ids }: { ids: string[] }) {
  const notes = outline.get(NOTES)!;
  if (notes.view !== 'list') return (
    <p className="hint">There are also items from Home. <button onClick={() => showAs(titleRow(NOTES), 'list')}>Show as list</button></p>
  );
  // Recovery lists stay private. A mirror of Notes cannot go inside Notes itself.
  const safe = ids.filter((id) => !isPage(id, builtIns) && canMove(outline, [id], NOTES));
  const move = () => {
    const current = new Set(homeRows());
    if (outline.isDeleted(NOTES) || outline.get(NOTES)?.parent !== ROOT || !safe.every((id) => current.has(id))) return toast('The list changed. Check it and try again.');
    const edits = moveTo(outline, safe, NOTES, outline.children(NOTES).at(-1) ?? null);
    if (run(edits)) {
      ui.set(UNSELECTED);
      toast('Moved to Notes', { label: 'Undo', run: undo });
    }
  };
  return (
    <p className="hint">
      {ids.length} {ids.length === 1 ? 'item' : 'items'} from Home at the end of this list.{' '}
      {safe.length < ids.length && 'Built-in pages and mirrors of Notes stay in place. '}
      {!!safe.length && notes.parent === ROOT && <button onClick={move}>Move to Notes</button>}
    </p>
  );
}

function Title({ id }: { id: string }) {
  const node = useNode(id);
  if (!node) return null;
  return (
    <header className="title" data-key={TITLE}>
      <div className={`line${node.done !== null ? ' done' : ''}${node.priority ? ` p${node.priority}` : ''}`}>
        {node.kind === 'todo' && <Check node={node} />}
        <div className="body"><Texts row={titleRow(id)} node={node} title /></div>
        <More name={labelOf(id)} />
      </div>
      <Files node={node} />
      <AboutPage id={id} />
    </header>
  );
}
