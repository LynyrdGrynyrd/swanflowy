import { insideNamed, moveTo, type Tree } from './commands.ts';
import { addDays, describeDate, formatDate, isDay, nextDue, parseDate, parseWhen } from './dates.ts';
import { addTo } from './lists.ts';
import type { Outline } from './outline.ts';
import { titleOf } from './text.ts';
import type { Draft } from './types.ts';

/** A credit card or a bank account with a bonus. What goes wrong with those is a day that was missed. */
export interface Card {
  name: string;
  /** Days, as in 2026-12-25. Without `spendBy` there is no spending to meet, or that is over. */
  opened: string;
  spendBy: string;
  /** In whole dollars, when it is known. */
  amount: number | null;
  hasFee: boolean;
}

const later = (day: string, months: number) => parseWhen(`in ${months} months`, parseDate(day))!;
/** Only words. With an @ it would be due that day. */
const inWords = (day: string) => describeDate(day, new Date(0), 'en-US');

/** Three months are usual. For a card that was opened before that, there is no spending any more. */
export function spendUntil(opened: string, now = new Date()): string {
  if (!isDay(opened)) return '';
  const day = later(opened, 3);
  return day < formatDate(now) ? '' : day;
}

/** What is written in a card: when it was opened, and a to-do for each day that must not be missed. What is over gets none. */
export function linesFor({ opened, spendBy, amount, hasFee }: Card, now = new Date()): Tree[] {
  const today = formatDate(now);
  const todo = (text: string, due: string): Tree => ({ kind: 'todo', text: `${text} @${due}`, children: [] });
  const lines: Tree[] = [{ text: 'The bonus, its terms, and a link to the offer', children: [] }, { text: `Opened: ${inWords(opened)}`, children: [] }];
  if (spendBy >= today) {
    const from = formatDate(addDays(parseDate(spendBy), -30));
    lines.push(todo(`Meet the spending${amount ? `: $${amount.toLocaleString('en-US')}` : ''} by ${inWords(spendBy)}`, from < today ? today : from));
  }
  const bonus = spendBy ? later(spendBy, 1) : later(opened, 4);
  if (bonus >= today) lines.push(todo('Is the bonus there?', bonus));
  // A month before the fee. Counted from yesterday, because today is not over yet.
  const decide = later(opened, 11);
  if (hasFee) lines.push(todo('Keep, downgrade or cancel', decide < today ? nextDue(decide, 'every year', addDays(now, -1))! : `${decide} every year`));
  return lines;
}

/** Where a new card goes on a page, which is one for cards when it has *Bonus received*. The others can have any name. */
export function cardColumn(o: Outline, page: string): string | undefined {
  const received = insideNamed(o, page, 'Bonus received');
  if (!received) return;
  const columns = o.children(page).map((id) => o.contentId(id));
  return insideNamed(o, page, 'Working on it') ?? columns[Math.max(0, columns.indexOf(received) - 1)];
}

/** Adds a card there. One with that name that stands in a column before it moves over, instead of a second one. */
export function addCard(o: Outline, page: string, card: Card, now = new Date()): { drafts: Draft[]; column: string; card: string } {
  const column = cardColumn(o, page)!;
  const columns = o.children(page).map((id) => o.contentId(id));
  const lines = linesFor(card, now);
  const found = columns.slice(0, columns.indexOf(column)).flatMap((id) => o.children(id)).find((id) => {
    const node = o.content(id);
    return node?.done === null && titleOf(node.text).toLowerCase() === card.name.toLowerCase();
  });
  const moved = found ? moveTo(o, [found], column, o.children(column).at(-1) ?? null) : [];
  if (found && moved.length) return { drafts: [...moved, ...addTo(o, o.contentId(found), lines).drafts], column, card: found };
  const { drafts, ids } = addTo(o, column, [{ text: card.name, children: lines }]);
  return { drafts, column, card: ids[0]! };
}
