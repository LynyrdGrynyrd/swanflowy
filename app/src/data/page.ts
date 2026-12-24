import { nodesOnPage, titleOf, toPage } from '@swanflowy/core';
import { outline } from './engine.ts';
import { base64, fileName, lighter, loadFile, saveFile, showsInline } from './files.ts';

/** What still goes with a mail, all files together. */
const MOST = 18 * 1024 * 1024;

/** Gives a bullet with all that is in it to somebody else, as one file that every browser opens. `missing` files are not in it. */
export async function sharePage(id: string, showDone: boolean): Promise<{ saved: boolean; missing: number }> {
  const files = new Map([...nodesOnPage(outline, id, showDone)].flatMap((n) => n.files.map((f) => [f.hash, f])));
  const contents = new Map<string, string>();
  let size = 0;
  for (const [hash, ref] of files) {
    const blob = await loadFile(ref, false).catch(() => null);
    const shown = blob && showsInline(ref) ? await lighter(blob) : blob;
    if (!shown || size + shown.size > MOST) continue;
    size += shown.size;
    const type = showsInline(ref) ? 'image/jpeg' : /^[\w.+-]+\/[\w.+-]+$/.test(ref.type) ? ref.type : 'application/octet-stream';
    contents.set(hash, `data:${type};base64,${await base64(shown)}`);
  }
  const name = titleOf(outline.content(id)!.text) || 'Page';
  const page = toPage(outline, id, { showDone, contents: (f) => contents.get(f.hash) });
  return { saved: await saveFile(`${name.slice(0, 80)}.html`, new Blob([page], { type: 'text/html' })), missing: files.size - contents.size };
}
