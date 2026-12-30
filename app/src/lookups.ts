import { LOOK_UP_IDS, type LookUpId, type Services } from '@swanflowy/core';
import { api, connected } from './data/engine.ts';
import { save, saved } from './ui.ts';

/** The apps to look in. That is remembered, so that a list that opens while typing never waits for the server. */
export const lookUps = (): LookUpId[] => (connected() ? LOOK_UP_IDS.filter((id) => saved(id) === 'yes') : []);
/** An older server says nothing of some of them. */
export const rememberLookUps = (services: Services) => {
  for (const id of LOOK_UP_IDS) save(id, services[id]?.url ? 'yes' : 'no');
};

/** One may have been set up, or turned off, on another device. */
export function askForLookUps() {
  if (connected()) return api.json<Services>('/api/services', { timeout: 5000 }).then(rememberLookUps, () => {});
}
