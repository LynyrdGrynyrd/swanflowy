import type { Pending } from '@swanflowy/core';

/** Only the edits of closed tabs can change hands. Messages, the journal and the last
 * keystrokes saved on close can each be ahead. Outline.importPending compares them. */
export function handover(closed: ReadonlySet<string>, held: ReadonlySet<string>, journal: Pending[], last: Pending[]) {
  const saved = new Map<string, Pending>();
  for (const p of journal) if (closed.has(p.tab)) saved.set(p.op.op, p);
  // Adoption changes the tab on each entry. Keep the original for the comparison below.
  const entries = [...saved.values()].map((p) => ({ ...p }));
  for (const p of last) if (closed.has(p.tab)) entries.push(p);
  return {
    entries,
    // With the old tab's lock, the journal already protects an unchanged edit across another restart.
    needsWrite({ n, op }: Pending) {
      const was = saved.get(op.op);
      return !was || !held.has(was.tab) || was.n !== n || JSON.stringify(was.op) !== JSON.stringify(op);
    },
  };
}
