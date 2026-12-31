import { canMove, isMoments, momentDay, moveTo, ROOT, unfold, type Row } from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { isColumn, live, onDeletedNotes, run } from '../screen.ts';
import { toast, ui } from '../ui.ts';
import { undo } from './actions.ts';
import { nameOf } from './names.ts';

interface Drop {
  parent: string;
  /** Row the target is shown under; opened when something is dropped into it. */
  holder: Row | null;
  after: string | null;
  line: { x: number; y: number; width: number; height: number };
}

const THICK = 3;
/** This close to the edge, or beyond it, it scrolls. */
const EDGE = 60;

/** Drag bullets by their dot, within lists, boards and tables, and between them. */
export function startDrag(down: PointerEvent, root: HTMLElement, rows: Row[], onStart: () => void) {
  const off = new AbortController();
  const moving = new Set(rows.map((r) => r.key));
  let started = false;
  let drop: Drop | null = null;
  let last = down;
  let frame = 0;
  /** The board or the table it was last over. */
  let board: Element | null = null;
  const marker = document.createElement('div');
  marker.className = 'drop-line';
  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  ghost.textContent = rows.length > 1 ? `${rows.length} bullets` : nameOf(rows[0]!.cid);

  const begin = () => {
    started = true;
    onStart();
    document.body.append(marker, ghost);
    document.body.classList.add('dragging');
    (document.activeElement as HTMLElement | null)?.blur();
    for (const key of moving) {
      const el = root.querySelector(`[data-key="${CSS.escape(key)}"]`);
      (el?.closest('tr') ?? el)?.classList.add('lifted');
    }
    navigator.vibrate?.(10);
    scroll();
  };

  const place = () => {
    ghost.style.transform = `translate(${last.clientX + 14}px, ${last.clientY + 10}px)`;
    drop = findDrop(root, last.clientX, last.clientY, rows);
    // A mirror can be visible while its original is in the trash.
    if (drop && (outline.isDeleted(drop.parent) || !canMove(outline, rows.map((r) => r.id), drop.parent))) drop = null;
    marker.hidden = drop === null;
    if (!drop) return;
    const { x, y, width, height } = drop.line;
    Object.assign(marker.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
  };

  const scroll = () => {
    const by = (at: number, start: number, end: number) => (at < start + EDGE ? Math.max(-EDGE, at - start - EDGE) : Math.max(0, Math.min(EDGE, at - end + EDGE)));
    const down = by(last.clientY, 0, innerHeight);
    board = document.elementFromPoint(last.clientX, last.clientY)?.closest('.board, .cells') ?? board;
    const box = board?.getBoundingClientRect();
    const across = box && last.clientY > box.top && last.clientY < box.bottom ? by(last.clientX, box.left, box.right) : 0;
    if (down || across) {
      scrollBy(0, down / 5);
      board?.scrollBy(across / 5, 0);
      place();
    }
    frame = requestAnimationFrame(scroll);
  };

  const finish = (apply: boolean) => {
    off.abort();
    if (!started) return;
    cancelAnimationFrame(frame);
    marker.remove();
    ghost.remove();
    document.body.classList.remove('dragging');
    // Firefox selects words meanwhile, and would drag those the next time.
    getSelection()?.removeAllRanges();
    for (const el of root.querySelectorAll('.lifted')) el.classList.remove('lifted');
    if (!apply || !drop || outline.isDeleted(drop.parent) || rows.some((r) => outline.isDeleted(r.id))) return;
    const drafts = moveTo(outline, rows.map((r) => r.id), drop.parent, drop.after);
    if (drop.holder) drafts.push(...unfold(outline, drop.holder.id));
    const before = outline.children(drop.parent).join();
    run(drafts);
    // A finger slips more easily than a mouse, and has no Ctrl Z.
    const moved = outline.children(drop.parent).join() !== before;
    if (moved && (live.search || down.pointerType !== 'mouse')) toast('Moved', { label: 'Undo', run: undo });
    ui.set({ selection: null });
  };

  const options = { signal: off.signal };
  addEventListener('pointermove', (e) => {
    if (e.pointerId !== down.pointerId) return;
    last = e;
    if (!started && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 5) begin();
    if (started) place();
  }, options);
  addEventListener('pointerup', (e) => e.pointerId === down.pointerId && finish(true), options);
  addEventListener('pointercancel', () => finish(false), options);
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !started) return;
    e.preventDefault();
    e.stopPropagation();
    finish(false);
  }, { ...options, capture: true });
}

function findDrop(root: HTMLElement, x: number, y: number, dragged: Row[]): Drop | null {
  const isMoving = (row: Row | null): boolean => row !== null && (dragged.some((r) => r.key === row.key) || isMoving(row.parent));
  const under = document.elementsFromPoint(x, y).find((el) => root.contains(el) && el.closest('.board, .cells'));
  if (under?.closest('[data-gap]')) return null;
  const column = under?.closest<HTMLElement>('.column');
  if (column) return dropOnBoard(column, x, y, dragged[0]!, isMoving);
  const table = under?.closest<HTMLElement>('.cells');
  if (table) return dropInTable(table, y, isMoving);

  // Lines of the list, top to bottom, leaving out what is being dragged.
  const lines = [...root.querySelectorAll<HTMLElement>('.rows > .row')]
    .map((el) => ({ el, row: live.layout.byKey.get(el.dataset.key!)! }))
    .filter((l) => l.row && !isMoving(l.row));
  const first = lines[0];
  if (!first) return null;
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const box = lines[mid]!.el.getBoundingClientRect();
    if (y > box.top + box.height / 2) lo = mid + 1;
    else hi = mid;
  }
  const above = lines[lo - 1];
  const below = lines[lo];
  const indent = parseFloat(getComputedStyle(root).getPropertyValue('--indent')) || 28;
  const dot = first.el.querySelector('.bullet')!.getBoundingClientRect();
  const left = dot.left - first.row.depth * indent;
  // How far right the pointer is decides how deep the bullet goes, within what the neighbours allow.
  const deepest = above ? above.row.depth + (above.row.loop || above.row.view !== 'list' ? 0 : 1) : 0;
  const shallowest = below ? Math.min(below.row.depth, deepest) : 0;
  const depth = Math.max(shallowest, Math.min(deepest, Math.floor((x - left) / indent)));
  const width = root.getBoundingClientRect().right - left - depth * indent - 8;
  const edge = above ? above.el.getBoundingClientRect().bottom : first.el.getBoundingClientRect().top;
  const line = { x: left + depth * indent, y: edge - THICK / 2, width, height: THICK };
  let holder: Row | null = null;
  let after: string | null = null;
  if (!above || depth > above.row.depth) holder = above?.row ?? null;
  else {
    let beside = above.row;
    while (beside.depth > depth) beside = beside.parent!;
    after = beside.id;
  }
  // Above the first row, Home is the only destination while Notes is in Trash.
  const page = ui.get().root;
  const parent = after ? outline.get(after)!.parent : holder?.cid ?? (onDeletedNotes(page) ? ROOT : page);
  // Moments can trade places only within a day. The last of a newer day can be anywhere in storage.
  if (isMoments(outline, parent) && outline.get(parent)?.view === 'list' && dragged.every((r) => outline.get(r.id)?.parent === parent)) {
    const day = (id: string) => momentDay(outline.content(id) ?? outline.get(id)!);
    const when = day(dragged[0]!.id);
    if (dragged.some((r) => day(r.id) !== when)) return null;
    if (!after || day(after) !== when) {
      if (!below || below.row.depth !== depth || day(below.row.id) !== when) return null;
      after = null;
    }
  }
  return { parent, holder, after, line };
}

/** Between two rows of a table, where it becomes a row as well. */
function dropInTable(table: HTMLElement, y: number, isMoving: (row: Row | null) => boolean): Drop | null {
  const lines = [...table.querySelectorAll('tr:not([data-gap])')]
    .map((el) => ({ box: el.getBoundingClientRect(), row: live.layout.byKey.get(el.querySelector<HTMLElement>('[data-key]')!.dataset.key!)! }))
    .filter((l) => !isMoving(l.row));
  const first = lines[0];
  if (!first || isMoving(first.row.parent)) return null;
  const above = lines.findLast(({ box }) => y > box.top + box.height / 2);
  const { left, width } = table.getBoundingClientRect();
  return {
    parent: outline.get(first.row.id)!.parent, holder: null, after: above?.row.id ?? null,
    line: { x: left, y: (above ? above.box.bottom : first.box.top) - THICK / 2, width: Math.min(width, first.box.width), height: THICK },
  };
}

function dropOnBoard(column: HTMLElement, x: number, y: number, dragged: Row, isMoving: (row: Row | null) => boolean): Drop | null {
  const target = live.layout.byKey.get(column.dataset.column!);
  if (!target) return null;
  const box = column.getBoundingClientRect();
  if (isColumn(dragged) && dragged.parent?.key === target.parent?.key) {
    const before = x < box.left + box.width / 2;
    const siblings = outline.children(outline.get(target.id)!.parent);
    const after = before ? (siblings[siblings.indexOf(target.id) - 1] ?? null) : target.id;
    return {
      parent: outline.get(target.id)!.parent, holder: null, after: after === dragged.id ? (siblings[siblings.indexOf(after) - 1] ?? null) : after,
      line: { x: (before ? box.left - 7 : box.right + 5), y: box.top, width: THICK, height: box.height },
    };
  }
  if (isMoving(target)) return null;
  let after: string | null = null;
  let at = column.querySelector('.cards')!.getBoundingClientRect().top;
  for (const card of column.querySelectorAll<HTMLElement>('.card')) {
    const row = live.layout.byKey.get(card.dataset.key!)!;
    if (isMoving(row)) continue;
    const c = card.getBoundingClientRect();
    if (y < c.top + c.height / 2) break;
    after = row.id;
    at = c.bottom + 3;
  }
  return { parent: target.cid, holder: null, after, line: { x: box.left + 8, y: at - THICK / 2, width: box.width - 16, height: THICK } };
}
