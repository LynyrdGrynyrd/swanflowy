import { useEffect, useRef, useState } from 'react';
import { Bookmark } from 'lucide-react';
import { formatDate, ROOT, toJournalTable, toOpml, toText } from '@swanflowy/core';
import { isNative } from '../data/api.ts';
import { outline } from '../data/engine.ts';
import { saveFile } from '../data/files.ts';
import { write } from '../outline/commands.ts';
import { fail } from '../ui.ts';
import { useCopy } from './OnlyHere.tsx';

export function Export() {
  const day = () => formatDate(new Date());
  const top = () => outline.children(ROOT);
  const { busy, copy } = useCopy();
  const safe = useKept();
  return (
    <>
      <p>A copy has everything in it: bullets, journal, trash, photos and files. Keep it somewhere else than on this device. Anyone who has the file can read it.</p>
      {safe !== null && <p>{safe ? 'Android keeps what is in this app, also when space runs low.' : 'Android may clear this app when space runs low, so a copy matters.'}</p>}
      <div className="buttons"><button className="primary" disabled={busy !== ''} onClick={() => void copy()}>{busy || 'Save a copy'}</button></div>
      <p>For other apps, there are only the bullets, without files:</p>
      <div className="buttons">
        <button onClick={() => void saveFile(`swanflowy-${day()}.opml`, new Blob([toOpml(outline, top())], { type: 'text/x-opml' })).catch(fail)}>Export OPML</button>
        <button onClick={() => void saveFile(`swanflowy-${day()}.txt`, new Blob([toText(outline, top())], { type: 'text/plain' })).catch(fail)}>Export text</button>
      </div>
      <p>For a spreadsheet, there is the journal, with a line for each day. Swanflowy can read that file again. Photos, files, voice notes and stars are not in it.</p>
      <div className="buttons">
        <button onClick={() => void saveFile(`swanflowy-journal-${day()}.csv`, new Blob([toJournalTable(outline)], { type: 'text/csv' })).catch(fail)}>Export the journal</button>
      </div>
    </>
  );
}

/** Whether Android agreed not to clear what this app stores. The app asks at each start. Null where that is not the question. */
function useKept(): boolean | null {
  const [kept, setKept] = useState<boolean | null>(null);
  useEffect(() => {
    if (isNative) void (navigator.storage?.persisted?.() ?? Promise.resolve(false)).then(setKept, () => setKept(false));
  }, []);
  return kept;
}

/** A bookmark that opens quick add with the page you are reading: its title, its address, and what you selected in it. */
const bookmark = () => `javascript:${encodeURIComponent(`(() => {
  const text = [document.title, location.href, String(getSelection()).slice(0, 5000)].filter(Boolean).join('\\n');
  open('${location.origin}/#/add?as=note&text=' + encodeURIComponent(text));
})()`)}`;

export function Clipper() {
  const link = useRef<HTMLAnchorElement>(null);
  // React does not let such an address through by itself.
  useEffect(() => link.current?.setAttribute('href', bookmark()), []);
  // The window of the installed app has no bookmarks bar to drag it to.
  const inBrowser = matchMedia('(display-mode: browser)').matches;
  return (
    <>
      <p>
        {inBrowser ? 'Drag this to your bookmarks bar. Or press it, and paste what it copies as the address of a new bookmark.' : 'Open Swanflowy in a tab of your browser. This place then has a button to drag to your bookmarks bar.'}
        {' '}On any page, it opens quick add with the title, the link, and the text you selected.
      </p>
      {inBrowser && (
        <div className="buttons">
          <a ref={link} className="bookmark" onClick={(e) => { e.preventDefault(); void write(bookmark(), 'Copied. Paste it as the address of a new bookmark.'); }}><Bookmark size={16} />Save to Swanflowy</a>
        </div>
      )}
    </>
  );
}
