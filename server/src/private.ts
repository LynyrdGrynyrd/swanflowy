import { hiddenFrom, isPage, isWithin, type Agent, type Node, type Outline } from '@swanflowy/core';

/** Whether an id says that it is hidden from the agent, before it is looked up. */
export function isHidden(agent: Pick<Agent, 'journal'>, id: string): boolean {
  return isPage(id, hiddenFrom(agent));
}

const refuse = () => { throw new Error('This is only for the whole outline'); };

/**
 * The outline as if there were no such pages: nothing in them is found, listed or counted, and neither are mirrors of it
 * elsewhere. Only for reading; it follows the outline it is made from. A test goes through all that an outline can do, and
 * asks of what is not here why it tells nothing.
 */
export function without(o: Outline, pages: readonly string[]): Outline {
  const within = (id: string) => isWithin(o, id, pages) || (o.contentId(id) !== id && isWithin(o, o.contentId(id), pages));
  const shown = (nodes: Iterable<Node>) => [...nodes].filter((n) => !within(n.id));
  const open = {
    get: (id) => (within(id) ? undefined : o.get(id)),
    content: (id) => (within(id) ? undefined : o.content(id)),
    // This is asked for every bullet, so it only looks at what can be hidden: the pages, and mirrors.
    children: (id) => (within(id) ? [] : o.children(id).filter((k) => !isPage(k, pages) && (!o.get(k)!.mirrorOf || !within(k)))),
    mirrorsOf: (id) => o.mirrorsOf(id).filter((m) => !within(m)),
    *walkMarked() { yield* shown(o.walkMarked()); },
    *walkTagged() { yield* shown(o.walkTagged()); },
    trash: (includeEmpty) => shown(o.trash(includeEmpty)),
    deletedInside: (id) => o.deletedInside(id).filter((d) => !within(d)),
    ancestors: (id) => (within(id) ? [] : o.ancestors(id)),
    all: () => shown(o.all()),
    get size() { return shown(o.all()).length; },
    // What is stored or sent is always the whole outline.
    snapshot: refuse,
    nextRequest: refuse,
    rememberOriginals: refuse,
    hasPending: refuse,
    pendingReminders: refuse,
    runImport: refuse,
    // A pending title edit and its backlinks belong to the editor's whole undo history.
    finishRename: refuse,
    isPreview: refuse,
    purgedAt: refuse,
  } satisfies Partial<Outline>;
  return Object.create(o, Object.getOwnPropertyDescriptors(open)) as Outline;
}
