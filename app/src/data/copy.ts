import { fileName, formatDate, fromCopy, PRIVATE, ROOT, toCopy, toOpml, type Draft, type FileRef } from '@swanflowy/core';
import { ApiError } from './api.ts';
import { api, connected, disk, outline, sync } from './engine.ts';
import { hashOf, loadFile, saveFile, uploadNew } from './files.ts';
import { readZip, writeZip } from './zip.ts';

/** Everything in one .zip: the outline for Swanflowy, the same as OPML for other apps, and the attached files. */
const OUTLINE = 'swanflowy.json';

/** Whether a file is still what it was when it was attached. Its name says that, but browsers can only work it out over https. */
const isWhole = async (file: Blob, hash: string) => !crypto.subtle || (await hashOf(file).catch(() => null)) === hash;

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

// File hashes and the bullets that need them. Look up names in the current outline
// so there is no second copy of them to maintain, even across a sign-out.
type Missing = Map<string, string>;

/** Use the current location of each file for both copy and restore warnings. */
export function missingNames(refs: Missing): string[] {
  return [...refs].map(([hash, id]) => {
    if (outline.isDeleted(id)) return 'File in the trash';
    if (outline.isInside(id, PRIVATE)) return 'File in Private';
    return outline.get(id)?.files.find((f) => f.hash === hash)?.name ?? 'Removed file';
  });
}

function showMissing(refs: Missing, saved = true) {
  const missing = new Map([...refs].filter(([hash, id]) => outline.get(id)?.files.some((f) => f.hash === hash)));
  // The saved bullet is only one place a file was attached. Look for all replacements in a single pass.
  if (missing.size < refs.size) for (const { id, files } of outline.all()) for (const { hash } of files) {
    if (refs.has(hash) && !missing.has(hash)) missing.set(hash, id);
  }
  sync.set({ missingAfterRestore: missing, restoreWarningSaved: saved });
  return missing;
}

export async function loadMissingFiles() {
  const refs = await disk.getMeta<Missing>('missingAfterRestore');
  if (refs) showMissing(refs);
}

function changeMissing(lost: Missing, found: Set<string>) {
  const { restoreWarningSaved: saved, missingAfterRestore: tracked } = sync.get();
  return (was?: Missing) => {
    if (!lost.size && !found.size && saved) return was;
    const next = new Map(was);
    if (!saved) for (const [hash, id] of tracked) next.set(hash, id);
    for (const hash of found) next.delete(hash);
    for (const [hash, id] of lost) next.set(hash, id);
    return next.size ? next : undefined;
  };
}

/** Other devices may have brought back the files. Check only when asked. */
export async function checkMissingFiles() {
  const { missingAfterRestore: refs, restoreWarningSaved } = sync.get();
  const missing = showMissing(refs, restoreWarningSaved);
  const found = new Set([...refs.keys()].filter((hash) => !missing.has(hash)));
  for (const [hash, id] of missing) {
    const file = outline.get(id)?.files.find((f) => f.hash === hash);
    if (!file) continue; // Removed while checking another file. Check again next time.
    // Read the bytes without caching them. A successful response can still be damaged.
    const blob = await loadFile(file, false).catch(() => null);
    if (blob && blob.size === file.size && await isWhole(blob, hash)) found.add(hash);
  }
  if (!found.size && restoreWarningSaved) return;
  const merge = changeMissing(new Map(), found);
  let next: Missing | undefined;
  try {
    await disk.changeMeta<Missing>('missingAfterRestore', (was) => next = merge(was));
  } catch {
    return showMissing(merge(refs) ?? new Map(), false);
  }
  showMissing(next ?? new Map());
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
    saved = await disk.saveRestore(entries, blobs, check, (was) => next = merge(was));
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
