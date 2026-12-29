import { insertTrees, moveTo, withDeadline, type Tree } from './commands.ts';
import { isBlank, newId } from './id.ts';
import { inList } from './lists.ts';
import type { Outline } from './outline.ts';
import { dueIn, withDue } from './text.ts';
import type { Draft, Node } from './types.ts';

/**
 * The goals and the values can begin again every year. What was there goes into a bullet with the old year, folded, above
 * the years before it. They are ordinary bullets, and it can be done by hand: with headings such as "Ours 2027".
 */

const isHeading = (n: Node) => /^h\d$/.test(n.kind);

/** The year that something on the page is for. Not a number when it does not say. */
const yearOf = (n: Node) => Number((isHeading(n) ? /\b20\d\d\b/ : /^20\d\d$/).exec(n.text)?.[0]);

/** What stands on the page now, without the years before this one. */
const standing = (o: Outline, page: string, year: number) => inList(o, page).filter((id) => !(yearOf(o.get(id)!) < year));

/** What was written there. A heading by itself is only a beginning. */
const written = (o: Outline, page: string, year: number) =>
  standing(o, page, year).flatMap((id) => [o.get(id)!, ...o.walk(id)]).filter((n) => n.mirrorOf || !(isBlank(n) || isHeading(n)));

/** Whether this year was put away, or the next one is there. */
const isOver = (o: Outline, page: string, year: number) =>
  o.children(page).map((id) => o.get(id)!).some((n) => n.text === String(year) || yearOf(n) === year + 1);

/**
 * The year that ends when a new one is started on this page, or null when there is nothing to put away. Until the summer
 * that is last year, unless all of it was written since.
 */
export function yearToEnd(o: Outline, page: string, now = new Date()): number | null {
  const last = now.getFullYear() - 1;
  const since = new Date(last + 1, 0).getTime();
  const isLate = now.getMonth() < 6 && written(o, page, last).some((n) => n.created < since);
  const year = isLate ? last : last + 1;
  return isOver(o, page, year) || !written(o, page, year).length ? null : year;
}

/** Puts away what is on the page, and begins the next year: with only the headings, or with a copy to change. */
export function startYear(o: Outline, page: string, withCopy: boolean, now?: Date): Draft[] {
  const year = yearToEnd(o, page, now);
  if (year === null) return [];
  const ids = standing(o, page, year);
  const nameOf = (n: Node) => (isHeading(n) ? n.text.replaceAll(String(year), String(year + 1)) : n.text);
  const headings = (under: readonly string[]): Tree[] => {
    const found = under.flatMap((id) => o.content(id) ?? []).filter((n) => isHeading(n) && n.done === null);
    // Below each of them is a place to write.
    return found.length ? found.map((n) => ({ text: nameOf(n), kind: n.kind, children: headings(o.children(n.id)) })) : [{ text: '', children: [] }];
  };
  /** Without what is done, and without dates: those stay with the old one, or everything would be due twice. */
  const copy = (id: string): Tree[] => {
    const n = o.get(id)!;
    if (o.content(id)?.done !== null) return [];
    const { kind, view, collapsed, priority, mirrorOf } = n;
    if (mirrorOf) return [{ mirrorOf, mirrorRef: mirrorOf, collapsed, children: [] }];
    const own = { text: nameOf(n), note: withDeadline(n.note, null) };
    for (let due = dueIn(own); due; due = dueIn(own)) own[due.field] = withDue(own, null).v;
    return [{ ref: id, ...own, kind, view, collapsed, priority, files: n.files.map((f) => ({ ...f, id: newId() })), children: o.children(id).flatMap(copy) }];
  };
  const { drafts, ids: made } = insertTrees(o, [...(withCopy ? ids.flatMap(copy) : headings(ids)), { text: String(year), collapsed: true, children: [] }], page, null);
  return [...drafts, ...moveTo(o, ids, made.at(-1)!, null)];
}
