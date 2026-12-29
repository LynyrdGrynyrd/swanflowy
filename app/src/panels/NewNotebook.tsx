import { NotebookPen } from 'lucide-react';
import { addTo, NOTES } from '@swanflowy/core';
import { openBullet } from '../address.ts';
import { outline } from '../data/engine.ts';
import { focusLater, run } from '../screen.ts';
import { NameForm } from './NameForm.tsx';

/** Makes an ordinary bullet in the notes, and begins to write in it. A star puts it in the menu, when its owner wants it there. */
export function NewNotebook() {
  const add = (text: string) => {
    const { drafts, ids } = addTo(outline, NOTES, [{ text, children: [{ text: '', children: [] }] }]);
    run(drafts);
    openBullet(ids[0]!);
    focusLater({ id: outline.children(ids[0]!)[0]! });
  };
  return <NameForm label="Name of the notebook" field={{ placeholder: 'Recipes', autoCapitalize: 'words' }} act="Add" done={add}><NotebookPen size={16} />New notebook</NameForm>;
}
