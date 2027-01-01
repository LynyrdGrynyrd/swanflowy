import { memo, useCallback, useState, useSyncExternalStore } from 'react';
import { Download, File as FileIcon, Lightbulb, Play, X } from 'lucide-react';
import { checkIns, describeDate, dueIn, formatDate, INBOX, isDay, isMoments, isOnlyCheckIns, momentDay, nextStep, nodeLink, NOTES, titleOf, type FileRef, type Node, type Row } from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { openFile, showsInline, useFileUrl } from '../data/files.ts';
import { DayInWords } from '../journal/CheckLine.tsx';
import { run } from '../screen.ts';
import { useStore } from '../store.ts';
import { fail, toast, ui } from '../ui.ts';
import { isBroken } from './actions.ts';
import { textName } from './aloud.ts';
import { Editable } from './Editable.tsx';
import { labelOf } from './names.ts';
import { rowAt } from './spot.ts';

export function useNode(id: string): Node | undefined {
  const subscribe = useCallback((fn: () => void) => outline.subscribeNode(id, fn), [id]);
  return useSyncExternalStore(subscribe, () => outline.get(id));
}

const same = (a: { row: Row; look?: string }, b: { row: Row; look?: string }) =>
  a.look === b.look && a.row.key === b.row.key && a.row.cid === b.row.cid && a.row.depth === b.row.depth &&
  a.row.hasChildren === b.row.hasChildren && a.row.open === b.row.open && a.row.loop === b.row.loop && a.row.view === b.row.view;

/** Bullet dot, toggle, text, note and files of one row. Events are handled by the outline as a whole. */
export const RowView = memo(function RowView({ row, look }: { row: Row; look: string }) {
  return (
    <div className={`row${look}`} role="listitem" aria-level={row.depth + 1} data-key={row.key} style={{ '--depth': row.depth } as React.CSSProperties}>
      <RowParts row={row} />
    </div>
  );
}, same);

export const CheckMark = () => <svg viewBox="0 0 12 12" aria-hidden><path d="m2.5 6.5 2.5 2.5 4.5-6" /></svg>;

export const Check = ({ node }: { node: Node }) => (
  <button className="check" data-act="done" tabIndex={-1} role="checkbox" aria-checked={node.done !== null} aria-label={`${titleOf(node.text) || 'To-do'}${node.priority ? `, priority ${node.priority}` : ''}`}>
    <CheckMark />
  </button>
);

export const More = ({ name }: { name: string }) => <button className="more" data-act="menu" tabIndex={-1} aria-label={`Actions for ${name}`}><i /><i /><i /></button>;

interface Parts {
  row: Row;
  count?: boolean;
  cell?: { name: string; show: boolean };
}

// Pasting and Undo place the caret again. Keep the editors of the other cards and cells
// unless the tree changed too, which can affect a child count or a mirrored row.
const Kept = memo(RowParts, (a, b) =>
  a.tree === b.tree && same(a, b) && a.count === b.count && a.cell?.name === b.cell?.name && a.cell?.show === b.cell?.show);

export function GridParts(props: Parts) {
  return <Kept {...props} tree={outline.treeVersion} />;
}

function RowParts({ row, count, cell }: Parts & { tree?: number }) {
  const node = useNode(row.cid);
  if (!node) return null;
  const mirrored = row.id !== row.cid;
  // Only children shown inside a mirror have its key in front of their own id.
  const context = mirrored ? ', mirror' : row.key !== row.id ? ', in a mirror' : '';
  const name = labelOf(row.cid) + context;
  const broken = isBroken(row);
  const state = [
    node.done !== null && 'done', `kind-${node.kind}`, mirrored && 'mirror', broken && 'broken',
    row.hasChildren && !row.open && 'closed', node.starred !== null && 'starred', node.priority && `p${node.priority}`,
  ].filter(Boolean).join(' ');
  const kids = count ? outline.children(row.cid).length : 0;
  return (
    <div className={`line ${state}`}>
      {row.hasChildren && !count && (
        <button className="toggle" data-act="toggle" tabIndex={-1} aria-label={`${row.open ? 'Collapse' : 'Expand'} ${name}`} aria-expanded={row.open}>
          <svg viewBox="0 0 10 10" aria-hidden><path d="M3 1.5 7 5 3 8.5" /></svg>
        </button>
      )}
      <a className="bullet" href={nodeLink(row.cid)} data-act="open" tabIndex={-1} draggable={false}
        aria-label={`Open ${name}${node.starred !== null ? ', starred' : ''}`}>
        <i />
      </a>
      {node.kind === 'todo' && <Check node={node} />}
      {node.kind === 'idea' && <Lightbulb className="idea" size={17} aria-label="Idea" />}
      <div className="body">
        {cell?.show && <small className="cell-name" aria-hidden>{cell.name}</small>}
        <Texts row={row} node={node} readOnly={broken} cell={cell?.name} />
        {broken && <p className="hint">The original is in the trash. <button data-act="restore-original">Restore it</button></p>}
        <Files node={node} context={context} />
        {count && node.done === null && <NextStep of={row.cid} />}
      </div>
      {kids > 0 && <span className="count">{kids}</span>}
      <More name={name} />
    </div>
  );
}

export function Texts({ row, node, readOnly, title, cell }: { row: Row; node: Node; readOnly?: boolean; title?: boolean; cell?: string }) {
  const editingNote = useStore(ui, (s) => s.editing?.key === row.key && s.editing.field === 'note');
  const day = formatDate(new Date());
  // What was checked in on a day is shown as buttons on its page, and in words in a search.
  const isChecks = isDay(node.id) && isOnlyCheckIns(node.note, checkIns(outline));
  return (
    <>
      {isMoments(outline, outline.get(row.id)?.parent ?? node.parent) && <small className="written-on">{describeDate(momentDay(node))}</small>}
      <Editable field="text" value={node.text} kind={node.kind} name={cell ?? textName(node.kind)} readOnly={readOnly} day={day} placeholder={title ? 'Untitled' : undefined} />
      {!title && !readOnly && node.kind === 'bullet' && !row.open && row.hasChildren && (node.parent === INBOX || outline.isInside(node.parent, NOTES)) && <FirstLine of={row.cid} />}
      {isChecks && !title && !editingNote && <DayInWords day={node.id} />}
      {((node.note && !isChecks) || editingNote) && (
        <Editable field="note" value={node.note} kind="bullet" name={cell ? `Note for ${cell}` : 'Note'} readOnly={readOnly} day={day} placeholder="Note" />
      )}
    </>
  );
}

/** How a note goes on below its title, while it is closed. */
function FirstLine({ of }: { of: string }) {
  const line = useSyncExternalStore(outline.subscribe, () => titleOf(outline.content(outline.children(of)[0] ?? '')?.text ?? ''));
  return line && <p className="hint first-line" data-act="open">{line}</p>;
}

/** What to do next in a card, and when. The card itself is not drawn again when something in it changes. */
function NextStep({ of }: { of: string }) {
  const next = useSyncExternalStore(outline.subscribe, () => nextStep(outline, of));
  const due = next && dueIn(next);
  return next && <p className="hint next" data-act="open"><span>Next: {labelOf(next.id)}</span>{due && <span><i> · </i>{describeDate(due.date)}</span>}</p>;
}

export function Files({ node, context = '' }: { node: Node; context?: string }) {
  if (!node.files.length) return null;
  return (
    <div className="files">
      {node.files.map((f) => {
        const Shown = showsInline(f) ? Picture : f.type.startsWith('audio/') ? Recording : Attachment;
        return <Shown key={f.id} file={f} id={node.id} context={context} />;
      })}
    </div>
  );
}

interface OfBullet { file: FileRef; id: string; context: string }

function Remove({ file, id, context }: OfBullet) {
  const remove = (e: React.MouseEvent) => {
    const row = rowAt(e.currentTarget);
    // With the keyboard, the focus would go away together with the file.
    if (!run([{ t: 'file-', id, file }], row && !e.detail ? { id: row.id, key: row.key, at: 'end' } : undefined)) return;
    toast(`Removed ${file.name}`, { label: 'Undo', run: () => run([{ t: 'file+', id, file }]) });
  };
  return <button tabIndex={-1} onClick={remove} aria-label={`Remove ${file.name}${context}`}><X size={14} /></button>;
}
const open = (file: FileRef) => void openFile(file).catch((e: unknown) => fail(e, 'Could not open the file'));

function Picture(props: OfBullet) {
  const { file } = props;
  const { url, error } = useFileUrl(file);
  const ratio = file.w && file.h ? { aspectRatio: `${file.w} / ${file.h}`, width: Math.min(file.w, (320 * file.w) / file.h) } : { width: 240 };
  return (
    <figure className="picture" style={ratio}>
      {url ? <img src={url} alt={file.name} role="button" aria-label={`Enlarge ${file.name}`} tabIndex={0} draggable={false} onClick={() => ui.set({ picture: file })} /> : <span>{error ?? 'Loading…'}</span>}
      <Remove {...props} />
    </figure>
  );
}

/** Something to listen to. It is only fetched when someone wants to hear it. */
function Recording(props: OfBullet) {
  const { file } = props;
  const [on, setOn] = useState(false);
  return (
    <span className="attachment">
      {on ? <Player file={file} /> : <button onClick={() => setOn(true)} aria-label={`Play ${file.name}`}><Play size={15} />{file.name}<small>{sizeOf(file.size)}</small></button>}
      {on && <button onClick={() => open(file)} aria-label={`Save ${file.name}`} title="Save"><Download size={15} /></button>}
      <Remove {...props} />
    </span>
  );
}

function Player({ file }: { file: FileRef }) {
  const { url, error } = useFileUrl(file);
  return url ? <audio src={url} controls autoPlay /> : <span className="hint">{error ?? 'Loading…'}</span>;
}

const sizeOf = (n: number) => (n < 1000 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1000)} KB` : `${(n / 1e6).toFixed(1)} MB`);

function Attachment(props: OfBullet) {
  const { file } = props;
  return (
    <span className="attachment">
      <button onClick={() => open(file)}><FileIcon size={15} />{file.name}<small>{sizeOf(file.size)}</small></button>
      <Remove {...props} />
    </span>
  );
}
