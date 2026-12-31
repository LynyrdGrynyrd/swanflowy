import { PRIVATE } from '@swanflowy/core';
import { disk, outline, sync } from './engine.ts';
import { hashOf, loadFile } from './files.ts';

/** Whether a file is still what it was when it was attached. Its name says that, but browsers can only work it out over https. */
export const isWhole = async (file: Blob, hash: string) => !crypto.subtle || (await hashOf(file).catch(() => null)) === hash;

// File hashes and the bullets that need them. Look up names in the current outline
// so there is no second copy of them to maintain, even across a sign-out.
export type Missing = Map<string, string>;

/** Use the current location of each file for both copy and restore warnings. */
export function missingNames(refs: Missing): string[] {
  return [...refs].map(([hash, id]) => {
    if (outline.isDeleted(id)) return 'File in the trash';
    if (outline.isInside(id, PRIVATE)) return 'File in Private';
    return outline.get(id)?.files.find((f) => f.hash === hash)?.name ?? 'Removed file';
  });
}

export function showMissing(refs: Missing, saved = true) {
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

export function changeMissing(lost: Missing, found: Set<string>) {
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
