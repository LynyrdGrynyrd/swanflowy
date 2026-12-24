import { Heart } from 'lucide-react';
import { addTo, GOALS, MOMENTS, nodeLink, openList, ROOT, VALUES } from '@swanflowy/core';
import { go } from '../address.ts';
import { outline } from '../data/engine.ts';
import { run } from '../screen.ts';
import { useStore } from '../store.ts';
import { ui } from '../ui.ts';
import { nameOf } from '../outline/names.ts';
import { Veil } from './overlays.tsx';
import { FIXED } from './places.ts';

const close = () => ui.set({ addPage: false });

/** One of yours and one of the two of you, each with a place to write. Both can be renamed or deleted. */
const BEGINNING = ['Mine', 'Ours'].map((text) => ({ text, kind: 'h2' as const, children: [{ text: '', children: [] }] }));

function addList(id: string) {
  // One that was deleted comes back with what was in it.
  run(outline.get(id) ? openList(outline, id) : addTo(outline, id, BEGINNING).drafts);
  close();
  go(nodeLink(id));
}

function addMoments(e: React.FormEvent<HTMLFormElement>) {
  e.preventDefault();
  const name = String(new FormData(e.currentTarget).get('name')).trim();
  if (!name) return;
  const { drafts, ids } = addTo(outline, MOMENTS, [{ text: name, children: [] }]);
  run(drafts);
  close();
  go(nodeLink(ids[0]!));
}

/** Pages that not everybody wants. */
export function AddPage() {
  const open = useStore(ui, (s) => s.addPage);
  if (!open) return null;
  return (
    <Veil close={close}>
      <div className="dialog add-page" role="dialog" aria-label="Add a page" tabIndex={-1} ref={(el) => el?.focus()}>
        {[GOALS, VALUES].filter((id) => !outline.children(ROOT).includes(id)).map((id) => {
          const { icon: Icon, about } = FIXED[id]!;
          return <button key={id} onClick={() => addList(id)}><Icon size={20} /><span><b>{nameOf(id)}</b><small>{about}</small></span></button>;
        })}
        <form onSubmit={addMoments}>
          <Heart size={20} />
          <label><b>Moments</b><small>Little things about someone to keep for later, with photos and your voice: a child, a partner, a friend. Everyone gets a page.</small>
            <span><input name="name" required maxLength={60} autoComplete="off" autoCapitalize="words" placeholder="Their name" /><button className="primary">Add</button></span>
          </label>
        </form>
      </div>
    </Veil>
  );
}
