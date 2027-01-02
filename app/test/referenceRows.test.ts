import { expect, it, vi } from 'vitest';
import {
  blankNode, CHECK_INS, JOURNAL, MOMENTS, moveTo, NEWER, NOTES, Outline, planOf, PRIVATE, ROOT, type Node,
} from '@swanflowy/core';
import { canReference, readReference } from '../src/outline/referenceRows.ts';

const row = (id: string, parent = ROOT, fields: Partial<Node> = {}) => blankNode(id, parent, 'a0', { text: id, ...fields });
function outline(...rows: Node[]) {
  const o = new Outline();
  o.load({ rows, pending: [], cursor: 0, epoch: null });
  return o;
}
const read = (o: Outline, id: string, limit = 100) => readReference(o, id, new Set(), limit);

it('reads the words at the chosen place without opening links, naming files or editing the list', () => {
  const o = outline(
    row(NOTES), row('work', NOTES, { text: '**Work**' }), row('here', 'work', { mirrorOf: 'meeting' }),
    row('meeting', ROOT, { text: '**Meeting**', note: 'See [agenda](#/target)', collapsed: true }),
    row('task', 'meeting', {
      text: '*Book* a room', kind: 'todo', done: 1, note: 'Ask [here](#/target)',
      files: [{ id: 'file', name: 'details.pdf', type: 'application/pdf', size: 1, hash: '0'.repeat(64) }],
    }),
    row(PRIVATE), row('target', PRIVATE, { text: 'Secret' }),
  );
  const before = o.version;
  expect(canReference(o, 'here')).toBe(true);
  expect(read(o, 'here')).toEqual({
    path: ['Work'], title: 'Meeting', note: 'See agenda', more: false,
    rows: [{ key: 'task', text: 'Book a room', note: 'Ask here', depth: 0, done: true, hasChildren: false }],
  });
  expect(o.version).toBe(before);
  expect(o.get('meeting')?.collapsed).toBe(true);
});

it.each([PRIVATE, JOURNAL, '2030-05-01', planOf('2030-05-01'), CHECK_INS, MOMENTS, NEWER])(
  'leaves out %s and its descendants even when moved or mirrored in either direction', (area) => {
    const o = outline(
      row('list'), row('safe', 'list'), row(area, 'safe'), row('secret', area),
      row('outside', 'safe', { mirrorOf: 'secret' }), row('inside', area, { mirrorOf: 'safe' }),
      row('chain', 'safe', { mirrorOf: 'outside' }),
    );
    for (const id of [area, 'secret', 'inside', 'outside', 'chain']) {
      expect(canReference(o, id)).toBe(false);
      expect(read(o, id)).toBeUndefined();
    }
    expect(read(o, 'list', 1)).toMatchObject({ rows: [{ text: 'safe', hasChildren: false }], more: false });
  },
);

it.each(['table', 'board'] as const)('skips the whole %s and mirrors of its contents', (view) => {
  const o = outline(
    row(NOTES), row('list', NOTES), row('grid', 'list', { view }), row('group', 'grid'), row('cell', 'group'),
    row('copy', 'list', { mirrorOf: 'cell' }), row('inside', 'group', { mirrorOf: 'list' }),
  );
  for (const id of [ROOT, NOTES, 'grid', 'group', 'cell', 'copy', 'inside']) expect(canReference(o, id)).toBe(false);
  expect(read(o, 'list')).toMatchObject({ rows: [], more: false });
});

it('rechecks both paths after a rename, deletion or move into Private', () => {
  const o = outline(row(PRIVATE), row('folder'), row('list', 'folder'), row('place'), row('copy', 'place', { mirrorOf: 'list' }));
  o.run([{ t: 'text', f: 'text', id: 'list', base: 'list', v: 'Agenda' }]);
  expect(read(o, 'copy')?.title).toBe('Agenda');
  for (const id of ['folder', 'place']) {
    o.run([{ t: 'set', id, f: 'deleted', v: 1 }]);
    expect(read(o, 'copy')).toBeUndefined();
    o.undo();
    expect(canReference(o, 'copy')).toBe(true);
    o.run(moveTo(o, [id], PRIVATE, null));
    expect(read(o, 'copy')).toBeUndefined();
    o.undo();
  }
});

it('folds repeated branches separately and stops a mirror from leading back to a parent', () => {
  const o = outline(
    row('list'), row('a', 'list', { mirrorOf: 'day' }), row('b', 'list', { mirrorOf: 'day' }),
    row('day'), row('agenda', 'day', { collapsed: true }), row('lunch', 'agenda'), row('loop', 'lunch', { mirrorOf: 'list' }),
  );
  const all = read(o, 'list')!;
  expect(all.rows.map((r) => r.depth)).toEqual([0, 1, 2, 0, 1, 2]);
  expect(new Set(all.rows.map((r) => r.key)).size).toBe(6);
  const folded = readReference(o, 'list', new Set([all.rows[1]!.key]), 5)!;
  expect(folded.rows).toEqual(all.rows.filter((_, i) => i !== 2));
  expect(folded.rows.at(-1)?.hasChildren).toBe(false);
  expect(folded.more).toBe(false);
});

it('stops after finding the next visible row and keeps the last fold button in the batch', () => {
  const o = outline(row('list'), row('group', 'list'), ...Array.from({ length: 1000 }, (_, i) => row('item' + i, 'group')));
  const get = vi.spyOn(o, 'get');
  expect(read(o, 'list', 1)).toMatchObject({ rows: [{ text: 'group', hasChildren: true }], more: true });
  expect(readReference(o, 'list', new Set(['group']), 1)).toMatchObject({ rows: [{ hasChildren: true }], more: false });
  expect(get.mock.calls.length).toBeLessThan(50);
  expect(read(o, 'list', 101)?.rows).toHaveLength(101);
});

it('keeps code literal in both the title and the list', () => {
  const text = '**a**\n  + b';
  const o = outline(row('rootCode', ROOT, { kind: 'code', text }), row('nested', 'rootCode', { kind: 'code', text }));
  expect(read(o, 'rootCode')).toMatchObject({ title: text, rows: [{ text }] });
});
