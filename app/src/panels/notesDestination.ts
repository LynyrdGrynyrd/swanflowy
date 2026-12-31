import { insideNamed, NOTES, ROOT } from '@swanflowy/core';
import { outline } from '../data/engine.ts';

/** A first entry can create Notes. Bringing it back from Trash is a separate choice. */
export const notesInTrash = () => !!outline.get(NOTES) && outline.isDeleted(NOTES);
export const RESTORE_NOTES = 'Notes is in Trash. Open Notes and choose Restore Notes first.';

/** An existing car can still be in Home. Check both the list and the original behind a mirror. */
export function carList(name: string) {
  for (const parent of [NOTES, ROOT]) {
    if (outline.isDeleted(parent)) continue;
    const id = insideNamed(outline, parent, name);
    if (id && !outline.isDeleted(id)) return id;
  }
}
