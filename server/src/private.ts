import { isDay, JOURNAL, ownLists, type Agent, type Node, type Outline } from '@swanflowy/core';

/** What no agent sees: these, and all that is in them. After a restore, the newer versions can come from the private page or the journal. */
export const NEVER: readonly string[] = ownLists((l) => l.agents === 'never');
/** What they only see when the owner lets them. */
const ON_REQUEST: readonly string[] = ownLists((l) => l.agents === 'ask');

/** The pages that an agent does not see. */
export const hiddenFrom = (agent: Pick<Agent, 'journal'>): readonly string[] => (agent.journal ? NEVER : [...NEVER, ...ON_REQUEST]);

/** Whether an id says that it is hidden from the agent, before it is looked up. */
export function isHidden(agent: Pick<Agent, 'journal'>, id: string): boolean {
  return hiddenFrom(agent).includes(id) || (!agent.journal && isDay(id));
}

/** Whether it is one of these pages, or in one of them. A day belongs to the journal, also where the owner has moved it out of there. */
export const isWithin = (o: Outline, id: string, pages: readonly string[]): boolean =>
  pages.some((p) => o.isInside(id, p)) || (pages.includes(JOURNAL) && (isDay(id) || o.ancestors(id).some((n) => isDay(n.id))));

const refuse = () => { throw new Error('This is only for the whole outline'); };

/**
 * The outline as if there were no such pages: nothing in them is found, listed or counted, and neither are mirrors of it
 * elsewhere. Only for reading; it follows the outline it is made from. A test goes through all that an outline can do, and
 * asks of what is not here why it tells nothing.
 */
export function without(o: Outline, pages: readonly string[]): Outline {
  const within = (id: string) => isWithin(o, o.contentId(id), pages) || isWithin(o, id, pages);
  const isPage = (id: string) => pages.includes(id) || (pages.includes(JOURNAL) && isDay(id));
  const shown = (nodes: Iterable<Node>) => [...nodes].filter((n) => !within(n.id));
  const open = {
    get: (id) => (within(id) ? undefined : o.get(id)),
    content: (id) => (within(id) ? undefined : o.content(id)),
    // This is asked for every bullet, so it only looks at what can be hidden: the pages, and mirrors.
    children: (id) => (within(id) ? [] : o.children(id).filter((k) => !isPage(k) && (!o.get(k)!.mirrorOf || !within(k)))),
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
  } satisfies Partial<Outline>;
  return Object.create(o, Object.getOwnPropertyDescriptors(open)) as Outline;
}
