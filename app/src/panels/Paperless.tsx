import { useEffect } from 'react';
import type { Services } from '@swanflowy/core';
import { rememberPaperless } from '../paperless.ts';
import { Connection, ServerPart, type OnServer } from './Part.tsx';

/** Where documents are looked up. A server before version 0.17 has no such thing, and then neither has this page. */
export function Paperless({ now, send }: OnServer<Services>) {
  useEffect(() => { if (now) rememberPaperless(now); }, [now]);
  return (
    <ServerPart title="Paperless" value={now && (now.paperless ?? false)} now={({ url }) => (url ? new URL(url).host : 'Off')}>
      {(kept) => (
        <>
          <p>Paperless-ngx is an archive for documents that you run yourself. Type <code>[[</code> and a few words in a bullet, and choose <i>Find … in Paperless</i>. That puts a link to the document there; the document stays where it is.</p>
          <Connection kept={kept} send={(paperless) => send({ json: { paperless } })} example="https://paperless.example.com" keyName="Token"
            about={<>You find it in Paperless under <i>My Profile</i>. Use the address that also works when you are away: the links go there. The token stays on your server.</>} />
        </>
      )}
    </ServerPart>
  );
}
