import { useEffect } from 'react';
import { LOOK_UP_IDS, LOOK_UPS, type LookUpId, type Services } from '@swanflowy/core';
import { rememberLookUps } from '../lookups.ts';
import { Connection, ServerPart, type OnServer } from './Part.tsx';

const AWAY = 'Use the address that also works when you are away: the links go there.';
const ABOUT: Record<LookUpId, { what: string; link: string; example: string; keyName: string; about: React.ReactNode }> = {
  paperless: {
    what: 'Paperless-ngx is an archive for documents that you run yourself.', link: 'a link to the document there; the document stays where it is', example: 'https://paperless.example.com', keyName: 'Token',
    about: <>You find it in Paperless under <i>My Profile</i>. {AWAY}</>,
  },
  mealie: {
    what: 'Mealie is a recipe book that you run yourself.', link: 'a link to the recipe there; the recipe stays where it is', example: 'https://mealie.example.com', keyName: 'API token',
    about: <>Make one in Mealie, in your profile under <i>API Tokens</i>. {AWAY}</>,
  },
  homebox: {
    what: 'Homebox is a list of the things in your home that you run yourself.', link: 'a link to the thing there; what you know of it stays where it is', example: 'https://homebox.example.com', keyName: 'API key',
    about: <>Make one in Homebox, under <i>Profile</i> and <i>API Keys</i>. Set an expiration date that is far away: without one, it ends after 30 days. {AWAY}</>,
  },
  linkding: {
    what: 'Linkding keeps bookmarks, and you run it yourself.', link: 'a link to the page there; the bookmark stays where it is', example: 'https://linkding.example.com', keyName: 'API token',
    about: <>Make one in Linkding, under <i>Settings</i> and <i>Integrations</i>.</>,
  },
};

/** Where things are looked up. An older server does not know all of them, and then neither does this page. */
export function LookUps({ now, send }: OnServer<Services>) {
  useEffect(() => { if (now) rememberLookUps(now); }, [now]);
  return LOOK_UP_IDS.map((id) => {
    const { what, link, about, ...connection } = ABOUT[id];
    return (
      <ServerPart key={id} title={LOOK_UPS[id]} value={now && (now[id] ?? false)} now={({ url }) => (url ? new URL(url).host : 'Off')}>
        {(kept) => (
          <>
            <p>{what} Type <code>[[</code> and a few words in a bullet, and choose <i>Find … in {LOOK_UPS[id]}</i>. That puts {link}.</p>
            <Connection kept={kept} send={(to) => send({ json: { [id]: to } })} {...connection} about={<>{about} The {connection.keyName.replace('API ', '').toLowerCase()} stays on your server.</>} />
          </>
        )}
      </ServerPart>
    );
  });
}
