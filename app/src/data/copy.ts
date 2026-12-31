import { fileName, formatDate, fromCopy, ROOT, toCopy, toOpml, type Draft, type FileRef } from '@swanflowy/core';
import { ApiError } from './api.ts';
import { api, connected, disk, outline, sync } from './engine.ts';
import { loadFile, saveFile, uploadNew } from './files.ts';
import { changeMissing, isWhole, showMissing, type Missing } from './missing.ts';
import { readZip, writeZip } from './zip.ts';

/** Everything in one .zip: the outline for Swanflowy, the same as OPML for other apps, and the attached files. */
const OUTLINE = 'swanflowy.json';

/** Prepares a copy. `missing` files could not be read, or are damaged. */
export async function saveCopy(tell: (text: string) => void): Promise<{ saved: boolean; missing: Missing }> {
  const files = [
    { name: OUTLINE, blob: new Blob([toCopy(outline)]) },
    { name: 'for-other-apps.opml', blob: new Blob([toOpml(outline, outline.children(ROOT))]) },
  ];
  const refs = [...new Map(outline.all().flatMap((n) => n.files.map((ref) => [ref.hash, { id: n.id, ref }] as const))).values()];
  const missing: Missing = new Map();
  for (const [i, { id, ref }] of refs.entries()) {
    if (i % 10 === 0) tell(`Reading file ${i + 1} of ${refs.length}…`);
    const blob = await loadFile(ref, false).catch(() => null);
    if (blob && (await isWhole(blob, ref.hash))) files.push({ name: `files/${ref.hash}/${fileName(ref.name)}`, blob });
    else missing.set(ref.hash, id);
  }
  tell('Preparing…');
  return { saved: await saveFile(`swanflowy-${formatDate(new Date())}.zip`, await writeZip(files)), missing };
}

/** Read only the outline and archive directory. Canceling leaves even the file cache untouched. */
export async function reviewCopy(zip: File) {
  const entries = await readZip(zip);
  const main = entries.find((e) => e.name === OUTLINE);
  if (!main) throw new Error('That is not a copy that Swanflowy made');
  const listed = new Set<string>();
  const plan = fromCopy(outline, await (await main.read()).text(), listed);
  const packed = new Map(entries.filter((e) => e.name.startsWith('files/')).map((e) => [e.name.split('/')[1], e]));
  const fills = plan.drafts.filter((d) => d.t === 'restore' && d.fill).length;
  // Like a search, the review depends on the tree, words and files. A server
  // acknowledgement that only changes a row's sequence number leaves it valid.
  return { ...plan, fills, listed, packed, version: outline.searchVersion };
}

export type CopyReview = Awaited<ReturnType<typeof reviewCopy>>;

/** Puts back only what was reviewed. `files` counts repairs to bullets already here. */
export async function bringBack({ drafts, listed, packed, version }: CopyReview, tell: (text: string) => void) {
  const check = () => {
    if (version !== outline.searchVersion) throw new Error('The outline changed. Choose the ZIP again to review it.');
  };
  check();
  const refs = new Map(drafts.flatMap((d) => filesIn(d).map((f) => [f.hash, { id: d.id, type: f.type }] as const)));
  // A bullet can be here without its file, when the server lost that or it was damaged in the copy before this one.
  const here = new Map<string, { id: string; type: string }>();
  for (const n of outline.all()) for (const f of n.files) {
    if ((packed.has(f.hash) || listed.has(f.hash)) && !refs.has(f.hash)) here.set(f.hash, { id: n.id, type: f.type });
  }
  const lost: Missing = new Map();
  const found = new Set<string>();
  if (here.size) tell('Comparing the files…');
  for (const hash of here.keys()) if (!(await isLost(hash))) {
    here.delete(hash);
    found.add(hash);
  }
  let [i, files, damagedFiles, missing] = [0, 0, 0, 0];
  const wanted = [...refs, ...here];
  const blobs = new Map<string, Blob>();
  for (const [hash, { id, type }] of wanted) {
    if (i++ % 10 === 0) tell(`Reading file ${i} of ${wanted.length}…`);
    // Even a new bullet can refer to a file already here. Never overwrite it with unchecked bytes.
    if (!crypto.subtle && await disk.getBlob(hash)) {
      found.add(hash);
      continue;
    }
    const entry = packed.get(hash);
    const file = await entry?.read().catch(() => null);
    // The server would refuse one that is not what it was, and a good one may still be here.
    if (!file || !(await isWhole(file, hash))) {
      if (entry) damagedFiles++;
      else missing++;
      if (here.has(hash) || await isLost(hash)) lost.set(hash, id);
      continue;
    }
    blobs.set(hash, new Blob([file], { type }));
    found.add(hash);
    if (here.has(hash)) files++;
  }
  check();
  const merge = changeMissing(lost, found);
  let saved = true;
  let next: Missing | undefined;
  const canUndo = await outline.runImport(drafts, async (entries) => {
    saved = await disk.saveWithFiles(entries, blobs, check, (was) => next = merge(was));
    return 'shared';
  });
  const after = outline.searchVersion;
  showMissing(next ?? new Map(), saved);
  if (wanted.length) await uploadNew();
  return { files, damagedFiles, missing, canUndo: canUndo && after === outline.searchVersion };
}

/** This device reads its own copy first, even when the server still has a good one. */
async function isLost(hash: string): Promise<boolean> {
  const local = await disk.getBlob(hash);
  if (local && !(await isWhole(local, hash))) return true;
  // A HEAD reply alone cannot clear a warning. Restore verified bytes or let Check files again read them.
  if (!local && sync.get().missingAfterRestore.has(hash)) return true;
  const there = !connected() || !navigator.onLine ? null : await api.send(`/api/files/${hash}`, { method: 'HEAD', timeout: 5_000 })
    .then(() => true, (e) => (e instanceof ApiError && e.status === 404 ? false : null));
  return there === null ? !local : !there;
}

const filesIn = (d: Draft): FileRef[] => d.t === 'restore' ? d.node.files : [];
