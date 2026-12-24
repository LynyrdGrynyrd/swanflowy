import { formatDate, fromCopy, ROOT, toCopy, toOpml, type Draft, type FileRef } from '@swanflowy/core';
import { disk, outline } from './engine.ts';
import { fileName, loadFile, saveFile, uploadNew } from './files.ts';
import { readZip, writeZip } from './zip.ts';

/** Everything in one .zip: the outline for Swanflowy, the same as OPML for other apps, and the attached files. */
const OUTLINE = 'swanflowy.json';

/** Saves a copy where the owner wants it. `missing` files could not be read. */
export async function saveCopy(tell: (text: string) => void): Promise<{ saved: boolean; missing: number }> {
  const files = [
    { name: OUTLINE, blob: new Blob([toCopy(outline)]) },
    { name: 'for-other-apps.opml', blob: new Blob([toOpml(outline, outline.children(ROOT))]) },
  ];
  const refs = [...new Map(outline.all().flatMap((n) => n.files.map((f) => [f.hash, f]))).values()];
  let missing = 0;
  for (const [i, ref] of refs.entries()) {
    if (i % 10 === 0) tell(`Reading file ${i + 1} of ${refs.length}…`);
    const blob = await loadFile(ref, false).catch(() => null);
    if (blob) files.push({ name: `files/${ref.hash}/${fileName(ref.name)}`, blob });
    else missing++;
  }
  tell('Saving…');
  return { saved: await saveFile(`swanflowy-${formatDate(new Date())}.zip`, await writeZip(files)), missing };
}

/** Puts what is in a copy and not here back in its place. */
export async function bringBack(zip: File, tell: (text: string) => void): Promise<{ bullets: number; damaged: number; missing: number }> {
  const entries = await readZip(zip);
  const main = entries.find((e) => e.name === OUTLINE);
  if (!main) throw new Error('That is not a copy that Swanflowy made');
  const { drafts, bullets, damaged } = fromCopy(outline, await (await main.read()).text());
  const packed = new Map(entries.map((e) => [e.name.split('/')[1], e]));
  const refs = new Map(drafts.flatMap(filesIn).map((f) => [f.hash, f]));
  let [i, missing] = [0, 0];
  for (const [hash, { type }] of refs) {
    if (i++ % 10 === 0) tell(`Reading file ${i} of ${refs.size}…`);
    const entry = packed.get(hash);
    if (entry) await disk.putBlob(hash, new Blob([await entry.read()], { type }), true);
    else missing++;
  }
  outline.run(drafts);
  if (refs.size) await uploadNew();
  return { bullets, damaged, missing };
}

const filesIn = (d: Draft): FileRef[] => (d.t === 'create' ? d.node.files : d.t === 'file+' ? [d.file] : []);
