import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blankNode, bringBack, fromOpml, fromText, insertTrees, isOrder, mirror, moveTo, orderAfter, outdent, Outline, purge, readOp, remove, restore, ROOT, shift, toCopy, toOpml, toText } from '../src/index.ts';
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

describe('cutting and pasting', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  /** Cuts, then pastes at the end of a list, or says that only new ones are possible. */
  function plan(text: string) {
    const o = new Outline();
    o.run(insertTrees(o, fromText(text), ROOT, null).drafts, { undo: false });
    const find = (name: string) => [...o.walk()].find((n) => n.text === name)!.id;
    const cut = (...ids: string[]) => {
      const trees = fromOpml(toOpml(o, ids));
      vi.advanceTimersByTime(10);
      o.run(remove(o, ids));
      const at = Date.now();
      vi.advanceTimersByTime(10);
      return (to: string, edited?: string) => {
        const back = bringBack(o, trees, to, o.children(to).at(-1) ?? null, at, edited);
        if (back) o.run(back.drafts);
        return back?.ids ?? null;
      };
    };
    return { o, find, cut, shown: () => toText(o, o.children(ROOT)) };
  }
  const HOME = '- Trip\n  - Pack\n    - Coat\n  - Pay\n  - Hotel\n- Home';

  it('brings the same bullets to another place, once', () => {
    const { o, find, cut, shown } = plan(HOME);
    const [trip, pack, hotel, home] = ['Trip', 'Pack', 'Hotel', 'Home'].map(find) as [string, string, string, string];
    const pasteTo = cut(pack, hotel);
    expect(pasteTo(home)).toEqual([pack, hotel]);
    const pasted = '- Trip\n  - Pay\n- Home\n  - Pack\n    - Coat\n  - Hotel';
    expect(shown()).toBe(pasted);
    expect(pasteTo(home)).toBeNull();
    o.undo();
    expect([shown(), o.trash().map((n) => n.id).sort()]).toEqual(['- Trip\n  - Pay\n- Home', [pack, hotel].sort()]);
    o.undo();
    expect([shown(), o.trash()]).toEqual([HOME, []]);
    o.redo();
    o.redo();
    expect(shown()).toBe(pasted);
    // Out of the trash by another way, they are somewhere already.
    const again = cut(trip);
    o.run(restore(o, trip));
    expect(again(home)).toBeNull();
  });

  it('does not when they are gone for good, or would go into themselves', () => {
    const { o, find, cut } = plan(HOME);
    const [pack, coat, home] = [find('Pack'), find('Coat'), find('Home')];
    o.run(mirror(o, pack, home, null).drafts, { undo: false });
    const copy = o.children(home)[0]!;
    // Its original is still where it was.
    expect(cut(copy)(coat)).toBeNull();
    o.undo();
    // This one lives on in the place of its mirror.
    expect(cut(pack)(coat)).toBeNull();
    o.undo();
    const pasteTo = cut(find('Trip'));
    o.run(purge(o, find('Home')), { undo: false });
    o.run(purge(o, o.trash()[0]!.id), { undo: false });
    expect(pasteTo(ROOT)).toBeNull();
  });

  it('does not after they were deleted once more, nor while their words are edited', () => {
    const { o, find, cut, shown } = plan(HOME);
    const [trip, coat, home] = [find('Trip'), find('Coat'), find('Home')];
    const pasteTo = cut(trip);
    expect(pasteTo(home)).toEqual([trip]);
    o.run([{ t: 'text', id: coat, f: 'text', base: 'Coat', v: 'Raincoat' }]);
    o.run(remove(o, [trip]));
    expect(pasteTo(home)).toBeNull();
    for (let i = 0; i < 4; i++) o.undo();
    expect(shown()).toBe(HOME);
    o.run(mirror(o, coat, home, null).drafts);
    const before = shown();
    expect(cut(trip)(ROOT, coat)).toBeNull();
    o.undo();
    expect(shown()).toBe(before);
    // Nor from a list that is deleted by now.
    const last = cut(coat);
    o.run(remove(o, [home]));
    expect(last(trip)).toBeNull();
  });

  it('puts them where they are pasted also when they shared their position with another', () => {
    const o = example();
    const trees = fromOpml(toOpml(o, ['A']));
    o.run(remove(o, ['A']));
    // This gives the other one a position of its own.
    o.run(insert(o, 'L', 'C').drafts);
    o.run(insert(o, 'B', 'D').drafts);
    o.run(bringBack(o, trees, 'R', null, o.get('A')!.deleted!)!.drafts);
    expect([names(o), o.children('R')]).toEqual(['LCBDR', ['A']]);
  });

  it('leaves mirrors as they were, of one that is cut and of one inside of it', () => {
    const { o, find, cut, shown } = plan(HOME);
    const [trip, pack, pay, home] = ['Trip', 'Pack', 'Pay', 'Home'].map(find) as [string, string, string, string];
    o.run(mirror(o, pay, home, null).drafts, { undo: false });
    o.run(mirror(o, pack, home, null).drafts, { undo: false });
    const mirrors = [...o.children(home)];
    const before = shown();
    expect(cut(pack)(ROOT)).toEqual([pack]);
    expect(o.children(home)).toEqual(mirrors);
    expect(o.children(ROOT)).toEqual([trip, home, pack]);
    o.undo();
    o.undo();
    expect(shown()).toBe(before);
    // The ones inside go back between the others.
    expect(cut(trip)(ROOT)).toEqual([trip]);
    expect(o.children(home)).toEqual(mirrors);
    expect(o.children(trip).map((id) => o.get(id)!.text)).toEqual(['Pack', 'Pay', 'Hotel']);
    expect(o.trash()).toEqual([]);
    // A mirror stays one.
    expect(cut(mirrors[0]!)(ROOT)).toEqual([mirrors[0]]);
    expect(o.get(mirrors[0]!)!.mirrorOf).toBe(pack);
  });
});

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
