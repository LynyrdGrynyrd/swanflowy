import { canMove, create, insideNamed, insertTrees, orderAfter } from './commands.ts';
import { describeDate, formatDate } from './dates.ts';
import { isBlank } from './id.ts';
import { ordersBetween } from './order.ts';
import type { Outline } from './outline.ts';
import { titleOf } from './text.ts';
import type { Draft } from './types.ts';

/** A page with *This week* in it is a page for plans. They are ordinary bullets, so it can have any name, and anything else on it. */
export const thisWeekIn = (o: Outline, page: string) => insideNamed(o, page, 'This week');

/** An open to-do stays, with all that is in it. */
const isOpen = (o: Outline, id: string) => {
  const node = o.content(id);
  return node?.kind === 'todo' && node.done === null && !!node.text;
};
/** Whether nothing in it is still to be done. */
const isOver = (o: Outline, id: string): boolean => o.content(id)?.done !== null || (!isOpen(o, id) && o.children(id).every((kid) => isOver(o, kid)));
/** Whether there is something to put away: all of it, or a part. An empty line is a place to write. */
const hasOver = (o: Outline, id: string): boolean => {
  if (isOver(o, id)) return !isBlank(o.content(id) ?? o.get(id)!) || o.children(id).length > 0;
  return !isOpen(o, id) && o.children(id).some((kid) => hasOver(o, kid));
};

/** Moves what is over into a new bullet. Something with an open to-do in it stays, and what is over in it goes under the same name. */
function putAway(o: Outline, from: string, to: string): Draft[] {
  const kids = o.children(from).filter((id) => hasOver(o, id));
  const orders = ordersBetween(null, null, kids.length);
  return kids.flatMap((id, i): Draft[] => {
    if (isOver(o, id)) return [{ t: 'move', id, parent: to, order: orders[i]! }];
    const { kind, text } = o.get(id)!;
    const again = create(to, orders[i]!, { kind, text: titleOf(text) });
    return [again.draft, ...putAway(o, id, again.id)];
  });
}

/** Puts the week that was planned on a page into *Earlier*, folded and above the ones before it. Nothing, when there is nothing to put away. */
export function nextWeek(o: Outline, page: string, now = new Date()): Draft[] {
  const week = thisWeekIn(o, page);
  if (!week || !o.children(week).some((id) => hasOver(o, id))) return [];
  const drafts: Draft[] = [];
  let earlier = insideNamed(o, page, 'Earlier');
  if (!earlier) {
    const made = insertTrees(o, [{ text: 'Earlier', kind: 'h2', children: [] }], page, o.children(page).at(-1)!);
    drafts.push(...made.drafts);
    earlier = made.ids[0]!;
  } else if (!canMove(o, [week, ...o.children(week)], earlier)) return [];
  const until = create(earlier, orderAfter(o, earlier, null), { text: `Until ${describeDate(formatDate(now), new Date(0), 'en-US')}`, collapsed: true });
  drafts.push(until.draft, ...putAway(o, week, until.id));
  // There is always a place to write.
  if (o.children(week).every((id) => isOver(o, id) && hasOver(o, id))) drafts.push(create(week, orderAfter(o, week, null)).draft);
  return drafts;
}
