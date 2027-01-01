import { useRef } from 'react';
import { NotebookPen } from 'lucide-react';
import { addTo, NOTES } from '@swanflowy/core';
import { openBullet } from '../address.ts';
import { outline } from '../data/engine.ts';
import { focusLater, run } from '../screen.ts';
import { toast } from '../ui.ts';
import { NameForm } from './NameForm.tsx';
import { useFormDraft } from './DraftRecovery.tsx';
import { notesInTrash, RESTORE_NOTES } from './notesDestination.ts';

/** Only for a name left unfinished in an older version. It becomes an ordinary bullet in Notes. */
export function NewNotebook() {
  const field = useRef<HTMLInputElement>(null);
  const { value, update, forget, note, resume } = useFormDraft('notebook', () => field.current?.focus());
  if (!value.at && !resume) return null;
  const add = (text: string) => {
    if (notesInTrash()) return toast(RESTORE_NOTES);
    const { drafts, ids } = addTo(outline, NOTES, [{ text, children: [{ text: '', children: [] }] }]);
    if (!run(drafts)) return;
    forget();
    openBullet(ids[0]!);
    focusLater({ id: outline.children(ids[0]!)[0]! });
  };
  return <div className="keep">
    <NameForm label="Name of the notebook" act="Add" done={add} cancel={() => forget(false)} recovery={note} resume={resume} field={{
      ref: field, placeholder: 'Recipes', autoCapitalize: 'words', value: value.text,
      onChange: (e) => update({ text: e.target.value }),
      onFocus: (e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length),
    }}><NotebookPen size={16} />Resume notebook</NameForm>
  </div>;
}
