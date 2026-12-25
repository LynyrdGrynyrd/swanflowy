import { useState, useSyncExternalStore } from 'react';
import { Star } from 'lucide-react';
import { addTo, link, ROOT, searchLink, searchOf } from '@swanflowy/core';
import { reveal } from '../address.ts';
import { outline } from '../data/engine.ts';
import { undo } from '../outline/actions.ts';
import { nameOf } from '../outline/names.ts';
import { toast } from '../ui.ts';

/** Makes an ordinary bullet with a star that is a link to this search. From the menu, that opens the search. */
export function KeepSearch({ query, root, isEmpty }: { query: string; root: string; isEmpty: boolean }) {
  const [isNaming, setNaming] = useState(false);
  useSyncExternalStore(outline.subscribe, () => outline.version);
  const to = searchLink(query, root);
  // To give it another name, or to let it go.
  const kept = [...outline.walkMarked()].find((n) => n.starred !== null && searchOf(n.text) === to);
  if (kept) return <button onClick={() => reveal(kept.id)}><Star size={14} fill="currentColor" />Kept as “{nameOf(kept.id)}”</button>;
  if (isEmpty) return null;
  if (!isNaming) return <button onClick={() => setNaming(true)}><Star size={14} />Keep this search</button>;

  const keep = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const text = link(String(new FormData(e.currentTarget).get('name')), to);
    const { drafts, ids } = addTo(outline, ROOT, [{ text, starred: Date.now(), children: [] }], 'last');
    outline.run(drafts);
    toast(`“${nameOf(ids[0]!)}” is in the menu now, under Starred`, { label: 'Undo', run: undo });
  };
  return (
    <form onSubmit={keep}>
      <input name="name" required maxLength={60} autoFocus autoComplete="off" aria-label="Name of this search" defaultValue={query.trim()} onFocus={(e) => e.target.select()}
        onKeyDown={(e) => e.key === 'Escape' && setNaming(false)} />
      <button className="primary">Keep</button>
    </form>
  );
}
