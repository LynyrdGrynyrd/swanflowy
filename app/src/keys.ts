/** What the keys are called on this computer, and which of them stand for the same thing. */

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

export const MOD = isMac ? '⌘' : 'Ctrl+';
export const ALT = isMac ? '⌥' : 'Alt+';
export const SHIFT = isMac ? '⇧' : 'Shift+';
/** With an arrow, in the words of the help page. */
export const MOVE = isMac ? '⌘/⌥ ⇧' : 'Alt Shift';

interface Keys { metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }

/** Ctrl, or Cmd on a Mac. */
export const hasMod = (e: Keys) => (isMac ? e.metaKey : e.ctrlKey);
/** Held together with an arrow to move a bullet. */
export const hasMove = (e: Keys) => e.shiftKey && (e.altKey || (isMac && e.metaKey));
