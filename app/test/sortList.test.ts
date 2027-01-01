import { expect, it } from 'vitest';
import {
  addTo, link, mirror, moveTo, nodeLink, NOTES, openList, Outline, PRIVATE, remove, type Tree,
} from '@swanflowy/core';
import { applySort, inOrder, readList } from '../src/panels/sortList.ts';

const item = (text: string): Tree => ({ text, children: [] });

function list(titles = ['Zulu', 'Bravo', 'Alpha']) {
  const o = new Outline();
  const seed = addTo(o, NOTES, [{ text: 'Trip', children: titles.map(item) }, item('Outside')]);
  o.run(seed.drafts, { undo: false });
  const [root, outside] = seed.ids as [string, string];
  return { o, root, outside, ids: [...o.children(root)] };
}

it('orders the visible words naturally, leaving ties and blanks in their original order both ways', () => {
  const { o, root, ids } = list(['', '**Stop 10**', '[Stop 2](https://example.org)', 'stop 2', '   ', '!First', 'Éclair']);
  const before = readList(o, root, true);
  const order = (reverse: boolean) => inOrder(before.rows, reverse, 'en-US').map((row) => ids.indexOf(row.id));
  expect(order(false)).toEqual([5, 6, 2, 3, 1, 0, 4]);
  expect(order(true)).toEqual([1, 2, 3, 6, 5, 0, 4]);
  expect(o.children(root)).toEqual(ids);
});

it('moves a mirror by its displayed title and never writes to the original or a nested list', () => {
  const { o, root, outside, ids } = list();
  const m = mirror(o, outside, root, null);
  o.run(m.drafts);
  const first = ids[0]!;
  const children = addTo(o, first, [item('Two'), item('One')]);
  o.run(children.drafts);
  const note = link('Still here', nodeLink(first));
  o.run([{ t: 'text', id: outside, f: 'note', base: '', v: note }]);
  const original = o.get(outside);
  const before = readList(o, root, true);
  expect(applySort(o, before, inOrder(before.rows, false), true)).toBe(true);
  expect(o.children(root)).toEqual([ids[2], ids[1], m.id, first]);
  expect(o.get(m.id)?.mirrorOf).toBe(outside);
  expect(o.get(outside)).toEqual(original);
  expect(o.children(first)).toEqual(children.ids);
});

it.each(['new', 'move', 'order', 'delete', 'title', 'mirror title', 'hide completed', 'delete list'] as const)(
  'rejects the whole stale review on %s', (change) => {
    const { o, root, outside, ids } = list();
    o.run(mirror(o, outside, root, null).drafts);
    const before = readList(o, root, true);
    const id = ids[0]!;
    if (change === 'new') o.run(addTo(o, root, [item('Another')]).drafts);
    if (change === 'move') o.run(moveTo(o, [id], outside, null));
    if (change === 'order') o.run(moveTo(o, [id], root, ids[2]!));
    if (change === 'delete') o.run(remove(o, [id]));
    if (change === 'delete list') o.run(remove(o, [root]));
    if (change === 'title') o.run([{ t: 'text', id, f: 'text', base: 'Zulu', v: 'Zulu 2' }]);
    if (change === 'mirror title') o.run([{ t: 'text', id: outside, f: 'text', base: 'Outside', v: 'Island' }]);
    if (change === 'hide completed') o.run([{ t: 'set', id, f: 'done', v: Date.now() }]);
    const pending = o.pendingCount;
    const current = [...o.children(root)];
    expect(applySort(o, before, inOrder(before.rows, false), false)).toBe(false);
    expect(o.pendingCount).toBe(pending);
    expect(o.children(root)).toEqual(current);
  },
);

it('a no-op leaves Redo available and a note edit leaves a preview valid', () => {
  const { o, root, ids } = list(['Alpha', 'Bravo']);
  const review = readList(o, root, true);
  o.run([{ t: 'text', id: ids[0]!, f: 'note', base: '', v: 'Travel' }]);
  expect(applySort(o, review, inOrder(review.rows, true), true)).toBe(true);
  o.undo();
  const pending = o.pendingCount;
  expect(applySort(o, review, inOrder(review.rows, false), true)).toBe(false);
  expect(o.pendingCount).toBe(pending);
  o.redo();
  expect(o.children(root)).toEqual([...ids].reverse());
  expect(o.get(ids[0]!)?.note).toBe('Travel');
});

it.each(['table', 'board'] as const)('blocks a %s row even when only its mirror has that role', (view) => {
  const { o, root, outside } = list();
  o.run(mirror(o, root, outside, null).drafts);
  o.run([{ t: 'set', id: outside, f: 'view', v: view }]);
  expect(readList(o, root, true).blocked).toBeTruthy();
  expect(readList(o, root, true).rows).toEqual([]);
});

it('requires reopening the list after a move to another area, even on a fresh review', () => {
  const { o, root } = list();
  o.run(openList(o, PRIVATE));
  const before = readList(o, root, true, '');
  o.run(moveTo(o, [root], PRIVATE, null));
  expect(applySort(o, before, inOrder(before.rows, false), true)).toBe(false);
  expect(readList(o, root, true, '')).toMatchObject({ rows: [], blocked: expect.stringContaining('another area') });
  expect(readList(o, root, true)).toHaveProperty('rows.length', 3);
});

it('never shows the hidden original of a mirror in the preview', () => {
  const { o, root } = list();
  o.run(openList(o, PRIVATE));
  const hidden = addTo(o, PRIVATE, [item('Kept secret')]);
  o.run(hidden.drafts);
  o.run(mirror(o, hidden.ids[0]!, root, null).drafts);
  const review = readList(o, root, true);
  expect(review.blocked).toBeTruthy();
  expect(JSON.stringify(review)).not.toContain('Kept secret');
});
