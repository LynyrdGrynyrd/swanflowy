import { describe, expect, it } from 'vitest';
import { blankNode, fromText, insertTrees, isOrder, mirror, moveTo, orderAfter, outdent, Outline, readOp, remove, restore, ROOT, shift, toCopy, toText } from '../src/index.ts';
import { MemoryServer, settle } from './memory-server.ts';

function example(letters = 'AB') {
  const o = new Outline();
  const rows = (s: string, order: string) => [...s].map((id) => blankNode(id, ROOT, order, { text: id }));
  const nodes = [...rows('L', 'Zz'), ...rows(letters, 'a0'), ...rows('R', 'a1')];
  o.run(nodes.map((node) => ({ t: 'create', id: node.id, node })), { undo: false });
  return o;
}
const names = (o: Outline) => o.children(ROOT).map((id) => o.get(id)!.text).join('');
const insert = (o: Outline, after: string, text: string) => insertTrees(o, [...text].map((text) => ({ text, children: [] })), ROOT, after);

describe('siblings with identical positions', () => {
  it('leaves planning read-only and inserts in the chosen gap', () => {
    const o = example();
    const before = toCopy(o);
    const made = insert(o, 'A', 'C');
    expect(toCopy(o)).toBe(before);
    o.run(made.drafts);
    expect(names(o)).toBe('LACBR');
    expect(o.get('L')!.order).toBe('Zz');
    expect(o.get('R')!.order).toBe('a1');
    expect(o.children(ROOT).every((id) => isOrder(o.get(id)!.order))).toBe(true);
    o.undo();
    expect(names(o)).toBe('LABR');
    expect(o.undo()).toBeUndefined();
    o.redo();
    expect(names(o)).toBe('LACBR');
  });

  it('keeps the order of a paste inside a long tie after reload', () => {
    const o = example('ABCDE');
    o.run(insert(o, 'B', 'XYZ').drafts);
    expect(names(o)).toBe('LABXYZCDER');
    const again = new Outline();
    again.load(structuredClone(o.snapshot()));
    expect(names(again)).toBe(names(o));
  });

  it('mirrors at the chosen position', () => {
    const o = example();
    const made = mirror(o, 'L', ROOT, 'A');
    o.run(made.drafts);
    expect(o.children(ROOT)).toEqual(['L', 'A', made.id, 'B', 'R']);
  });

  it('undoes moving part of the tie without undoing a neighboring bullet', () => {
    const o = example('ABCDE');
    o.run(moveTo(o, ['C', 'D'], ROOT, 'A'));
    expect(names(o)).toBe('LACDBER');
    o.undo();
    expect(names(o)).toBe('LABCDER');
    o.redo();
    expect(names(o)).toBe('LACDBER');
  });

  it('moves one step within a tie', () => {
    const o = example('ABC');
    o.run(shift(o, ['A'], 1, null));
    expect(names(o)).toBe('LBACR');
    o.undo();
    expect(names(o)).toBe('LABCR');
  });

  it.each(['move', 'delete'])('can undo an earlier %s out of the tie', (action) => {
    const o = example('ABC');
    o.run(action === 'move' ? moveTo(o, ['C'], 'R', null) : remove(o, ['C']));
    o.run(insert(o, 'A', 'X').drafts);
    o.undo();
    o.undo();
    expect(names(o)).toBe('LABCR');
    o.redo();
    o.redo();
    expect(names(o)).toBe('LAXBR');
  });

  it.each([true, false])('makes room within the server key limit, tied = %s', (tied) => {
    const o = new Outline();
    const prefix = 'a0' + 'z'.repeat(1997);
    const nodes = ['A', 'B', 'C'].map((id, i) => blankNode(id, ROOT, prefix + (i === 0 ? 'L' : i === 1 && tied ? 'L' : 'M'), { text: id }));
    o.run(nodes.map((node) => ({ t: 'create', id: node.id, node })));
    const server = new MemoryServer();
    settle(o, server);
    o.run(insert(o, 'A', 'XYZ').drafts);
    for (const op of o.nextRequest().ops) expect(readOp(op)).not.toBeNull();
    settle(o, server);
    expect(names(o)).toBe('AXYZBC');
  });

  it('does not move a row that changed after planning', () => {
    const o = example('ABC');
    const plan = insert(o, 'A', 'X');
    o.run(moveTo(o, ['B'], 'R', null));
    o.run(plan.drafts);
    expect(o.get('B')!.parent).toBe('R');
    expect(names(o)).toBe('LAXCR');
  });

  it('returns a trashed row to its place after a tie has been separated', () => {
    const a = example('ABC');
    const server = new MemoryServer();
    a.run(remove(a, ['C']));
    a.run(insert(a, 'A', 'X').drafts);
    settle(a, server);
    const b = new Outline();
    settle(b, server);
    b.run(restore(b, 'C'));
    settle(b, server);
    settle(a, server);
    expect(names(a)).toBe('LAXBCR');
    b.undo();
    expect(names(b)).toBe('LAXBR');
    b.redo();
    expect(names(b)).toBe(names(a));
  });

  it('can insert before the smallest valid position without queuing an invalid key', () => {
    const o = new Outline();
    const node = blankNode('A', ROOT, 'A' + '0'.repeat(1998) + '1', { text: 'A' });
    expect(isOrder(node.order)).toBe(true);
    o.run([{ t: 'create', id: 'A', node }]);
    expect(isOrder(orderAfter(o, ROOT, null))).toBe(true);
    o.run(insertTrees(o, [{ text: 'First', children: [] }], ROOT, null).drafts);
    for (const op of o.nextRequest().ops) expect(readOp(op)).not.toBeNull();
    expect(names(o)).toBe('FirstA');
  });

  it.each([null, 'a0005'])('leaves a concurrent append at the end of the tie before %s', (next) => {
    const a = example('ABC');
    a.run(next ? [{ t: 'move', id: 'R', parent: ROOT, order: next }] : remove(a, ['R']));
    const server = new MemoryServer();
    settle(a, server);
    const b = new Outline();
    settle(b, server);
    a.run(insert(a, 'A', 'X').drafts);
    b.run(insert(b, 'C', 'Y').drafts);
    settle(b, server);
    settle(a, server);
    settle(b, server);
    expect(names(a)).toBe(next ? 'LAXBCYR' : 'LAXBCY');
    expect(names(b)).toBe(names(a));
  });

  it('keeps both inserts within the gap even when one device saw a shorter tie', () => {
    const a = example('ABCDEFGH');
    const server = new MemoryServer();
    settle(a, server);
    const b = new Outline();
    settle(b, server);
    a.run(insert(a, 'A', 'X').drafts);
    b.run(remove(b, [...'CDEFGH']));
    b.run(insert(b, 'A', 'Y').drafts);
    settle(a, server);
    settle(b, server);
    settle(a, server);
    expect(names(a)).toMatch(/^LA(XY|YX)BR$/);
    expect(names(b)).toBe(names(a));
    b.undo();
    settle(b, server);
    expect(names(b)).toBe('LAXBR');
  });

  it('yields to a move on another device', () => {
    const server = new MemoryServer();
    const o = example();
    settle(o, server);
    const other = new Outline();
    settle(other, server);
    o.run(insert(o, 'A', 'C').drafts);
    other.run(moveTo(other, ['B'], 'R', null));
    settle(other, server);
    for (const op of o.nextRequest().ops) expect(readOp(op)).toEqual(op);
    settle(o, server);
    settle(other, server);
    expect(other.get('B')!.parent).toBe('R');
    expect(names(o)).toBe('LACR');
    expect(names(other)).toBe(names(o));
    o.undo();
    settle(o, server);
    expect(o.get('B')!.parent).toBe('R');
  });

  it('agrees on existing positions when two devices insert offline', () => {
    const server = new MemoryServer();
    const a = example('ABCD');
    settle(a, server);
    const b = new Outline();
    settle(b, server);
    a.run(insert(a, 'A', 'X').drafts);
    b.run(insert(b, 'C', 'Y').drafts);
    settle(a, server);
    settle(b, server);
    settle(a, server);
    expect(names(a)).toBe('LAXBCYDR');
    expect(names(b)).toBe(names(a));
  });
});

describe('moving out', () => {
  const plan = (text: string) => {
    const o = new Outline();
    o.run(insertTrees(o, fromText(text), ROOT, null).drafts, { undo: false });
    const find = (name: string) => [...o.walk()].find((n) => n.text === name)!.id;
    return { o, find, shown: () => toText(o, o.children(ROOT)) };
  };
  const TRIP = '- Trip\n  - Pack\n    - Coat\n  - Book\n    - Hotel\n  - Pay\n- Home';

  it('leaves every line where it is, and is one undo', () => {
    const { o, find, shown } = plan(TRIP);
    o.run(outdent(o, [find('Pack')], find('Trip')));
    expect(shown()).toBe('- Trip\n- Pack\n  - Coat\n  - Book\n    - Hotel\n  - Pay\n- Home');
    o.undo();
    expect(shown()).toBe(TRIP);
    expect(o.undo()).toBeUndefined();
  });

  it('does so for several, with what is below in the last one', () => {
    const { o, find, shown } = plan(TRIP);
    o.run(outdent(o, [find('Pack'), find('Book')], find('Trip')));
    expect(shown()).toBe('- Trip\n- Pack\n  - Coat\n- Book\n  - Hotel\n  - Pay\n- Home');
  });

  it('leaves alone what is hidden, and opens what was folded', () => {
    const { o, find, shown } = plan(TRIP);
    o.run([{ t: 'set', id: find('Pack'), f: 'collapsed', v: true }], { undo: false });
    o.run(outdent(o, [find('Pack')], find('Trip'), (id) => id !== find('Book')));
    expect(shown()).toBe('- Trip\n  - Book\n    - Hotel\n- Pack\n  - Coat\n  - Pay\n- Home');
    expect(o.get(find('Pack'))!.collapsed).toBe(false);
  });

  it('makes no columns of what is below a board', () => {
    const { o, find, shown } = plan(TRIP);
    o.run([{ t: 'set', id: find('Pack'), f: 'view', v: 'board' }], { undo: false });
    o.run(outdent(o, [find('Pack')], find('Trip')));
    expect(shown()).toBe('- Trip\n  - Book\n    - Hotel\n  - Pay\n- Pack\n  - Coat\n- Home');
  });

  it('takes only that one out of a mirror', () => {
    const { o, find } = plan(TRIP);
    const { drafts, id } = mirror(o, find('Trip'), find('Home'), null);
    o.run(drafts, { undo: false });
    o.run(outdent(o, [find('Pack')], id));
    expect(o.children(find('Trip')).map((k) => o.get(k)!.text)).toEqual(['Book', 'Pay']);
    expect(o.children(find('Home'))).toEqual([id, find('Pack')]);
    expect(o.children(find('Pack')).map((k) => o.get(k)!.text)).toEqual(['Coat']);
  });

  it('puts nothing into a mirror, nor a bullet into itself', () => {
    const { o, find, shown } = plan(TRIP);
    const { drafts, id } = mirror(o, find('Home'), find('Trip'), find('Pack'));
    o.run(drafts, { undo: false });
    o.run(outdent(o, [id], find('Trip')));
    expect(shown()).toBe('- Trip\n  - Pack\n    - Coat\n  - Book\n    - Hotel\n  - Pay\n- Home\n- Home');
    o.undo();
    // Below "Pack" is a mirror of it now.
    o.run(mirror(o, find('Pack'), find('Trip'), find('Pack')).drafts, { undo: false });
    o.run(outdent(o, [find('Pack')], find('Trip')));
    expect(o.children(find('Trip')).map((k) => o.content(k)!.text)).toEqual(['Pack']);
    expect(o.children(find('Pack')).map((k) => o.content(k)!.text)).toEqual(['Coat', 'Home', 'Book', 'Pay']);
  });
});
