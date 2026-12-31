import { useState } from 'react';
import { NotebookPen } from 'lucide-react';
import { addTo, NOTES } from '@swanflowy/core';
import { openBullet } from '../address.ts';
import { localDrafts, outline } from '../data/engine.ts';
import { focusLater, run } from '../screen.ts';
import { NameForm } from './NameForm.tsx';

/** Makes an ordinary bullet in the notes, and begins to write in it. A star puts it in the menu, when its owner wants it there. */
export function NewNotebook() {
  const [name, setName] = useState(localDrafts.forms.notebook ?? '');
  const write = (text: string) => {
    localDrafts.forms.notebook = text;
    setName(text);
  };
  const add = (text: string) => {
    const { drafts, ids } = addTo(outline, NOTES, [{ text, children: [{ text: '', children: [] }] }]);
    if (!run(drafts)) return;
    write('');
    openBullet(ids[0]!);
    focusLater({ id: outline.children(ids[0]!)[0]! });
  };
  return <NameForm label="Name of the notebook" act="Add" done={add} cancel={() => write('')} field={{
    placeholder: 'Recipes', autoCapitalize: 'words', value: name,
    onChange: (e) => write(e.target.value),
    onFocus: (e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length),
  }}><NotebookPen size={16} />New notebook</NameForm>;
}
