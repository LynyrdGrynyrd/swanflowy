import { fileName, filesOnPage, titleOf, toPage } from '@swanflowy/core';
import { outline } from './engine.ts';
import { base64, lighter, loadFile, saveFile, showsInline } from './files.ts';
import { writeZip } from './zip.ts';

/** What still goes with a mail, all files together. */
const MOST = 18 * 1024 * 1024;

/** What a .zip can hold, and a little less. */
const MOST_ZIPPED = 4_000_000_000;

/** `missing` files are not in it. */
type Shared = Promise<{ saved: boolean; missing: number }>;
const nameFor = (id: string) => fileName(titleOf(outline.content(id)!.text) || 'Page').slice(0, 80);

type OnPage = ReturnType<typeof filesOnPage> extends Map<string, infer F> ? F : never;

/** The files that this device can get, one after the other. It can take minutes, so it says how far it is. */
async function* readFiles(files: OnPage[], tell: (text: string) => void) {
  for (const [i, file] of files.entries()) {
    if (i % 10 === 0) tell(`Reading file ${i + 1} of ${files.length}…`);
    const blob = await loadFile(file.ref, false).catch(() => null);
    if (blob) yield { ...file, blob };
  }
}

/** Gives a bullet with all that is in it to somebody else, as one file that every browser opens. */
export async function sharePage(id: string, showDone: boolean, tell: (text: string) => void): Shared {
  const files = [...filesOnPage(outline, id, showDone).values()];
  const contents = new Map<string, string>();
  let size = 0;
  for await (const { ref, blob } of readFiles(files, tell)) {
    const shown = showsInline(ref) ? await lighter(blob) : blob;
    if (!shown || size + shown.size > MOST) continue;
    size += shown.size;
    const type = showsInline(ref) ? 'image/jpeg' : /^[\w.+-]+\/[\w.+-]+$/.test(ref.type) ? ref.type : 'application/octet-stream';
    contents.set(ref.hash, `data:${type};base64,${await base64(shown)}`);
  }
  const page = toPage(outline, id, { showDone, contents: (f) => contents.get(f.hash) });
  return { saved: await saveFile(`${nameFor(id)}.html`, new Blob([page], { type: 'text/html' })), missing: files.length - contents.size };
}

/** The same with every file as it is, in a folder next to the page. */
export async function shareAll(id: string, showDone: boolean, tell: (text: string) => void): Shared {
  const files = [...filesOnPage(outline, id, showDone).values()];
  if (files.reduce((sum, { ref }) => sum + ref.size, 0) > MOST_ZIPPED) throw new Error('That is more than 4 GB, too much for one file. Share a part of it.');
  const packed: { name: string; blob: Blob }[] = [];
  const places = new Map<string, string>();
  for await (const { ref, name, blob } of readFiles(files, tell)) {
    packed.push({ name: `files/${name}`, blob });
    places.set(ref.hash, `files/${encodeURIComponent(name)}`);
  }
  tell('Saving…');
  const page = toPage(outline, id, { showDone, contents: (f) => places.get(f.hash) });
  const zip = await writeZip([{ name: `${nameFor(id)}.html`, blob: new Blob([page]) }, ...packed]);
  return { saved: await saveFile(`${nameFor(id)}.zip`, zip), missing: files.length - packed.length };
}
