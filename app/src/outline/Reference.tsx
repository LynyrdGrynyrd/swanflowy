import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { openBullet } from '../address.ts';
import { outline, sync, useOutlineVersion } from '../data/engine.ts';
import { isLost } from '../focus.ts';
import { hasMod } from '../keys.ts';
import { useStore } from '../store.ts';
import { isNarrow, ui, UNSELECTED } from '../ui.ts';
import { isCovered, Veil } from '../Veil.tsx';
import { keepPlace } from './caret.ts';
import { canReference, readReference } from './referenceRows.ts';
import './Reference.css';

const BATCH = 100;
const dismiss = () => ui.set({ referenceDialog: false });
const close = () => ui.set({ reference: null, referenceDialog: false });

// Allow 36 rem for writing, 22 for reading and two more for the edges.
function fits() {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const side = ui.get().sidebar && !isNarrow() ? parseFloat(style.getPropertyValue('--side')) : 0;
  return !isNarrow() && root.clientWidth - side >= 60 * parseFloat(style.fontSize);
}

export function Reference({ id, day }: { id: string; day: string }) {
  const version = useOutlineVersion();
  const signedOut = useStore(sync, (s) => s.state === 'signed-out');
  const visible = useStore(ui, (s) => !s.quiet && s.page === 'outline');
  const sidebar = useStore(ui, (s) => s.sidebar);
  const size = useStore(ui, (s) => s.textSize);
  const dialog = useStore(ui, (s) => s.referenceDialog);
  const [wide, setWide] = useState(fits);
  const [folded, setFolded] = useState(new Set<string>());
  const [limit, setLimit] = useState(BATCH);
  // A hidden reference must still close if the list becomes private or disappears.
  const reading = visible && (wide || dialog);
  const list = useMemo(() => reading && !signedOut ? readReference(outline, id, folded, limit) : undefined,
    [id, version, folded, limit, signedOut, reading, day]);
  const available = reading ? !!list : !signedOut && canReference(outline, id);
  const show = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const top = useRef(0);
  const writing = useRef<() => void>(undefined);

  useLayoutEffect(() => {
    const measure = () => setWide(fits());
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [sidebar, visible, size]);

  useLayoutEffect(() => {
    if (!available) close();
    else if (dialog && (wide || !visible)) dismiss();
  }, [available, dialog, wide, visible]);

  useLayoutEffect(() => {
    // A Tab or click in the reference can take focus away from the middle of a sentence.
    const remember = () => {
      if (document.activeElement?.matches('main [data-field]')) writing.current = keepPlace();
    };
    document.addEventListener('selectionchange', remember);
    return () => document.removeEventListener('selectionchange', remember);
  }, []);

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = top.current;
  }, [wide, dialog, visible]);

  useLayoutEffect(() => {
    if (isLost()) (heading.current ?? show.current)?.focus({ preventScroll: true });
  }, [wide, dialog]);

  const finish = () => {
    close();
    writing.current?.();
    requestAnimationFrame(() => {
      if (!isLost()) return;
      const button = document.querySelector<HTMLElement>(`main [data-key="${CSS.escape(id)}"] > .line .more`);
      (button ?? document.querySelector<HTMLElement>('main .title .more'))?.focus({ preventScroll: true });
    });
  };
  if (!visible || !available) return null;
  const toggle = (key: string) => {
    const next = new Set(folded);
    if (!next.delete(key)) next.add(key);
    setFolded(next);
  };
  const pane = list && <section className={wide ? 'reference' : 'reference dialog'} role={wide ? 'region' : 'dialog'} aria-label="Reference"
    onFocus={() => { if (ui.get().selection || ui.get().picked) ui.set(UNSELECTED); }}
    onKeyDown={(e) => {
      if (!wide && hasMod(e) && e.key.toLowerCase() === 'f') e.stopPropagation();
      if (e.key === 'Escape' && wide && !isCovered()) {
        e.preventDefault();
        finish();
      }
    }}>
    <div className="reference-tools">
      <button onClick={() => {
        dismiss();
        if (sync.get().state !== 'signed-out' && canReference(outline, id)) openBullet(id);
      }}>Open in editor</button>
      <button className="icon" aria-label="Close reference" title="Close reference" onClick={finish}><X size={18} /></button>
    </div>
    <div className="reference-body" ref={scroll} tabIndex={0} onScroll={(e) => { top.current = e.currentTarget.scrollTop; }}>
      {list.path.length > 0 && <div className="reference-path">{list.path.join(' / ')}</div>}
      <h2 ref={heading} tabIndex={-1}>{list.title}</h2>
      {list.note && <p>{list.note}</p>}
      <ul>
        {list.rows.map((row) => <li key={row.key} aria-level={row.depth + 1} style={{ paddingInlineStart: Math.min(row.depth, 6) + 'rem' }}>
          {row.hasChildren
            ? <button aria-expanded={!folded.has(row.key)} aria-label={(folded.has(row.key) ? 'Expand ' : 'Collapse ') + row.text}
                onClick={() => toggle(row.key)}><ChevronRight size={16} /></button>
            : <span className="reference-dot" aria-hidden="true">•</span>}
          <div>{row.done ? <s>{row.text}</s> : row.text}{row.note && <p>{row.note}</p>}</div>
        </li>)}
      </ul>
      {list.more && <button className="reference-more" onClick={() => setLimit(limit + BATCH)}>Show more</button>}
    </div>
  </section>;
  return wide ? pane : <>
    <button className="show-reference" ref={show} onClick={(e) => {
      e.currentTarget.focus();
      ui.set({ referenceDialog: true });
    }}>Show reference</button>
    {dialog && <Veil close={dismiss}>{pane}</Veil>}
  </>;
}
