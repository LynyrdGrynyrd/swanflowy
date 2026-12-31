import { useRef } from 'react';
import { NotebookPen } from 'lucide-react';
import { addTo, NOTES } from '@swanflowy/core';
import { openBullet } from '../address.ts';
import { outline } from '../data/engine.ts';
import { focusLater, run } from '../screen.ts';
import { NameForm } from './NameForm.tsx';
import { useFormDraft } from './DraftRecovery.tsx';

/** Makes an ordinary bullet in the notes, and begins to write in it. A star puts it in the menu, when its owner wants it there. */
export function NewNotebook() {
  const field = useRef<HTMLInputElement>(null);
  const { value, update, forget, note, available } = useFormDraft('notebook', () => field.current?.focus());
  if (!outline.children(NOTES).length && !value.text && !available) return null;
  const add = (text: string) => {
    const { drafts, ids } = addTo(outline, NOTES, [{ text, children: [{ text: '', children: [] }] }]);
    if (!run(drafts)) return;
    forget();
    openBullet(ids[0]!);
    focusLater({ id: outline.children(ids[0]!)[0]! });
  };
  return <div className="keep">
    <NameForm label="Name of the notebook" act="Add" done={add} cancel={() => forget(false)} recovery={note} field={{
      ref: field, placeholder: 'Recipes', autoCapitalize: 'words', value: value.text,
      onChange: (e) => update({ text: e.target.value }),
      onFocus: (e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length),
    }}><NotebookPen size={16} />New notebook</NameForm>
  </div>;
}
