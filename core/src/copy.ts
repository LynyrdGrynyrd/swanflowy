import { isMadeAlike, isShared, lineId, newId } from './id.ts';
import type { Outline } from './outline.ts';
import { isId, relink } from './text.ts';
import { ROOT, type Draft, type Node } from './types.ts';
import { readNode } from './validate.ts';

/** Larger when an older app could not read a copy any more. */
const COPY = 1;

/** All there is, the trash included, for a device that has to start again. Other apps read OPML. */
export const toCopy = (o: Outline): string => JSON.stringify({ app: 'swanflowy', copy: COPY, nodes: o.all() });

/** The id for a bullet that comes back after it was deleted for good. The same each time, or a second try would add it twice. */
function nextId(o: Outline, id: string): string {
  let next = id;
  for (const _ of id) if (!o.isPurged((next = next.slice(1) + next[0]))) return next;
  return newId();
}

/** What is in a copy and not here. What is here stays as it is, so bringing the same copy back twice is harmless. */
export function fromCopy(o: Outline, json: string): { drafts: Draft[]; bullets: number; damaged: number } {
  let copy: { app?: unknown; copy?: unknown; nodes?: unknown };
  try {
    copy = JSON.parse(json) ?? {};
  } catch {
    copy = {};
  }
  if (copy.app !== 'swanflowy' || !Array.isArray(copy.nodes)) throw new Error('That is not a copy that Swanflowy made');
  if (!(Number(copy.copy) <= COPY)) throw new Error('A newer version of Swanflowy made this copy. Update this one first');

  const nodes = new Map<string, Node>();
  const renamed = new Map<string, string>();
  const now = (id: string) => renamed.get(id) ?? id;
  let damaged = 0;
  for (const raw of copy.nodes as { id?: unknown }[]) {
    const node = isId(raw?.id) ? readNode(raw, raw.id) : null;
    if (!node) {
      damaged++;
      continue;
    }
    nodes.set(node.id, node);
    if (o.isPurged(node.id) && !isMadeAlike(node.id)) renamed.set(node.id, nextId(o, node.id));
  }
  // The line of a day in a log is found by the id of that log, which may have another one now.
  for (const id of nodes.keys()) if (o.isPurged(id) && isMadeAlike(id) && !isShared(id)) renamed.set(id, lineId(now(id.slice(0, -11)), id.slice(-10)));
  for (const node of nodes.values()) {
    if (!node.mirrorOf || nodes.has(node.mirrorOf) || o.get(node.mirrorOf)) continue;
    nodes.delete(node.id); // it would show nothing
    damaged++;
  }

  const inside = new Map<string, Node[]>();
  for (const node of nodes.values()) {
    const parent = node.parent === ROOT || nodes.has(node.parent) || o.get(node.parent) ? node.parent : ROOT;
    if (!inside.has(parent)) inside.set(parent, []);
    inside.get(parent)!.push({ ...node, parent });
  }
  const drafts: Draft[] = [];
  let bullets = 0;
  // Parents first, from the ones that have a place here.
  const next = [...inside.keys()].filter((id) => !nodes.has(id));
  for (let parent = next.pop(); parent !== undefined; parent = next.pop()) {
    for (const node of inside.get(parent) ?? []) {
      next.push(node.id);
      const id = now(node.id);
      const here = o.get(id);
      // Empty leftovers in the trash are not worth counting.
      if (!here && (node.text || node.note || node.files.length || node.mirrorOf || node.deleted === null)) bullets++;
      if (isShared(id)) {
        // The server may have the same day or list already. Then this one is not used, but edits to it are.
        if (!here) drafts.push({ t: 'create', id, node: { ...node, note: '', files: [] } });
        if (node.note && !here?.note) drafts.push({ t: 'text', id, f: 'note', base: '', v: node.note });
        for (const file of node.files) if (!here?.files.some((f) => f.id === file.id)) drafts.push({ t: 'file+', id, file });
      } else if (!here) {
        const texts = renamed.size ? { text: relink(node.text, renamed), note: relink(node.note, renamed) } : {};
        drafts.push({ t: 'create', id, node: { ...node, ...texts, id, parent: now(node.parent), mirrorOf: node.mirrorOf && now(node.mirrorOf) } });
      }
    }
  }
  return { drafts, bullets, damaged };
}
