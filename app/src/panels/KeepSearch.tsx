import { Star } from 'lucide-react';
import { addTo, link, NOTES, searchLink, searchOf } from '@swanflowy/core';
import { reveal } from '../address.ts';
import { outline, useOutlineVersion } from '../data/engine.ts';
import { undo } from '../outline/actions.ts';
import { nameOf } from '../outline/names.ts';
import { toast } from '../ui.ts';
import { NameForm } from './NameForm.tsx';
import { notesInTrash, RESTORE_NOTES } from './notesDestination.ts';

/** Makes an ordinary bullet with a star that is a link to this search. From the menu, that opens the search. */
export function KeepSearch({ query, root, isEmpty }: { query: string; root: string; isEmpty: boolean }) {
  useOutlineVersion();
  const to = searchLink(query, root);
  // To give it another name, or to let it go.
  const kept = [...outline.walkMarked()].find((n) => n.starred !== null && searchOf(n.text) === to);
  if (kept) return <button onClick={() => reveal(kept.id)}><Star size={14} fill="currentColor" />Kept as “{nameOf(kept.id)}”</button>;
  if (isEmpty) return null;
  const keep = (name: string) => {
    if (notesInTrash()) return toast(RESTORE_NOTES);
    const { drafts, ids } = addTo(outline, NOTES, [{ text: link(name, to), starred: Date.now(), children: [] }], 'last');
    outline.run(drafts);
    toast(`“${nameOf(ids[0]!)}” is in the menu now, under Starred`, { label: 'Undo', run: undo });
  };
  return <NameForm label="Name of this search" field={{ defaultValue: query.trim() }} act="Keep" done={keep}><Star size={14} />Keep this search</NameForm>;
}
