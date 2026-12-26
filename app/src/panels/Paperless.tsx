import { useEffect, useState } from 'react';
import type { Services } from '@swanflowy/core';
import { rememberPaperless } from '../paperless.ts';
import { fail, toast } from '../ui.ts';
import { AskForm, ServerPart, type OnServer } from './Part.tsx';

/** Where documents are looked up. A server before version 0.17 has no such thing, and then neither has this page. */
export function Paperless({ now, send }: OnServer<Services>) {
  const [changing, change] = useState(false);
  useEffect(() => { if (now) rememberPaperless(now); }, [now]);
  const connect = async (paperless: Record<string, string> | null) => {
    await send({ json: { paperless } });
    change(false);
    toast(paperless ? 'Connected' : 'Turned off');
  };
  return (
    <ServerPart title="Paperless" value={now && (now.paperless ?? false)} now={({ url }) => (url ? new URL(url).host : 'Off')}>
      {({ url, hasKey }) => (
        <>
          <p>Paperless-ngx is an archive for documents that you run yourself. Type <code>[[</code> and a few words in a bullet, and choose <i>Find … in Paperless</i>. That puts a link to the document there; the document stays where it is.</p>
          {url && !changing ? (
            <div className="buttons"><button onClick={() => change(true)}>Change</button><button onClick={() => void connect(null).catch(fail)}>Turn off</button></div>
          ) : (
            <AskForm label="Connect" send={({ key, ...rest }) => connect({ ...rest, ...(key ? { key } : {}) })} close={changing ? () => change(false) : null}>
              <label>Address<input name="url" type="url" required autoFocus={changing} defaultValue={url} placeholder="https://paperless.example.com" /></label>
              <label>Token<input name="key" type="password" autoComplete="off" placeholder={hasKey ? 'Saved on your server' : ''} /></label>
              <p>You find it in Paperless under <i>My Profile</i>. Use the address that also works when you are away: the links go there. The token stays on your server.</p>
            </AskForm>
          )}
        </>
      )}
    </ServerPart>
  );
}
