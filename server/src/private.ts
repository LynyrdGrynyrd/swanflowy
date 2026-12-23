import { JOURNAL, type Node, type Outline } from '@swanflowy/core';

/**
 * The outline as if there were no journal: nothing in it is found, listed or counted, and neither are mirrors of it
 * elsewhere. Only for reading; it follows the outline it is made from.
 */
export function withoutJournal(o: Outline): Outline {
  const within = (id: string) => o.isInside(o.contentId(id), JOURNAL) || o.isInside(id, JOURNAL);
  const shown = (nodes: Iterable<Node>) => [...nodes].filter((n) => !within(n.id));
  const open = {
    get: (id) => (within(id) ? undefined : o.get(id)),
    content: (id) => (within(id) ? undefined : o.content(id)),
    // This is asked for every bullet, so it only looks at what can be hidden: the journal, and mirrors.
    children: (id) => (within(id) ? [] : o.children(id).filter((k) => k !== JOURNAL && (!o.get(k)!.mirrorOf || !within(k)))),
    mirrorsOf: (id) => o.mirrorsOf(id).filter((m) => !within(m)),
    *walkMarked() { yield* shown(o.walkMarked()); },
    *walkTagged() { yield* shown(o.walkTagged()); },
    trash: (includeEmpty) => shown(o.trash(includeEmpty)),
    deletedInside: (id) => o.deletedInside(id).filter((d) => !within(d)),
  } satisfies Partial<Outline>;
  return Object.assign(Object.create(o) as Outline, open);
}
