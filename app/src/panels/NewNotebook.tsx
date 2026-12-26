import { useState } from 'react';
import { NotebookPen } from 'lucide-react';
import { addTo, NOTES } from '@swanflowy/core';
import { openBullet } from '../address.ts';
import { outline } from '../data/engine.ts';
import { nameOf } from '../outline/names.ts';
import { run } from '../screen.ts';
import { toast } from '../ui.ts';

/** Makes an ordinary bullet in the notes, with a star. That puts it in the menu, wherever it is among the notes. */
export function NewNotebook() {
  const [isNaming, setNaming] = useState(false);
  if (!isNaming) return <button onClick={() => setNaming(true)}><NotebookPen size={16} />New notebook</button>;

  const add = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const text = String(new FormData(e.currentTarget).get('name')).trim();
    const { drafts, ids } = addTo(outline, NOTES, [{ text, starred: Date.now(), children: [] }]);
    run(drafts);
    openBullet(ids[0]!);
    toast(`${nameOf(ids[0]!)} is in the menu now, under Starred`);
  };
  return (
    <form onSubmit={add}>
      <input name="name" required pattern=".*\S.*" title="A name, such as Recipes" maxLength={60} autoFocus autoComplete="off" autoCapitalize="words" placeholder="Recipes" aria-label="Name of the notebook"
        onKeyDown={(e) => e.key === 'Escape' && setNaming(false)} />
      <button className="primary">Add</button>
    </form>
  );
}
