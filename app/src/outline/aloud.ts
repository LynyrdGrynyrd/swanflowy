import { describeDue, dueIn, joinDue, linksWritten, type Kind, type Row } from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { isCard, isColumn, isTitle } from '../screen.ts';
import { ui } from '../ui.ts';
import { isBroken } from './actions.ts';
import { kindName } from './commands.ts';
import { activeSpot, spotOf, type Area } from './spot.ts';

const count = (n: number, what: string) => n > 0 && `${n} ${what}${n > 1 ? 's' : ''}`;

/** A to-do says what it is with its box, and an idea with its icon. */
const hasMark = (kind: Kind) => kind === 'todo' || kind === 'idea';
/** What the text of a bullet is called. The other kinds say it here, so that it is also heard when the caret is elsewhere. */
export const textName = (kind: Kind) => (kind === 'bullet' || hasMark(kind) ? 'Bullet' : kindName(kind));

/** What can be seen of a bullet besides its text, in words. A plain one at the top level has nothing to say. */
function describe(row: Row): string {
  const node = outline.get(row.cid);
  if (!node) return '';
  const inside = outline.children(row.cid).length;
  const isOnBoard = isColumn(row) || isCard(row);
  const due = dueIn(node);
  return [
    isTitle(row) && 'title of this page',
    isColumn(row) && 'column',
    hasMark(node.kind) && kindName(node.kind),
    node.done !== null && 'completed',
    due && describeDue(joinDue(due.date, due.repeat)),
    node.starred !== null && 'starred',
    node.priority && `priority ${node.priority}`,
    isBroken(row) ? 'mirror, the original is in the trash' : row.id !== row.cid && 'mirror',
    node.view === 'board' && 'board',
    row.hasChildren && !row.open && !isOnBoard && 'collapsed',
    inside > 0 && (!row.open || isOnBoard) && `${inside} inside`,
    node.kind !== 'code' && count(linksWritten(node.text).length, 'link'),
    count(node.files.length, 'file'),
    row.depth > 0 && !isOnBoard && `level ${row.depth + 1}`,
  ].filter(Boolean).join(', ');
}

/**
 * Describes the bullet that the caret comes to. That is written down at this moment and for this one alone, so it costs
 * the others nothing, however many there are.
 */
export function attachDescription({ root, signal, on }: Area) {
  const about = root.querySelector('#about-bullet')!;
  const now = () => {
    const spot = activeSpot();
    return spot?.field === 'text' ? describe(spot.row) : '';
  };
  on('focusin', (e) => {
    about.textContent = now();
    if (about.textContent) spotOf(e.target)?.el.setAttribute('aria-describedby', about.id);
  });
  on('focusout', (e) => (e.target as Element).removeAttribute('aria-describedby'));
  // What changes while the caret stays is said by `say`. NVDA would read out a new description as well, so there is none until the caret is back.
  const check = () => about.textContent && requestAnimationFrame(() => { if (about.textContent !== now()) about.textContent = ''; });
  const off = [outline.subscribe(check), ui.subscribe(check)];
  signal.addEventListener('abort', () => off.forEach((stop) => stop()));
}
