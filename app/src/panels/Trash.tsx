import { useState } from 'react';
import { describeMoment, purge } from '@swanflowy/core';
import { reveal } from '../address.ts';
import { outline, useOutlineVersion } from '../data/engine.ts';
import { Empty } from '../Empty.tsx';
import { restoreFromTrash } from '../outline/actions.ts';
import { nameOf } from '../outline/names.ts';
import { toast } from '../ui.ts';
import { Veil } from '../Veil.tsx';

type Review = { version: number; ids: string[]; count: number; name?: string };

function Confirm({ review, close }: { review: Review; close: () => void }) {
  const { version, ids, count, name } = review;
  const stale = version !== outline.searchVersion;
  const forever = () => {
    // A change can arrive before the dialog has redrawn. Never expand the set the writer reviewed.
    if (version !== outline.searchVersion) return;
    for (const id of ids) if (outline.get(id)) outline.run(purge(outline, id), { undo: false });
    close();
  };
  return (
    <Veil close={close}>
      <div role="dialog" className="dialog ask stack" aria-labelledby="confirm-delete" aria-describedby="delete-details">
        <h2 id="confirm-delete" style={{ overflowWrap: 'anywhere' }}>{name ? `Delete “${name}” forever?` : 'Empty trash?'}</h2>
        {stale ? <p id="delete-details" role="alert">The outline changed. Review Trash again before deleting.</p>
          : <p id="delete-details">This permanently removes {count.toLocaleString()} {count === 1 ? 'item and its contents' : 'items and their contents'} from all your devices. This cannot be undone.</p>}
        <div className="buttons">
          <button key={stale ? 'close' : 'cancel'} autoFocus onClick={close}>{stale ? 'Close' : 'Cancel'}</button>
          {!stale && <button className="danger" aria-label={name ? `Really delete: ${name}` : 'Really delete'} onClick={forever}>Really delete</button>}
        </div>
      </div>
    </Veil>
  );
}

export function Trash() {
  useOutlineVersion();
  // Content and placement matter, but a sync acknowledgment alone does not change the review.
  const version = outline.searchVersion;
  const [review, setReview] = useState<Review | null>(null);
  const items = outline.trash();
  return (
    // Veil ignores a second tap. Keep it from moving focus onto the delete button first.
    <div className="page trash" onMouseDown={review ? (e) => e.preventDefault() : undefined}>
      <h1>Trash</h1>
      {items.length === 0 ? <Empty title="The trash is empty">Deleted bullets wait here until you restore them or delete them forever.</Empty>
        : <div className="page-actions"><button onClick={() => setReview({
            version, ids: outline.trash(true).map((n) => n.id), count: items.length,
          })}>Empty trash</button></div>}
      {items.map((n) => {
        const shown = outline.content(n.id) ?? n;
        const inside = n.mirrorOf ? 0 : [...outline.walk(n.id)].length;
        const name = nameOf(shown.id);
        return (
          <div className="entry" key={n.id}>
            <div className="what">
              <span>{name}{n.mirrorOf && ' (mirror)'}</span>
              <small>{[inside && `${inside} inside`, describeMoment(n.deleted!)].filter(Boolean).join('  ·  ')}</small>
            </div>
            <button aria-label={`Restore: ${name}`} onClick={() => { restoreFromTrash(n.id); toast('Restored', { label: 'Show', run: () => reveal(n.id) }); }}>Restore</button>
            <button aria-label={`Delete forever: ${name}`} onClick={() => setReview({ version, ids: [n.id], count: 1, name })}>Delete forever</button>
          </div>
        );
      })}
      {review && <Confirm review={review} close={() => setReview(null)} />}
    </div>
  );
}
