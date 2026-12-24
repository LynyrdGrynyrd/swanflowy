import { useEffect } from 'react';
import type { Services } from '@swanflowy/core';
import { openSettings } from '../address.ts';
import { api } from '../data/engine.ts';
import { createStore, useStore } from '../store.ts';
import { fail } from '../ui.ts';
import { Part } from './Part.tsx';

const store = createStore<{ now: Services | null }>({ now: null });

/** Also when the keys have changed: one of them may be for this. */
export function loadServices() {
  api.json<Services>('/api/services').then((now) => store.set({ now }), () => store.set({ now: null }));
}

/** A server before version 0.13 has no such thing, and then neither has this page. */
export function Links() {
  const services = useStore(store, (s) => s.now);
  useEffect(loadServices, []);
  if (!services) return null;
  const { titles, tags, canTag, problem } = services;
  const change = (to: Partial<Services>) => void api.json<Services>('/api/services', { json: to }).then((now) => store.set({ now }), fail);
  return (
    <Part title="Links" now={titles ? 'On' : 'Off'}>
      {() => (
        <>
          <label className="switch"><input type="checkbox" checked={titles} onChange={(e) => change({ titles: e.target.checked })} />Look up what a page is called</label>
          <p>When you save the address of a page as an idea, your server opens that page once, and writes its title in place of the address. The site sees a visit from your server, without your name. Pages in your own network are never opened, and neither is anything from your journal, your moments or <i>Private</i>.</p>
          <label className="switch"><input type="checkbox" checked={titles && tags === true} disabled={!titles || (!canTag && !tags)} onChange={(e) => change({ tags: e.target.checked })} />Add a tag and a line about it</label>
          <p>For that, the words of the page go to OpenAI, which may keep them for up to 30 days. Nothing of yours goes along: not the address, your notes or your tags. Links that you saved before get them too, unless they have a tag or a note already. All of it can be undone, under <i>Agents</i>.</p>
          {!canTag && <p>This needs a key from OpenAI, the same as for voice notes.</p>}
          {!canTag && <div className="buttons"><button onClick={() => openSettings('Voice notes')}>Add a key</button></div>}
          {titles && tags && problem && <p className="error">Last time: {problem}</p>}
        </>
      )}
    </Part>
  );
}
