/** What the keys are called on this computer, and which of them stand for the same thing. */

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

export const MOD = isMac ? '⌘' : 'Ctrl+';
export const ALT = isMac ? '⌥' : 'Alt+';
export const SHIFT = isMac ? '⇧' : 'Shift+';
/** With an arrow, in the words of the help page. */
export const MOVE = isMac ? '⌘/⌥ ⇧' : 'Alt Shift';
/** To open a bullet. */
export const OPEN = isMac ? '⌘.' : 'Alt+→';
/** Open a bullet and go up, in the words of the help page. */
export const IN_OUT = isMac ? '⌘ . ,' : 'Alt → ←';

interface Keys { metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }

/** Ctrl, or Cmd on a Mac. */
export const hasMod = (e: Keys) => (isMac ? e.metaKey : e.ctrlKey);
/** Held together with an arrow to move a bullet. */
export const hasMove = (e: Keys) => e.shiftKey && (e.altKey || (isMac && e.metaKey));

/** On a Mac, Option and an arrow go through a text word by word. Other outliners use these keys there. */
const eitherKey = (mac: string, other: string) => (e: Keys & { key: string }) =>
  !e.shiftKey && (isMac ? e.metaKey && !e.altKey && e.key === mac : e.altKey && !e.ctrlKey && e.key === other);
export const opens = eitherKey('.', 'ArrowRight');
export const goesUp = eitherKey(',', 'ArrowLeft');

const WITHOUT_TEXT = ['checkbox', 'radio', 'range', 'file'];
/** Whether this is a field that takes text, and so has its own undo and copy. The text of a bullet has ours. */
export const isTyping = (at: EventTarget | null) =>
  at instanceof HTMLTextAreaElement || (at instanceof HTMLInputElement && !WITHOUT_TEXT.includes(at.type));
