import { fileName, formatDate, fromCopy, ROOT, toCopy, toOpml, type Draft, type FileRef } from '@swanflowy/core';
import { ApiError } from './api.ts';
import { api, connected, disk, outline } from './engine.ts';
import { hashOf, loadFile, saveFile, uploadNew } from './files.ts';
import { readZip, writeZip } from './zip.ts';

/** Everything in one .zip: the outline for Swanflowy, the same as OPML for other apps, and the attached files. */
const OUTLINE = 'swanflowy.json';

/** Whether a file is still what it was when it was attached. Its name says that, but browsers can only work it out over https. */
const isWhole = async (file: Blob, hash: string) => !crypto.subtle || (await hashOf(file).catch(() => null)) === hash;

/** Saves a copy where the owner wants it. `missing` files could not be read, or are damaged. */
export async function saveCopy(tell: (text: string) => void): Promise<{ saved: boolean; missing: string[] }> {
  const files = [
    { name: OUTLINE, blob: new Blob([toCopy(outline)]) },
    { name: 'for-other-apps.opml', blob: new Blob([toOpml(outline, outline.children(ROOT))]) },
  ];
  const refs = [...new Map(outline.all().flatMap((n) => n.files.map((f) => [f.hash, f]))).values()];
  const missing: string[] = [];
  for (const [i, ref] of refs.entries()) {
    if (i % 10 === 0) tell(`Reading file ${i + 1} of ${refs.length}…`);
    const blob = await loadFile(ref, false).catch(() => null);
    if (blob && (await isWhole(blob, ref.hash))) files.push({ name: `files/${ref.hash}/${fileName(ref.name)}`, blob });
    else missing.push(ref.name);
  }
  tell('Saving…');
  return { saved: await saveFile(`swanflowy-${formatDate(new Date())}.zip`, await writeZip(files)), missing };
}

/** Puts what is in a copy and not here back in its place. `files` are those of bullets that are here. */
export async function bringBack(zip: File, tell: (text: string) => void): Promise<{ bullets: number; files: number; damaged: number; damagedFiles: number; missing: number }> {
  const entries = await readZip(zip);
  const main = entries.find((e) => e.name === OUTLINE);
  if (!main) throw new Error('That is not a copy that Swanflowy made');
  const { drafts, bullets, damaged } = fromCopy(outline, await (await main.read()).text());
  const packed = new Map(entries.map((e) => [e.name.split('/')[1], e]));
  const refs = new Map(drafts.flatMap(filesIn).map((f) => [f.hash, f]));
  // A bullet can be here without its file, when the server lost that or it was damaged in the copy before this one.
  const here = new Map(outline.all().flatMap((n) => n.files).filter((f) => packed.has(f.hash) && !refs.has(f.hash)).map((f) => [f.hash, f]));
  if (here.size) tell('Comparing the files…');
  for (const hash of here.keys()) if (!(await isLost(hash))) here.delete(hash);
  let [i, files, damagedFiles, missing] = [0, 0, 0, 0];
  const wanted = [...refs, ...here];
  for (const [hash, { type }] of wanted) {
    if (i++ % 10 === 0) tell(`Reading file ${i} of ${wanted.length}…`);
    // Even a new bullet can refer to a file already here. Never overwrite it with unchecked bytes.
    if (!crypto.subtle && await disk.getBlob(hash)) continue;
    const entry = packed.get(hash);
    if (!entry) {
      missing++;
      continue;
    }
    const file = await entry.read().catch(() => null);
    // The server would refuse one that is not what it was, and a good one may still be here.
    if (!file || !(await isWhole(file, hash))) {
      damagedFiles++;
      continue;
    }
    await disk.putBlob(hash, new Blob([file], { type }), true);
    if (here.has(hash)) files++;
  }
  outline.run(drafts);
  if (wanted.length) await uploadNew();
  return { bullets, files, damaged, damagedFiles, missing };
}

/** This device reads its own copy first, even when the server still has a good one. */
async function isLost(hash: string): Promise<boolean> {
  const local = await disk.getBlob(hash);
  if (local && !(await isWhole(local, hash))) return true;
  const there = !connected() ? null : await api.send(`/api/files/${hash}`, { method: 'HEAD' }).then(() => true, (e) => (e instanceof ApiError && e.status === 404 ? false : null));
  return there === null ? !local : !there;
}

const filesIn = (d: Draft): FileRef[] => (d.t === 'create' ? d.node.files : d.t === 'file+' ? [d.file] : []);
