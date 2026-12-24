import { CHECK_INS, isDay, JOURNAL, MOMENTS, type Node, type Outline } from '@swanflowy/core';

/** What agents only see when the owner lets them: these two, and all that is in them. */
export const PRIVATE: readonly string[] = [JOURNAL, MOMENTS];
/** Whether an id says that it is one of them, before it is looked up. */
export const isPrivate = (id: string) => PRIVATE.includes(id) || id === CHECK_INS || isDay(id);

/**
 * The outline as if there were no journal and no moments: nothing in them is found, listed or counted, and neither are
 * mirrors of it elsewhere. Only for reading; it follows the outline it is made from.
 */
export function withoutPrivate(o: Outline): Outline {
  const within = (id: string) => PRIVATE.some((p) => o.isInside(o.contentId(id), p) || o.isInside(id, p));
  const shown = (nodes: Iterable<Node>) => [...nodes].filter((n) => !within(n.id));
  const open = {
    get: (id) => (within(id) ? undefined : o.get(id)),
    content: (id) => (within(id) ? undefined : o.content(id)),
    // This is asked for every bullet, so it only looks at what can be hidden: those two, and mirrors.
    children: (id) => (within(id) ? [] : o.children(id).filter((k) => !PRIVATE.includes(k) && (!o.get(k)!.mirrorOf || !within(k)))),
    mirrorsOf: (id) => o.mirrorsOf(id).filter((m) => !within(m)),
    *walkMarked() { yield* shown(o.walkMarked()); },
    *walkTagged() { yield* shown(o.walkTagged()); },
    trash: (includeEmpty) => shown(o.trash(includeEmpty)),
    deletedInside: (id) => o.deletedInside(id).filter((d) => !within(d)),
  } satisfies Partial<Outline>;
  return Object.assign(Object.create(o) as Outline, open);
}
