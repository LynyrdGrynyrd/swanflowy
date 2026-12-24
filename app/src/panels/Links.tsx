import type { Services } from '@swanflowy/core';
import { openSettings } from '../address.ts';
import { fail } from '../ui.ts';
import { ServerPart, type OnServer } from './Part.tsx';

/** A server before version 0.13 has no such thing, and then neither has this page. */
export function Links({ now, send }: OnServer<Services>) {
  const change = (to: Partial<Services>) => void send({ json: to }).catch(fail);
  return (
    <ServerPart title="Links" value={now} now={({ titles }) => (titles ? 'On' : 'Off')}>
      {({ titles, tags, canTag, problem }) => (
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
    </ServerPart>
  );
}
