import { NotebookPen } from 'lucide-react';
import { addTo, NOTES } from '@swanflowy/core';
import { openBullet } from '../address.ts';
import { outline } from '../data/engine.ts';
import { nameOf } from '../outline/names.ts';
import { focusLater, run } from '../screen.ts';
import { toast } from '../ui.ts';
import { NameForm } from './NameForm.tsx';

/** Makes an ordinary bullet in the notes, with a star, and begins to write in it. The star puts it in the menu, wherever it is among the notes. */
export function NewNotebook() {
  const add = (text: string) => {
    const { drafts, ids } = addTo(outline, NOTES, [{ text, starred: Date.now(), children: [{ text: '', children: [] }] }]);
    run(drafts);
    openBullet(ids[0]!);
    focusLater({ id: outline.children(ids[0]!)[0]! });
    toast(`${nameOf(ids[0]!)} is in the menu now, under Starred`);
  };
  return <NameForm label="Name of the notebook" field={{ placeholder: 'Recipes', autoCapitalize: 'words' }} act="Add" done={add}><NotebookPen size={16} />New notebook</NameForm>;
}
