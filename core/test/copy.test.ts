import { describe, expect, it } from 'vitest';
import {
  addTo, fromCopy, fromText, INBOX, insertTrees, mirror, newId, openDays, Outline, purge, remove, ROOT, setDone, toCopy, toText, type FileRef,
} from '../src/index.ts';

const FILE: FileRef = { id: newId(), hash: 'a'.repeat(64), name: 'boat.jpg', type: 'image/jpeg', size: 10 };
const all = (o: Outline) => toText(o, o.children(ROOT));
const find = (o: Outline, text: string) => o.all().find((n) => n.text === text)!;

/** An outline with some of everything. */
function build() {
  const o = new Outline();
  o.run(insertTrees(o, fromText('- Trip\n  - [ ] Pack @2027-01-02 09:00 every year\n    > the red bag\n  - Boat\n- House\n  - Old'), ROOT, null).drafts);
  o.run(addTo(o, INBOX, fromText('- [ ] Milk')).drafts);
  o.run(openDays(o, ['2026-12-24']));
  o.run([
    { t: 'text', id: '2026-12-24', f: 'note', base: '', v: '#mood:4' }, { t: 'file+', id: find(o, 'Boat').id, file: FILE },
    { t: 'text', id: find(o, 'House').id, f: 'note', base: '', v: `see [Trip](#/${find(o, 'Trip').id})` },
  ]);
  o.run(mirror(o, find(o, 'Trip').id, find(o, 'House').id, null).drafts);
  o.run(remove(o, [find(o, 'Old').id]));
  return o;
}

describe('a copy of everything', () => {
  it('makes a new device the same as the old one', () => {
    const old = build();
    const o = new Outline();
    const { drafts, bullets, damaged, inTrash, blocked } = fromCopy(o, toCopy(old));
    expect([bullets, damaged, inTrash, blocked]).toEqual([old.all().length, 0, 1, 0]);
    o.run(drafts);
    expect(all(o)).toBe(all(old));
    expect(o.trash().map((n) => n.text)).toEqual(['Old']);
    const plain = (x: Outline) => x.all().map(({ st: _, updated: _u, seq: _s, ...n }) => n).sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(plain(o)).toEqual(plain(old));
    expect(fromCopy(o, toCopy(old)).drafts).toEqual([]);
  });

  it('only adds what is missing, and leaves alone what is here', () => {
    const o = build();
    const copy = toCopy(o);
    const trip = find(o, 'Trip').id;
    o.run([{ t: 'text', id: trip, f: 'text', base: 'Trip', v: 'Trip to Oslo' }]);
    o.run(remove(o, [find(o, 'Milk').id]));
    const before = all(o);
    expect(fromCopy(o, copy)).toEqual({ drafts: [], bullets: 0, damaged: 0, inTrash: 0, blocked: 0 });
    // Deleted for good it has to come back under another name, and what points to it has to follow.
    for (const id of [find(o, 'House').id, trip]) {
      o.run(remove(o, [id]));
      o.run(purge(o, id));
    }
    const { drafts, bullets } = fromCopy(o, copy);
    o.run(drafts);
    expect(bullets).toBe(5);
    const again = find(o, 'Trip').id;
    expect(again).not.toBe(trip);
    expect(find(o, 'House').note).toBe(`see [Trip](#/${again})`);
    expect(o.mirrorsOf(again)).toHaveLength(1);
    expect(all(o)).toBe(before.replaceAll('Trip to Oslo', 'Trip').replaceAll(trip, again));
    // The same after the app was closed and opened again.
    const next = new Outline();
    const { rows, pending, cursor, epoch } = o.snapshot();
    next.load({ rows, pending, cursor, epoch });
    expect(all(next)).toBe(all(o));
    // And a second time there is nothing left to add.
    expect(fromCopy(next, copy).drafts).toEqual([]);
  });

  it('brings back the lines of a log so that completing knows them', () => {
    const [monday, now] = [new Date(2026, 11, 21, 9), new Date(2026, 11, 22, 9)];
    const o = new Outline();
    o.run(insertTrees(o, fromText('- [ ] Water the plants @2026-12-21 every day\n  - Log'), ROOT, null).drafts);
    const plants = () => find(o, 'Water the plants @2026-12-22 every day') ?? find(o, 'Water the plants @2026-12-23 every day');
    o.run(setDone(o, [o.children(ROOT)[0]!], true, monday));
    o.run(setDone(o, [plants().id], true, now));
    const [before, copy] = [all(o), toCopy(o)];
    const away = (id: string) => {
      o.run(remove(o, [id]));
      o.run(purge(o, id));
    };
    // Only one line, and then all of it.
    for (const text of ['Tue, Dec 22, 2026', plants().text]) {
      away(find(o, text).id);
      o.run(fromCopy(o, copy).drafts);
      expect(all(o)).toBe(before);
      expect(fromCopy(o, copy).drafts).toEqual([]);
      // Taken back and done again on that day, it is still one line.
      o.run(setDone(o, [plants().id], false, now));
      expect(all(o)).not.toContain('Dec 22, 2026');
      o.run(setDone(o, [plants().id], true, now));
      expect(all(o)).toBe(before);
    }
  });

  it('fills in a day or a list that is here, but empty', () => {
    const o = new Outline();
    o.run(openDays(o, ['2026-12-24']));
    o.run(fromCopy(o, toCopy(build())).drafts);
    expect(o.get('2026-12-24')!.note).toBe('#mood:4');
  });

  it('saves what it can from a damaged one, and refuses another file', () => {
    const old = build();
    const data = JSON.parse(toCopy(old));
    delete data.nodes.find((n: { text: string }) => n.text === 'Trip').files;
    data.nodes.push(null, { id: 'x' });
    const o = new Outline();
    const { drafts, damaged } = fromCopy(o, JSON.stringify(data));
    o.run(drafts);
    expect(damaged).toBe(4); // with the mirror, which would show nothing
    expect(all(o)).toContain('- Boat');
    // Two that are inside each other have no place, and must not hang the app.
    const [a, b] = JSON.parse(toCopy(old)).nodes;
    Object.assign(a, { parent: b.id });
    Object.assign(b, { parent: a.id });
    const cycle = fromCopy(new Outline(), JSON.stringify({ ...data, nodes: [a, b] }));
    expect(cycle).toMatchObject({ drafts: [], damaged: 2 });
    for (const wrong of ['', 'null', '[]', '{"app":"other","copy":1,"nodes":[]}']) expect(() => fromCopy(o, wrong)).toThrow('not a copy');
    expect(() => fromCopy(o, '{"app":"swanflowy","copy":3,"nodes":[]}')).toThrow('newer version');
  });
});
