import { dayOf, formatDate } from './dates.ts';
import type { Source } from './formats.ts';
import { dueIn } from './text.ts';
import { MOMENTS, type Node } from './types.ts';

/** Whether a bullet is a page of moments with someone. */
export const isMoments = (o: Pick<Source, 'get'>, id: string) => o.get(id)?.parent === MOMENTS;

// Rows are immutable. Reordering or opening Today need not parse every unchanged moment again.
const written = new WeakMap<Node, string | null>();

/** When the moment happened, or when it was written if there is no date in the words. */
export function momentDay(node: Node): string {
  let day = written.get(node);
  if (day === undefined) {
    const first = dueIn(node);
    day = first ? dayOf(first.date) : null;
    written.set(node, day);
  }
  return day ?? formatDate(new Date(node.created));
}

/** The order on screen and on a shared page. On the same day the writer's order stands. */
export function listedChildren(o: Source, id: string): readonly string[] {
  const kids = o.children(id);
  if (kids.length < 2 || !isMoments(o, id) || o.get(id)?.view !== 'list') return kids;
  return kids.map((k) => {
    const node = o.get(k)!;
    return { id: k, day: momentDay((node.mirrorOf && o.get(node.mirrorOf)) || node) };
  }).sort((a, b) => b.day.localeCompare(a.day)).map((m) => m.id);
}
