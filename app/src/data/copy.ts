import { fileName, formatDate, fromCopy, PRIVATE, ROOT, toCopy, toOpml, type Draft, type FileRef } from '@swanflowy/core';
import { ApiError } from './api.ts';
import { api, connected, disk, outline, sync } from './engine.ts';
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

// File hashes and the bullets that need them. Look up names in the current outline
// so there is no second copy of them to maintain, even across a sign-out.
type Missing = Map<string, string>;
let tracked: Missing = new Map();

function showMissing(refs: Missing, saved = true) {
  tracked = new Map();
  const names: string[] = [];
  for (const [hash, id] of refs) {
    const file = outline.get(id)?.files.find((f) => f.hash === hash);
    if (file) {
      tracked.set(hash, id);
      // The warning follows the reader onto every page, even outside Private.
      names.push(outline.isDeleted(id) ? 'File in the trash' : outline.isInside(id, PRIVATE) ? 'File in Private' : file.name);
    }
  }
  sync.set({ missingAfterRestore: names, restoreWarningSaved: saved });
}

export async function loadMissingFiles() {
  const refs = await disk.getMeta<Missing>('missingAfterRestore');
  if (refs) showMissing(refs);
}

async function updateMissing(lost: Missing, found: Set<string>) {
  const saved = sync.get().restoreWarningSaved;
  if (!lost.size && !found.size && saved) return;
  const merge = (was: Missing = new Map()) => {
    const next = new Map(was);
    if (!saved) for (const [hash, id] of tracked) next.set(hash, id);
    for (const hash of found) next.delete(hash);
    for (const [hash, id] of lost) next.set(hash, id);
    return next;
  };
  let next: Missing = new Map();
  try {
    await disk.changeMeta<Missing>('missingAfterRestore', (was) => {
      next = merge(was);
      return next.size ? next : undefined;
    });
  } catch {
    // The import succeeded. Keep the warning visible even if we cannot remember it.
    return showMissing(merge(tracked), false);
  }
  showMissing(next);
}

/** Other devices may have brought back the files. Check only when asked. */
export async function checkMissingFiles() {
  const found = new Set<string>();
  for (const [hash, id] of tracked) {
    if (!outline.get(id)?.files.some((f) => f.hash === hash) || !(await isLost(hash))) found.add(hash);
  }
  await updateMissing(new Map(), found);
}

/** Puts what is in a copy and not here back in its place. `files` are those of bullets that are here. */
export async function bringBack(zip: File, tell: (text: string) => void): Promise<{ bullets: number; files: number; damaged: number; damagedFiles: number; missing: number }> {
  const entries = await readZip(zip);
  const main = entries.find((e) => e.name === OUTLINE);
  if (!main) throw new Error('That is not a copy that Swanflowy made');
  const { drafts, bullets, damaged } = fromCopy(outline, await (await main.read()).text());
  const packed = new Map(entries.map((e) => [e.name.split('/')[1], e]));
  const refs = new Map(drafts.flatMap((d) => filesIn(d).map((f) => [f.hash, { id: d.id, type: f.type }] as const)));
  // A bullet can be here without its file, when the server lost that or it was damaged in the copy before this one.
  const here = new Map<string, { id: string; type: string }>();
  for (const n of outline.all()) for (const f of n.files) {
    if (packed.has(f.hash) && !refs.has(f.hash)) here.set(f.hash, { id: n.id, type: f.type });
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
    await disk.putBlob(hash, new Blob([file], { type }), true);
    found.add(hash);
    if (here.has(hash)) files++;
  }
  outline.run(drafts);
  await updateMissing(lost, found);
  if (wanted.length) await uploadNew();
  return { bullets, files, damaged, damagedFiles, missing };
}

/** This device reads its own copy first, even when the server still has a good one. */
async function isLost(hash: string): Promise<boolean> {
  const local = await disk.getBlob(hash);
  if (local && !(await isWhole(local, hash))) return true;
  const there = !connected() || !navigator.onLine ? null : await api.send(`/api/files/${hash}`, { method: 'HEAD', timeout: 5_000 })
    .then(() => true, (e) => (e instanceof ApiError && e.status === 404 ? false : null));
  return there === null ? !local : !there;
}

const filesIn = (d: Draft): FileRef[] => (d.t === 'create' ? d.node.files : d.t === 'file+' ? [d.file] : []);
