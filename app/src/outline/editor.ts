import { outline } from '../data/engine.ts';
import { attachDescription } from './aloud.ts';
import { caretIn } from './caret.ts';
import { attachClipboard } from './clipboard.ts';
import { attachPointer } from './pointer.ts';
import { attachFileKeys, attachSelectionKeys, attachTextKeys } from './shortcuts.ts';
import { activeSpot, type Area } from './spot.ts';
import { attachTyping } from './typing.ts';

/** Connects keyboard, pointer, clipboard and input events for everything inside the outline. */
export function attachEditor(root: HTMLElement): () => void {
  const off = new AbortController();
  const area: Area = { root, signal: off.signal, on: (type, fn) => root.addEventListener(type, fn, { signal: off.signal }) };
  outline.focusProbe = () => {
    const spot = activeSpot();
    const caret = spot && caretIn(spot.el);
    return spot && caret ? { id: spot.row.id, key: spot.row.key, field: spot.field, at: caret.start, to: caret.end } : null;
  };

  attachTyping(area);
  attachTextKeys(area);
  attachSelectionKeys(area);
  attachFileKeys(area);
  attachClipboard(area);
  attachPointer(area);
  attachDescription(area);
  return () => off.abort();
}
