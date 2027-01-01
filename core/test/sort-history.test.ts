import { expect, it } from 'vitest';
import { blankNode, moveTo, Outline, remove, ROOT } from '../src/index.ts';
import { MemoryServer, settle } from './memory-server.ts';

function devices() {
  const server = new MemoryServer();
  const writer = new Outline();
  const phone = new Outline();
  server.put(blankNode('list', ROOT, 'a0'));
  server.put(blankNode('other', ROOT, 'a1'));
  [...'EDCAB'].forEach((id, i) => server.put(blankNode(id, 'list', 'a' + i, { text: id })));
  const sync = (first: Outline) => {
    settle(first, server);
    settle(first === writer ? phone : writer, server);
  };
  sync(writer);
  const sort = (ids: string) => writer.run(moveTo(writer, [...ids], 'list', null), { guardMoves: true });
  sort('ABCDE');
  sync(writer);
  return { writer, phone, server, sync, sort };
}

it('leaves later moves and deletions alone on Undo and checks positions again on Redo', () => {
  const { writer, phone, server, sync } = devices();
  // Change only the parent of A and only the position of B.
  phone.run([{ t: 'move', id: 'A', parent: 'other', order: phone.get('A')!.order }]);
  phone.run(moveTo(phone, ['B'], 'list', 'E'));
  phone.run(remove(phone, ['C']));
  phone.run([{ t: 'text', id: 'E', f: 'note', base: '', v: 'Keep this' }]);
  sync(phone);
  const changed = ['A', 'B', 'C'].map((id) => server.get(id));

  const undo = writer.undo();
  expect(writer.nextRequest().ops.map((op) => op.id).sort()).toEqual(['D', 'E']);
  expect(undo?.skipped).toBe(3);
  sync(writer);
  for (const o of [writer, phone]) {
    expect(o.children('list')).toEqual(['E', 'D', 'B']);
    expect(['A', 'B', 'C'].map((id) => o.get(id))).toEqual(changed);
    expect(o.get('E')!.note).toBe('Keep this');
  }

  phone.run(moveTo(phone, ['D'], 'other', 'A'));
  sync(phone);
  const moved = server.get('D');
  const redo = writer.redo();
  expect(writer.nextRequest().ops.map((op) => op.id)).toEqual(['E']);
  expect(redo?.skipped).toBe(1);
  sync(writer);
  for (const o of [writer, phone]) {
    expect(['A', 'B', 'C'].map((id) => o.get(id))).toEqual(changed);
    expect(o.get('D')).toEqual(moved);
    expect(o.get('E')!.note).toBe('Keep this');
  }
});

it.each(['undo', 'redo'] as const)('skips the entire %s without reviving the deleted list or adding empty history', (action) => {
  const { writer, phone, server, sync } = devices();
  if (action === 'redo') {
    writer.undo();
    sync(writer);
  }
  phone.run(remove(phone, ['list']));
  sync(phone);
  const before = server.seq;
  const result = writer[action]();
  expect(writer.pendingCount).toBe(0);
  expect(result?.skipped).toBe(5);
  expect(result?.change).toBeUndefined();
  expect(writer.undo()).toBeUndefined();
  expect(writer.redo()).toBeUndefined();
  sync(writer);
  expect(server.seq).toBe(before);
  expect(phone.isDeleted('list')).toBe(true);
});

it('undoes and redoes successive sorts even though restoring a position gives it a fresh move stamp', () => {
  const { writer, phone, sync, sort } = devices();
  const check = (ids: string) => {
    sync(writer);
    for (const o of [writer, phone]) expect(o.children('list')).toEqual([...ids]);
  };
  sort('EDCBA');
  check('EDCBA');
  writer.undo();
  check('ABCDE');
  writer.undo();
  check('EDCAB');
  expect(writer.undo()).toBeUndefined();
  writer.redo();
  check('ABCDE');
  writer.redo();
  check('EDCBA');
  expect(writer.redo()).toBeUndefined();
});
