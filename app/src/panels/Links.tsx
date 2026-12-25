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
          <p>When you save the address of a page as an idea, your server opens it once and puts the title there.</p>
          <label className="switch"><input type="checkbox" checked={titles && tags === true} disabled={!titles || (!canTag && !tags)} onChange={(e) => change({ tags: e.target.checked })} />Add a tag and a line about it</label>
          <p>For that, the words of the page, and nothing else, go to OpenAI, which may keep them for up to 30 days. Links that you saved before get them too.</p>
          {!canTag && <div className="buttons"><button onClick={() => openSettings('Voice notes')}>Add a key from OpenAI</button></div>}
          {titles && tags && problem && <p className="error">Last time: {problem}</p>}
        </>
      )}
    </ServerPart>
  );
}
