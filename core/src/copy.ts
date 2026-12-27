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
export function fromCopy(o: Outline, json: string) {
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
    if (!node || node.id === ROOT || nodes.has(node.id)) {
      damaged++;
      continue;
    }
    nodes.set(node.id, node);
    if (o.isPurged(node.id) && !isMadeAlike(node.id)) renamed.set(node.id, nextId(o, node.id));
  }
  // The line of a day in a log is found by the id of that log, which may have another one now.
  for (const id of nodes.keys()) if (o.isPurged(id) && isMadeAlike(id) && !isShared(id)) renamed.set(id, lineId(now(id.slice(0, -11)), id.slice(-10)));
  // A mirror can precede its original in a ZIP. Queue both parents and originals
  // before their dependents, even when they land in different sync requests.
  const waiting = new Map<string, string[]>();
  const needed = new Map<string, number>();
  const ready: string[] = [];
  const here = (id: string) => o.isPreview(id) ? undefined : o.get(id);
  for (const node of nodes.values()) {
    let count = 0;
    for (const key of [node.parent, node.mirrorOf]) {
      if (!key || !nodes.has(key) || here(now(key))) continue;
      if (!waiting.has(key)) waiting.set(key, []);
      waiting.get(key)!.push(node.id);
      count++;
    }
    if (count) needed.set(node.id, count);
    else ready.push(node.id);
  }

  const drafts: Draft[] = [];
  const hidden = new Map<string, boolean>([[ROOT, false]]);
  const inBin = (id: string) => hidden.get(id) ?? o.isDeleted(id);
  const skipped = new Set<string>();
  let bullets = 0;
  let inTrash = 0;
  let blocked = 0;
  for (const key of ready) {
    for (const child of waiting.get(key) ?? []) {
      const count = needed.get(child)! - 1;
      needed.set(child, count);
      if (!count) ready.push(child);
    }
    const source = nodes.get(key)!;
    const id = now(key);
    const existing = here(id);
    const texts = renamed.size ? { text: relink(source.text, renamed), note: relink(source.note, renamed) } : {};
    const node = { ...source, ...texts, id, parent: now(source.parent), mirrorOf: source.mirrorOf && now(source.mirrorOf) };
    if (existing) {
      // A known day may have been started on both devices. Fill only the gaps
      // we saw, and let the server check again before it changes anything.
      if (isShared(id) && node.deleted === null && !inBin(id)) {
        const note = existing.note ? '' : node.note;
        const files = node.files.filter((f) => !existing.files.some((old) => old.id === f.id));
        if (note || files.length) drafts.push({ t: 'restore', id, node: { ...node, note, files }, fill: true });
      }
      continue;
    }
    const purgedAt = o.purgedAt(id);
    const absent = (k: string) => !hidden.has(k) && !here(k);
    const gone = (k: string) => skipped.has(k) || (absent(k) && o.isPurged(k));
    if ((purgedAt !== undefined && isShared(id)) || gone(node.parent) || (node.mirrorOf && gone(node.mirrorOf))) {
      skipped.add(id);
      blocked++;
      continue;
    }
    if (node.mirrorOf && absent(node.mirrorOf)) {
      skipped.add(id);
      damaged++;
      continue;
    }
    // Salvage a child whose parent was damaged in the copy, never one known to be purged.
    if (absent(node.parent)) node.parent = ROOT;
    const parentHidden = inBin(node.parent);
    if (node.mirrorOf && inBin(node.mirrorOf) && !parentHidden && node.deleted === null) node.deleted = Date.now();
    const deleted = node.deleted !== null || parentHidden;
    hidden.set(id, deleted);
    drafts.push({ t: 'restore', id, node, ...(purgedAt === undefined ? {} : { purgedAt }) });
    // Empty leftovers in the trash are not worth counting.
    if (node.text || node.note || node.files.length || node.mirrorOf || node.deleted === null) {
      bullets++;
      if (deleted) inTrash++;
    }
  }
  damaged += nodes.size - ready.length; // circular references
  return { drafts, bullets, damaged, inTrash, blocked };
}
