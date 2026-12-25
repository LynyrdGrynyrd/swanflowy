import type { Outline } from './outline.ts';
import type { FileRef } from './types.ts';

/** What a recording is called that was made here. */
export const VOICE_NOTE = 'Voice note';

/** The songs that are attached to a bullet and to what is in it, each one once. */
export function tracksIn(o: Outline, id: string): FileRef[] {
  if (o.isDeleted(id)) return [];
  const tracks = new Map<string, FileRef>();
  for (const inside of [id, ...[...o.walk(id)].map((n) => n.id)]) {
    for (const file of o.content(inside)?.files ?? []) {
      if (file.type.startsWith('audio/') && !file.name.startsWith(VOICE_NOTE)) tracks.set(file.hash, file);
    }
  }
  return [...tracks.values()];
}

/** One of them by chance that is not in `played`, the hashes of those before it. When all are, it begins anew, but not with the last one. */
export function nextTrack(tracks: FileRef[], played: Set<string>, last = '', random = Math.random): FileRef | undefined {
  if (tracks.every((t) => played.has(t.hash))) played.clear();
  const left = tracks.length > 1 ? tracks.filter((t) => !played.has(t.hash) && t.hash !== last) : tracks;
  return left[Math.floor(random() * left.length)];
}
