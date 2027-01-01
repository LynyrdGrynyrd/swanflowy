import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { isMoments, linkMention, mentioning, plainText, type Node } from '@swanflowy/core';
import { reveal } from '../address.ts';
import { outline } from '../data/engine.ts';
import { inPieces } from '../pieces.ts';
import { run, titleRow } from '../screen.ts';
import { say } from '../ui.ts';
import { toggleDoneRows } from './actions.ts';
import { Fold } from './Fold.tsx';
import { nameOf, pathOf } from './names.ts';
import { CheckMark } from './RowView.tsx';
import './linked.css';

/** The bullets that point to the opened one, and those that only say its name. */
export function References({ id, linked, version }: { id: string; linked: Node[]; version: number }) {
  const person = isMoments(outline, id);
  const [mentions, setMentions] = useState<Node[]>([]);
  const name = outline.get(id)?.text;
  // It looks at every bullet, so opening one does not wait for it, and neither does writing its name.
  useEffect(() => {
    let stop: (() => void) | undefined;
    const timer = setTimeout(() => { stop = inPieces(mentioning(outline, id), setMentions); }, 300);
    return () => { clearTimeout(timer); stop?.(); };
  }, [id, name, person ? version : 0]);
  // One that was changed since then may say something else, or have its link.
  const mentioned = mentions.filter((n) => (outline.get(n.id) === n && !outline.isDeleted(n.id)) || linkMention(outline, n, id).length);
  const mentionsList = () => (
    <div className="results">
      {mentioned.map((n) => (
        <div key={n.id}>
          <button onClick={() => reveal(n.id)}><span className={n.done !== null ? 'struck' : ''}>{nameOf(n.id)}</span><small>{pathOf(n.id)}</small></button>
          {(!person || linkMention(outline, n, id).length > 0) && (
            <button className="link-it" aria-label={`Link ${nameOf(n.id)}`} onClick={() => { run(linkMention(outline, n, id)); say('Linked'); }}>Link</button>
          )}
        </div>
      ))}
    </div>
  );
  return (
    <>
      {linked.length > 0 && (
        <Fold title="Linked from" className="linked" unfolded={linked.length <= 5}>
          {() => <div className="results"><Branches ids={linked.map((n) => n.id)} parents={[]} /></div>}
        </Fold>
      )}
      {mentioned.length > 0 && <Fold title="Mentioned, without a link" className="linked" unfolded={person && mentioned.length <= 5}>{mentionsList}</Fold>}
    </>
  );
}

const BATCH = 100;
function Branches({ ids, parents }: { ids: readonly string[]; parents: string[] }) {
  const [limit, setLimit] = useState(BATCH);
  return (
    <>
      {ids.slice(0, limit).map((id) => <Branch key={id} id={id} parents={parents} />)}
      {ids.length > limit && <button onClick={() => setLimit(limit + BATCH)}>Show more</button>}
    </>
  );
}

/** Opening a branch here leaves its fold in the original list alone. */
function Branch({ id, parents }: { id: string; parents: string[] }) {
  const [open, setOpen] = useState(false);
  const node = outline.content(id);
  if (!node || outline.isDeleted(node.id)) return null;
  const name = nameOf(node.id);
  const children = outline.children(node.id);
  const more = (children.length || node.note || node.files.length) && !parents.includes(node.id);
  const done = node.done !== null;
  return (
    <div className="branch">
      <div className="source">
        {!!more && (
          <button className="expand" aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${name}`} onClick={() => setOpen(!open)}>
            <ChevronRight size={16} />
          </button>
        )}
        {node.kind === 'todo' && (
          <button className="check" role="checkbox" aria-checked={done} aria-label={`${done ? 'Reopen' : 'Complete'} ${name}`}
            onClick={() => toggleDoneRows([titleRow(node.id)])}><CheckMark /></button>
        )}
        <button onClick={() => reveal(id)}>
          <span className={done ? 'struck' : ''}>{name}</span>
          {!parents.length && <small>{pathOf(id)}</small>}
        </button>
      </div>
      {!!more && open && (
        <div className="inside">
          {node.note && <p>{plainText(node.note)}</p>}
          {node.files.map((file) => <p key={file.id}>{file.name}</p>)}
          <Branches ids={children} parents={[...parents, node.id]} />
        </div>
      )}
    </div>
  );
}
