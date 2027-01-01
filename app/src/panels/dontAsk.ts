import { redraw, save, saved } from '../ui.ts';

/** What this device was told not to ask any more: the ids of people, and a page with its year. */
export const off = () => new Set(saved('dontAsk')?.split(' '));
export const isOff = (key: string) => off().has(key);
export function setOff(key: string, isOff: boolean) {
  const keys = off();
  keys[isOff ? 'add' : 'delete'](key);
  save('dontAsk', [...keys].join(' '));
  redraw();
}
