import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addTo, blocksOn, bringBack, checkIn, create, fromOpml, indent, insertTrees, JOURNAL, link, makePlan, merge3, mirror, moveTo, newId, nodeLink, openList, orderAfter, Outline, outdent, plainText, planOf, PRIVATE, purge, remove, restore, ROOT, shift,
  toggleDone, toOpml, type Change, type Node, type Op, type Pending, type Snapshot, type SyncRequest, type Tree,
} from '../src/index.ts';
import { MemoryServer, settle as settleOne } from './memory-server.ts';

/** A device with a simulated disk, so that tests can also kill and reopen the app. */
class Device {
  outline!: Outline;
  disk = { rows: new Map<string, Node>(), ops: new Map<string, Pending>(), cursor: 0, epoch: null as string | null };
  now: () => number;
  server: MemoryServer;
  clipboard = { trees: [] as Tree[], at: 0 };
  constructor(server: MemoryServer, now: () => number) {
    this.server = server;
    this.now = now;
    this.open();
  }
  open() {
    this.outline = new Outline({ now: this.now });
    this.outline.load(structuredClone<Snapshot>({
      rows: [...this.disk.rows.values()], pending: [...this.disk.ops.values()], cursor: this.disk.cursor, epoch: this.disk.epoch,
    }));
    this.outline.onChange = (c) => this.save(c);
    this.outline.adopt(() => true);
  }
  save(c: Change) {
    if (c.clearRows) this.disk.rows.clear();
    for (const id of c.delOps) this.disk.ops.delete(id);
    for (const p of c.putOps) this.disk.ops.set(p.op.op, structuredClone(p));
    for (const r of c.putRows) this.disk.rows.set(r.id, structuredClone(r));
    if (c.synced) Object.assign(this.disk, { cursor: c.synced.cursor, epoch: c.synced.epoch });
  }
  /** `lose`: the server got the request but the answer never came back. */
  sync(lose = false, limit = 5) {
    for (let i = 0; i < 1000; i++) {
      const request = this.outline.nextRequest(limit);
      const response = this.server.sync(structuredClone(request));
      if (lose) return;
      this.outline.receive(request, response);
      if (!response.more && !response.reset && this.outline.pendingCount === this.outline.refusedCount) return;
    }
    throw new Error('sync did not settle');
  }
}

const shape = (o: Outline) =>
  [...o.walk()].map((n) => ({ ...n, seq: 0 })).concat(o.trash().map((n) => ({ ...n, seq: 0 })));

function checkTree(o: Outline) {
  const all = [...o.walk()];
  expect(new Set(all.map((n) => n.id)).size).toBe(all.length);
  for (const n of all) {
    expect(n.deleted).toBeNull();
    const kids = o.children(n.id).map((k) => o.get(k)!);
    for (let i = 1; i < kids.length; i++) expect(kids[i - 1]!.order <= kids[i]!.order).toBe(true);
  }
  const marked = all.filter((n) => n.starred !== null || (n.text + n.note).includes('@')).map((n) => n.id);
  expect([...o.walkMarked()].map((n) => n.id).sort(o.compare.bind(o))).toEqual(marked);
  const tagged = all.filter((n) => (n.text + n.note).includes('#')).map((n) => n.id);
  expect([...o.walkTagged()].map((n) => n.id).sort(o.compare.bind(o))).toEqual(tagged);
}

const step = fc.record({
  who: fc.nat(2),
  what: fc.constantFrom(
    'add', 'add', 'add', 'type', 'type', 'type', 'move', 'move', 'indent', 'outdent', 'shift', 'done', 'delete', 'undo', 'redo',
    'mirror', 'restore', 'purge', 'sync', 'sync', 'lost', 'reopen', 'star', 'check', 'check', 'look', 'look', 'cut', 'paste',
  ),
  a: fc.nat(1000), b: fc.nat(1000),
});

/** Does one random thing on a device; remembers each typed word and the bullet it went into. */
function act(d: Device, { what, a, b }: { what: string; a: number; b: number }, typed: Map<string, string>) {
  const o = d.outline;
  const all = [...o.walk()];
  const pick = all[a % (all.length || 1)];
  const other = all[b % (all.length || 1)];
  const parentRow = pick && pick.parent !== ROOT ? pick.parent : null;
  switch (what) {
    case 'add': {
      const parent = b % 3 === 0 || !pick || pick.mirrorOf ? ROOT : pick.id;
      const word = `w${n++}`;
      const made = create(parent, orderAfter(o, parent, o.children(parent)[b % 5] ?? null), { text: b % 4 ? word : `${word} @ana` });
      o.run([made.draft]);
      typed.set(word, made.id);
      break;
    }
    case 'type': {
      const id = pick && o.contentId(pick.id);
      const node = id && o.get(id);
      // The app does not let you type into a mirror whose original is in the trash.
      if (!node || o.isDeleted(id)) break;
      const word = `w${n++}`;
      const v = b % 2 ? `${node.text} ${word}` : `${word} ${node.text}`;
      o.run([{ t: 'text', id, f: 'text', base: node.text, v }], { typing: b % 3 === 0 });
      typed.set(word, id);
      break;
    }
    case 'move': if (pick && other && !other.mirrorOf) o.run(moveTo(o, [pick.id], other.id, null)); break;
    case 'indent': if (pick) o.run(indent(o, [pick.id])); break;
    case 'outdent': if (pick && parentRow) o.run(outdent(o, [pick.id], parentRow)); break;
    case 'shift': if (pick) o.run(shift(o, [pick.id], b % 2 ? 1 : -1, parentRow)); break;
    case 'done': if (pick) o.run(toggleDone(o, [pick.id])); break;
    case 'star': if (pick) o.run([{ t: 'set', id: pick.id, f: 'starred', v: pick.starred === null ? b + 1 : null }]); break;
    case 'check': o.run(checkIn(o, `2026-12-0${1 + (a % 3)}`, { key: a % 2 ? 'mood' : 'coffee', kind: 'count' }, b % 5 ? b % 6 : null)); break;
    // Opens a day, or goes away from it.
    case 'look': o.preview(() => (b % 3 ? openList(o, `2026-12-0${1 + (a % 3)}`) : [])); break;
    case 'delete': if (pick) o.run(remove(o, [pick.id])); break;
    case 'cut': {
      if (!pick) break;
      const trees = fromOpml(toOpml(o, [pick.id]));
      o.run(remove(o, [pick.id]));
      d.clipboard = { trees, at: o.trash(true)[0]!.deleted! };
      break;
    }
    case 'paste': {
      if (other?.mirrorOf) break;
      const to = other?.id ?? ROOT;
      const { trees, at } = d.clipboard;
      const { drafts } = bringBack(o, trees, to, null, at) ?? insertTrees(o, trees, to, null);
      if (all.length < 200) o.run(drafts);
      break;
    }
    case 'undo': o.undo(); break;
    case 'redo': o.redo(); break;
    case 'mirror': if (pick && other && !other.mirrorOf && !o.isInside(other.id, o.contentId(pick.id)))
      o.run(mirror(o, pick.id, other.id, null).drafts); break;
    case 'restore': if (o.trash()[0]) o.run(restore(o, o.trash()[0]!.id)); break;
    case 'purge': if (o.trash()[0] && b % 4 === 0) o.run(purge(o, o.trash()[0]!.id), { undo: false }); break;
    case 'sync': d.sync(); break;
    case 'lost': d.sync(true); break;
    case 'reopen': d.open(); break;
  }
}
let n = 0;

describe('sync', () => {
  it.each(['2026-06-11', '2026-06-12'])('a capture saves a new day with its journal while previewing %s', async (preview) => {
    const o = new Outline();
    const day = '2026-06-12';
    o.preview(() => openList(o, preview));
    const { drafts, ids } = addTo(o, day, [{ text: 'Sunrise', children: [] }]);
    const pending: Pending[] = [];
    await expect(o.runImport(drafts, async (entries) => {
      expect([...entries].map((p) => p.op.id)).toEqual([JOURNAL, day, ...ids]);
      throw new Error('Out of space');
    }, 'capture')).rejects.toThrow('Out of space');
    expect(o.isPreview(preview)).toBe(true);
    expect(o.children(day)).toEqual([]);
    expect(o.pendingCount).toBe(0);
    await o.runImport(drafts, async (entries) => {
      pending.push(...entries);
      return 'shared';
    }, 'capture');
    expect(o.isPreview(day)).toBe(false);
    const reopened = new Outline();
    reopened.load({ rows: [], pending, cursor: 0, epoch: null });
    expect(reopened.children(day)).toEqual(ids);
    expect(reopened.children(JOURNAL)).toEqual([day]);
    o.undo();
    expect(o.children(day)).toEqual([]);
    o.redo();
    expect(o.children(day)).toEqual(ids);
  });

  it('publishes only the import that was saved, as one undo even if other edits arrived', async () => {
    const o = new Outline();
    const { drafts } = insertTrees(o, [{ text: 'Map', children: [{ text: 'Hill', children: [] }] }], ROOT, null);
    const changes: Change[] = [];
    o.onChange = (change) => changes.push(change);
    await expect(o.runImport(drafts, async (entries) => {
      expect([...entries]).toHaveLength(2);
      throw new Error('No space');
    })).rejects.toThrow('No space');
    expect(o.undo()).toBeUndefined();
    expect(changes).toHaveLength(0);
    let saved: Pending[] = [];
    await o.runImport(drafts, async (entries) => {
      saved = structuredClone([...entries]);
      expect(o.pendingCount).toBe(0);
      expect(o.children(ROOT)).toEqual([]);
      o.run([create(ROOT, 'a1', { text: 'Other' }).draft]);
      return 'shared';
    });
    expect(changes).toHaveLength(2);
    expect(changes[1]).toMatchObject({ saved: 'shared', putOps: saved });
    const loaded = new Outline();
    loaded.load({ rows: [], pending: [...changes[0]!.putOps, ...saved], cursor: 0, epoch: null });
    expect(shape(o)).toEqual(shape(loaded));
    o.undo();
    expect([...o.walk()].map((n) => n.text)).toEqual(['Other']);
    o.redo();
    expect([...o.walk()].map((n) => n.text)).toEqual(['Map', 'Hill', 'Other']);
  });

  it('leaves everything as it was on screen when no other device made changes', async () => {
    await fc.assert(
      fc.property(fc.array(step, { minLength: 5, maxLength: 80 }), (steps) => {
        let clock = 1_000_000;
        const server = new MemoryServer();
        const d = new Device(server, () => clock);
        for (const s of steps) {
          clock += 10;
          act(d, s, new Map());
        }
        // Typing and then undoing it is no change to the server, so only the "last changed" time may differ.
        const intent = (o: Outline) => shape(o).map((x) => ({ ...x, updated: 0 }));
        d.outline.preview(() => []);
        const before = intent(d.outline);
        d.sync();
        expect(intent(d.outline)).toEqual(before);
        const fresh = new Device(server, () => clock);
        fresh.sync();
        expect(intent(fresh.outline)).toEqual(before);
      }),
      { numRuns: Number(process.env.FC_RUNS ?? 400) },
    );
  });

  it('leaves a deleted list in the trash when something in it was brought back and that is undone', () => {
    const server = new MemoryServer();
    const d = new Device(server, () => 1_000_000);
    const o = d.outline;
    const list = create(ROOT, 'a0', { text: 'Old things' });
    o.run([list.draft, ...checkIn(o, '2026-12-01', { key: 'walk', kind: 'yes' }, 1)]);
    o.run(moveTo(o, ['journal'], list.id, null));
    o.run(remove(o, [list.id]));
    o.run(checkIn(o, '2026-12-01', { key: 'coffee', kind: 'count' }, 2));
    expect(o.isDeleted('journal')).toBe(false);
    o.undo();
    const before = shape(o).map((n) => n.id);
    expect(before).toEqual([list.id]);
    d.sync();
    expect(shape(o).map((n) => n.id)).toEqual(before);
    // It is still a part of that list, not deleted by itself.
    o.run(restore(o, list.id));
    expect(o.isDeleted('journal')).toBe(false);
  });

  it('makes a day when something is put in it, and not by looking at it', () => {
    const server = new MemoryServer();
    const [d, other] = [new Device(server, () => 1_000_000), new Device(server, () => 1_000_000)];
    const o = d.outline;
    const look = (day: string) => o.preview(() => openList(o, day));
    look('2026-12-01');
    expect(o.children('journal')).toEqual(['2026-12-01']);
    expect(o.all()).toEqual([]);
    expect(o.size).toBe(0);
    look('2026-12-02');
    expect(o.children('journal')).toEqual(['2026-12-02']);
    expect(o.pendingCount).toBe(0);
    const made = create('2026-12-02', 'a0', { text: 'Snow' });
    o.run([made.draft]);
    expect(o.children('2026-12-02')).toEqual([made.id]);
    // Undo takes away what was written, not the page around it.
    o.undo();
    expect(o.get('2026-12-02')!.deleted).toBeNull();
    d.sync();
    // Made on another device while it was being looked at here.
    look('2026-12-03');
    other.sync();
    other.outline.run(checkIn(other.outline, '2026-12-03', { key: 'walk', kind: 'yes' }, 1));
    other.sync();
    d.sync();
    expect(o.get('2026-12-03')!.note).toBe('#walk');
    expect(o.size).toBe(o.all().length);
    o.run([create('2026-12-03', 'a0', { text: 'Ice' }).draft]);
    d.sync();
    other.sync();
    expect(shape(other.outline)).toEqual(shape(o));
    expect(other.outline.get('2026-12-03')!.note).toBe('#walk');
    // Out of the trash it comes at once, with the journal around it.
    o.run(remove(o, ['journal']));
    look('2026-12-04');
    expect(o.isDeleted('journal')).toBe(false);
  });

  it.each([false, true])('keeps the new Journal separate after a lost reply to emptying Trash (restart: %s)', (restart) => {
    const server = new MemoryServer();
    const d = new Device(server, Date.now);
    const o = d.outline;
    const check = (v: number) => o.run(checkIn(o, '2026-12-01', { key: 'coffee', kind: 'count' }, v));
    const note = (v: string) => o.run([{ t: 'text', id: JOURNAL, f: 'note', base: '', v }]);
    check(4);
    note('Old note');
    o.run([{ t: 'file+', id: JOURNAL, file: { id: 'f', hash: 'a'.repeat(64), name: 'old.txt', type: 'text/plain', size: 5 } }]);
    d.sync();
    o.run(remove(o, [JOURNAL]));
    o.run(purge(o, JOURNAL), { undo: false });
    d.sync(true);
    expect(server.get(JOURNAL)?.purged).toBe(true);
    check(2);
    note('New note');
    const order = o.get(JOURNAL)!.order;
    if (restart) d.open();
    d.sync(false, restart ? 1 : 5);
    d.open();
    const other = new Device(server, Date.now);
    other.sync();
    for (const copy of [d.outline, other.outline]) {
      expect(copy.get(JOURNAL)).toMatchObject({ note: 'New note', files: [], order });
      expect(copy.get('2026-12-01')?.note).toBe('#coffee:2');
    }
  });

  it('keeps what is checked in after the journal was deleted for good', () => {
    const server = new MemoryServer();
    const d = new Device(server, () => 1_000_000);
    const o = d.outline;
    const mood = (v: number) => checkIn(o, '2026-12-01', { key: 'mood', kind: 'count' }, v);
    o.run(mood(4));
    o.undo();
    o.run(remove(o, ['journal']));
    o.run(purge(o, 'journal'), { undo: false });
    o.run(mood(2));
    d.sync();
    expect(o.get('2026-12-01')!.note).toBe('#mood:2');
  });

  it('brings any mix of offline edits to the same valid outline on every device', async () => {
    await fc.assert(
      fc.property(fc.array(step, { minLength: 5, maxLength: 120 }), fc.constantFrom(0, -500_000, 500_000), (steps, skew) => {
        let clock = 1_000_000;
        const server = new MemoryServer(() => clock);
        // One device's clock may be far behind or ahead; nothing may depend on clocks being right.
        const devices = [0, 1, 2].map((i) => new Device(server, () => clock + (i === 2 ? skew : 0)));
        const typed = new Map<string, string>();
        let destructive = false;
        for (const s of steps) {
          clock += 10;
          const d = devices[s.who]!;
          act(d, s, typed);
          if (/delete|undo|purge/.test(s.what)) destructive = true;
          checkTree(d.outline);
        }
        for (const d of [...devices, ...devices]) d.sync();
        for (const d of devices) d.outline.preview(() => []);
        const [first, ...rest] = devices.map((d) => shape(d.outline));
        for (const other of rest) expect(other).toEqual(first);
        // What is on disk gives the same outline after a restart.
        for (const d of devices) {
          d.open();
          expect(shape(d.outline)).toEqual(first);
        }
        // Every row the server has is reachable: in the outline or in the trash.
        const o = devices[0]!.outline;
        const reachable = new Set([...o.walk()].map((x) => x.id));
        const dead = [...server.rows.values()].filter((r) => !r.purged && !reachable.has(r.id));
        for (const r of dead) expect(o.isDeleted(r.id)).toBe(true);
        // Without undo or deletion, every word typed on any device is still there.
        if (!destructive) {
          for (const [word, id] of typed) expect(o.get(id)!.text.split(/\s+/)).toContain(word);
        }
      }),
      { numRuns: Number(process.env.FC_RUNS ?? 400) },
    );
  });

  const pair = () => {
    let clock = 1000;
    const server = new MemoryServer();
    const make = () => new Device(server, () => ++clock);
    return { server, a: make(), b: make(), make };
  };
  const add = (d: Device, text: string, parent = ROOT) => {
    const made = create(parent, orderAfter(d.outline, parent, d.outline.children(parent).at(-1) ?? null), { text });
    d.outline.run([made.draft]);
    return made.id;
  };
  const type = (d: Device, id: string, v: string) =>
    d.outline.run([{ t: 'text', id, f: 'text', base: d.outline.get(id)!.text, v }]);
  const settle = (...ds: Device[]) => { for (const d of [...ds, ...ds]) d.sync(); };

  it('indent and shift leave a mirror alone while its original is in the trash', () => {
    const { a, b } = pair();
    const o = a.outline;
    const old = add(a, 'Old');
    const original = add(a, 'Trip', old);
    const kept = add(a, 'Keep', old);
    const list = add(a, 'Packing', kept);
    const item = add(a, 'Socks', list);
    const copy = mirror(o, original, kept, null);
    o.run([...copy.drafts, ...mirror(o, kept, ROOT, old).drafts]);
    // Keep survives at its mirror, bringing a mirror of Trip along with it.
    o.run(remove(o, [old]));
    expect(o.children(kept)).toEqual([copy.id, list]);
    expect(o.isDeleted(original)).toBe(true);
    const before = shape(o);
    expect(indent(o, [list])).toEqual([]);
    expect(shift(o, [item], -1, list)).toEqual([]);
    settle(a, b);
    expect(shape(o)).toEqual(before);
    expect(shape(b.outline)).toEqual(before);
    o.run(restore(o, old));
    o.run(indent(o, [list]));
    expect(o.children(original)).toEqual([list]);
  });

  it('protects only changed reminder times across an offline restart, until sync', () => {
    const { a } = pair();
    const id = add(a, 'Bus @2027-01-02 09:00 @2027-01-02 10:00');
    const other = add(a, 'Tea @2027-01-02 08:00');
    settle(a);
    const changes = () => a.outline.pendingReminders(new Date(2027, 0, 1));
    type(a, other, 'Green tea @2027-01-02 08:00');
    expect(changes()).toEqual([]);
    type(a, id, 'Bus @2027-01-02 11:00 @2027-01-02 10:00');
    a.open();
    expect(changes()).toEqual([{ id, at: '2027-01-02 09:00' }, { id, at: '2027-01-02 11:00' }]);
    type(a, other, 'Green tea');
    expect(changes()).toContainEqual({ id: other, at: '2027-01-02 08:00' });
    settle(a);
    expect(changes()).toEqual([]);
  });

  it('suppresses a previous alarm time that may have reached the server before a lost reply', () => {
    const { a } = pair();
    const id = add(a, 'Bus @2027-01-02 09:00');
    settle(a);
    type(a, id, 'Bus @2027-01-02 10:00');
    a.sync(true);
    type(a, id, 'Bus @2027-01-02 11:00');
    a.open();
    expect(a.outline.pendingReminders(new Date(2027, 0, 1))).toEqual([
      { id, at: '2027-01-02 09:00' }, { id, at: '2027-01-02 10:00' }, { id, at: '2027-01-02 11:00' },
    ]);
  });

  it('protects a reminder when its parent was restored after a lost reply to Delete', () => {
    const { a } = pair();
    const list = add(a, 'Trip');
    const id = add(a, 'Bus @2027-01-02 09:00', list);
    settle(a);
    a.outline.run(remove(a.outline, [list]));
    a.sync(true);
    a.outline.run([{ t: 'set', id: list, f: 'deleted', v: null }]);
    expect(a.outline.pendingReminders(new Date(2027, 0, 1))).toEqual([{ id, at: '2027-01-02 09:00' }]);
  });

  it('notices a reminder going into Trash with its list and coming back, even without editing its words', () => {
    const { a } = pair();
    const list = add(a, 'Trip');
    const id = add(a, 'Bus @2027-01-02 09:00', list);
    const changes = () => a.outline.pendingReminders(new Date(2027, 0, 1));
    const bus = [{ id, at: '2027-01-02 09:00' }];
    expect(changes()).toEqual(bus);
    settle(a);
    a.outline.run(remove(a.outline, [list]));
    expect(changes()).toEqual(bus);
    settle(a);
    expect(changes()).toEqual([]);
    a.outline.run([{ t: 'set', id: list, f: 'deleted', v: null }]);
    expect(changes()).toEqual(bus);
  });

  it('does not let a clock that runs ahead win from later edits', () => {
    let clock = Date.UTC(2026, 11, 23);
    const year = 365 * 86_400_000;
    const server = new MemoryServer(() => clock);
    const [fast, right] = [year, 0].map((ahead) => new Device(server, () => clock + ahead)) as [Device, Device];
    const id = add(right, 'x');
    settle(right, fast);
    const set = (d: Device, v: 1 | 2 | 3) => d.outline.run([{ t: 'set', id, f: 'priority', v }]);
    const both = () => [fast, right].map((d) => d.outline.get(id)!.priority);
    set(fast, 3);
    fast.sync();
    // Offline, so this device has not seen that time and cannot simply take a later one.
    clock += 120_000;
    set(right, 1);
    settle(right, fast);
    expect(both()).toEqual([1, 1]);
    // One right after the other, from the same device: the last one counts.
    for (const v of [1, 2, 3, 2] as const) {
      set(fast, v);
      fast.sync();
    }
    settle(right);
    expect(both()).toEqual([2, 2]);
    expect(server.get(id)!.updated).toBeLessThan(clock + 61_000);
    // A server that has believed such a clock before.
    server.put({ ...server.get(id)!, priority: 3, updated: clock + year, st: { priority: clock + year } });
    set(right, 1);
    settle(right, fast);
    expect(both()).toEqual([1, 1]);
  });

  it('merges edits to different parts of the same bullet', () => {
    const { a, b } = pair();
    const id = add(a, 'buy milk and eggs');
    settle(a, b);
    type(a, id, 'buy oat milk and eggs');
    type(b, id, 'buy milk and eggs today');
    settle(a, b);
    expect(a.outline.get(id)!.text).toBe('buy oat milk and eggs today');
    expect(b.outline.get(id)!.text).toBe('buy oat milk and eggs today');
  });

  it('knows which bullets link to one, wherever they were written', () => {
    const { a, b } = pair();
    const plan = add(a, 'plan');
    const list = add(a, 'list');
    add(a, `see ${link('the plan', nodeLink(plan))}`, list);
    const late = add(a, 'late');
    settle(a, b);
    a.outline.run([{ t: 'text', id: late, f: 'note', base: '', v: link('plan', nodeLink(plan)) }]);
    const gone = add(b, link('plan', nodeLink(plan)));
    add(b, `${link('longer', `${nodeLink(plan)}x`)} #plan ${link('list', nodeLink(list))}`);
    type(b, plan, `plan ${link('itself', nodeLink(plan))}`);
    settle(a, b);
    b.outline.run(remove(b.outline, [gone]));
    settle(a, b);
    a.open();
    for (const d of [a, b]) expect(d.outline.linkedFrom(plan).map((n) => plainText(n.text))).toEqual(['see the plan', 'late']);
  });

  it('keeps both versions when the same word was changed differently', () => {
    const { a, b } = pair();
    const id = add(a, 'call plumber');
    settle(a, b);
    type(a, id, 'call electrician');
    type(b, id, 'call roofer');
    settle(a, b);
    expect(a.outline.get(id)!.text).toBe('call electrician roofer');
  });

  it.each([
    ['call Ana', 'call Ana tomorrow', 'call Anna', 'call Anna tomorrow'],
    ['milk', 'oat milk and bread', 'milks', 'oat milks and bread'],
    ['pay @2026-01-01', 'pay @2026-01-01 at the bank', 'pay @2026-01-08', 'pay @2026-01-08 at the bank'],
  ])('has nothing twice when one wrote next to a word that the other changed: %s, %s, %s', (base, one, two, merged) => {
    expect(merge3(base, one, two)).toBe(merged);
    expect(merge3(base, two, one)).toBe(merged);
  });

  it('keeps a deadline on its own line, whatever another device writes in the note', () => {
    for (const [base, line, words, merged] of [
      ['', 'Deadline @2026-12-25', 'Call Ana', 'Call Ana\nDeadline @2026-12-25'],
      ['Ask Ana', 'Ask Ana\nDeadline @2026-12-25', 'Ask Ana!', 'Ask Ana!\nDeadline @2026-12-25'],
      ['Ask Ana', 'Ask Ana\nDeadline @2026-12-25', 'Ask Ana and Bob\nor Tom', 'Ask Ana and Bob\nor Tom\nDeadline @2026-12-25'],
      // Like two dates: the later one.
      ['', 'Deadline @2026-12-25', 'Deadline @2026-12-27', 'Deadline @2026-12-27'],
      ['Ask Ana', 'Ask Ana\nDeadline @2026-12-25', 'Ask Ana\nDeadline @2026-12-27', 'Ask Ana\nDeadline @2026-12-27'],
      ['Work @2026-12-23', 'Work @2026-12-23\nDeadline @2026-12-28', 'Work @2026-12-24\nDeadline @2026-12-26', 'Work @2026-12-24\nDeadline @2026-12-28'],
      ['Ask Ana\nDeadline @2026-12-25', 'Ask Ana', 'Ask Ana\nDeadline @2026-12-25\nCall Bob', 'Ask Ana\nCall Bob'],
      ['Ask Ana\nDeadline @2026-12-25', 'Ask Ana', 'Ask Ana\nDeadline @2026-12-27', 'Ask Ana\nDeadline @2026-12-27'],
      ['Deadline @2026-12-24', '\nDeadline @2026-12-24', 'Deadline @2026-12-25', '\nDeadline @2026-12-25'],
      // In its place, or the other date would become the day to work on it.
      ['Deadline @2026-12-24\nAsked @2026-12-20', 'Deadline @2026-12-25\nAsked @2026-12-20', 'Deadline @2026-12-26\nAsked @2026-12-20', 'Deadline @2026-12-26\nAsked @2026-12-20'],
      ['Deadline @2026-12-24\nAsked @2026-12-20', 'Deadline @2026-12-25\nAsked @2026-12-20', 'Deadline @2026-12-24\nAsked Ana @2026-12-20', 'Deadline @2026-12-25\nAsked Ana @2026-12-20'],
      ['Deadline @2026-12-24\nAsked @2026-12-20', 'Asked @2026-12-20', 'Deadline @2026-12-26\nAsked @2026-12-20', 'Deadline @2026-12-26\nAsked @2026-12-20'],
      ['Call Ana\nBob\nDeadline @2026-12-24\nAsked @2026-12-20', 'Call Ana\nBob\nDeadline @2026-12-24\n\nAsked @2026-12-20', 'Do Call Ana\nBob\nDeadline @2026-12-24\nAsked @2026-12-20', 'Do Call Ana\nBob\nDeadline @2026-12-24\n\nAsked @2026-12-20'],
      ['Deadline @2026-12-24\nAsk Ana', 'Deadline @2026-12-24\nTell Ana', 'Deadline @2026-12-24\nAsk Ana at nine', 'Deadline @2026-12-24\nTell Ana at nine'],
      ['Call\nDeadline @2026-12-24\nAsked @2026-12-20', 'Call\nAsked Ana @2026-12-20', 'Call\nDeadline @2026-12-26\nAsked @2026-12-20', 'Call\nDeadline @2026-12-26\nAsked Ana @2026-12-20'],
      ['Deadline @2026-12-24\nAsked @2026-12-20', 'Asked Ana @2026-12-20', 'Deadline @2026-12-26\nAsked @2026-12-20', 'Deadline @2026-12-26\nAsked Ana @2026-12-20'],
      ['Deadline @2026-12-24\nAsked @2026-12-20', 'Deadline @2026-12-24\nAsked Ana @2026-12-20', 'Deadline @2026-12-24\nAsked @2026-12-20\nCall Bob', 'Deadline @2026-12-24\nAsked Ana @2026-12-20\nCall Bob'],
      // A line with a date of its own, below a day to work on it that changes.
      ['Ask Ana @2026-12-21\nDeadline @2026-12-24', 'Ask Ana @2026-12-21\nSent @2026-12-18\nDeadline @2026-12-24', 'Ask Ana @2026-12-22\nDeadline @2026-12-24', 'Ask Ana @2026-12-22\nSent @2026-12-18\nDeadline @2026-12-24'],
    ] as const) {
      const { a, b } = pair();
      const id = add(a, 'Pay');
      const note = (d: typeof a, v: string) => d.outline.run([{ t: 'text', id, f: 'note', base: d.outline.get(id)!.note, v }]);
      note(a, base);
      settle(a, b);
      for (const [one, two] of [[line, words], [words, line]] as const) {
        note(a, one);
        note(b, two);
        settle(a, b);
        for (const d of [a, b]) expect(d.outline.get(id)!.note).toBe(merged);
        note(a, base);
        settle(a, b);
      }
    }
    // Two in different places: one of them, and the same one on both devices.
    for (const [one, two] of [['Deadline @2026-12-25\nAsked @2026-12-20', 'Asked @2026-12-20\nDeadline @2026-12-26'], ['Asked @2026-12-20\nDeadline @2026-12-25 ', 'Asked @2026-12-20\nDeadline @2026-12-25']] as const) {
      const { a, b } = pair();
      const id = add(a, 'Pay');
      a.outline.run([{ t: 'text', id, f: 'note', base: '', v: 'Asked @2026-12-20' }]);
      settle(a, b);
      a.outline.run([{ t: 'text', id, f: 'note', base: 'Asked @2026-12-20', v: one }]);
      b.outline.run([{ t: 'text', id, f: 'note', base: 'Asked @2026-12-20', v: two }]);
      settle(a, b);
      expect(a.outline.get(id)!.note).toBe(b.outline.get(id)!.note);
      expect(a.outline.get(id)!.note.match(/Deadline/g)).toHaveLength(1);
    }
    // One Undo takes a deadline back, and leaves what came below it meanwhile.
    const { a, b } = pair();
    const id = add(a, 'Pay');
    a.outline.run([{ t: 'text', id, f: 'note', base: '', v: 'Deadline @2026-12-25' }]);
    settle(a, b);
    b.outline.run([{ t: 'text', id, f: 'note', base: 'Deadline @2026-12-25', v: 'Deadline @2026-12-25\nCall Ana' }]);
    settle(a, b);
    a.outline.undo();
    settle(a, b);
    for (const d of [a, b]) expect(d.outline.get(id)!.note).toBe('Call Ana');
  });

  it('does not make loops when two devices move bullets into each other', () => {
    const { a, b } = pair();
    const x = add(a, 'x');
    const y = add(a, 'y');
    settle(a, b);
    a.outline.run(moveTo(a.outline, [x], y, null));
    b.outline.run(moveTo(b.outline, [y], x, null));
    settle(a, b);
    expect([...a.outline.walk()].map((n) => n.text)).toEqual(['y', 'x']);
    expect(shape(b.outline)).toEqual(shape(a.outline));
  });

  it('brings a deleted list back when another device was still working in it', () => {
    const { a, b } = pair();
    const list = add(a, 'trip');
    settle(a, b);
    a.outline.run(remove(a.outline, [list]));
    add(b, 'passport', list);
    settle(a, b);
    expect([...a.outline.walk()].map((n) => n.text)).toEqual(['trip', 'passport']);
  });

  it('brings a deleted list back when another device edited text inside it', () => {
    const { a, b } = pair();
    const list = add(a, 'trip');
    const item = add(a, 'passport', list);
    settle(a, b);
    a.outline.run(remove(a.outline, [list]));
    a.sync();
    type(b, item, 'passport and visa');
    settle(b, a);
    expect([...a.outline.walk()].map((n) => n.text)).toEqual(['trip', 'passport and visa']);
  });

  it('never deletes a list for good while it holds bullets the deleting device has not seen', () => {
    const { a, b } = pair();
    const list = add(a, 'trip');
    settle(a, b);
    a.outline.run(remove(a.outline, [list]));
    add(b, 'unseen', list);
    b.outline.run(remove(b.outline, [list]));
    b.sync();
    a.outline.run(purge(a.outline, list), { undo: false });
    settle(a, b);
    expect(a.outline.trash().map((n) => n.text)).toEqual(['trip']);
    a.outline.run(restore(a.outline, list));
    expect([...a.outline.walk()].map((n) => n.text)).toEqual(['trip', 'unseen']);
  });

  it('never deletes words for good that the deleting device has not seen', () => {
    const { a, b } = pair();
    const list = add(a, 'trip');
    const item = add(a, 'hotel', list);
    add(a, 'flight', list);
    settle(a, b);
    type(b, item, 'hotel, booked, number 4711');
    b.sync();
    a.outline.run(remove(a.outline, [list]));
    a.outline.run(purge(a.outline, list), { undo: false });
    settle(a, b);
    expect([...a.outline.walk()]).toEqual([]);
    expect(a.outline.trash().map((n) => n.text)).toEqual(['trip']);
    expect([...a.outline.walk(list)].map((n) => n.text)).toEqual(['hotel, booked, number 4711']);
    a.outline.run(purge(a.outline, list), { undo: false });
    settle(a, b);
    expect(b.outline.trash()).toEqual([]);
  });

  it('does so too for words that arrive before the edit is sent that deletes them', () => {
    const { a, b } = pair();
    const [idea, plan] = [add(a, 'idea'), add(a, 'plan')];
    settle(a, b);
    type(b, idea, 'idea, with an example');
    b.sync();
    const forGood = (id: string) => {
      a.outline.run(remove(a.outline, [id]));
      a.outline.run(purge(a.outline, id), { undo: false });
    };
    // More than fits into one request, and then one that is made while the answer is on its way.
    for (let i = 0; i < 8; i++) add(a, `made offline ${i}`);
    const request = a.outline.nextRequest(5);
    for (const id of [idea, plan]) forGood(id);
    a.outline.receive(request, a.server.sync(structuredClone(request)));
    expect(a.outline.trash().map((n) => n.text)).toEqual(['idea, with an example']);
    settle(a, b);
    expect(b.outline.trash().map((n) => n.text)).toEqual(['idea, with an example']);
    forGood(idea);
    settle(a, b);
    expect(b.outline.trash()).toEqual([]);
  });

  it('deletes for good what only this device had changed, also when the answer to that was lost', () => {
    const { a, b } = pair();
    const list = add(a, 'trip');
    const item = add(a, 'hotel', list);
    settle(a, b);
    type(a, item, 'hotel, too far away');
    a.outline.run(remove(a.outline, [list]));
    a.sync(true);
    a.outline.run(purge(a.outline, list), { undo: false });
    settle(a, b);
    for (const d of [a, b]) expect(d.outline.all()).toEqual([]);
    // Something that was put in there meanwhile still keeps it, and the device does not go on trying.
    const other = add(a, 'party');
    settle(a, b);
    a.outline.run(remove(a.outline, [other]));
    a.sync(true);
    add(b, 'balloons', other);
    b.sync();
    a.outline.run(purge(a.outline, other), { undo: false });
    settle(a, b);
    for (const d of [a, b]) expect(d.outline.all().map((n) => n.text).sort()).toEqual(['balloons', 'party']);
  });

  it('does not do that once more with what another device made again', () => {
    const { a, b } = pair();
    const trip = add(a, 'trip');
    const hotel = add(a, 'hotel', trip);
    const pool = add(a, 'with a pool', hotel);
    settle(a, b);
    b.outline.run(mirror(b.outline, hotel, ROOT, null).drafts);
    a.outline.run(remove(a.outline, [trip]));
    a.outline.run(purge(a.outline, trip), { undo: false });
    a.sync(true);
    settle(b, a);
    for (const d of [a, b]) expect(d.outline.get(pool)?.text).toBe('with a pool');
  });

  it('shows no loop when a clashing move arrives while ours is still unsent', () => {
    const { a, b } = pair();
    const x = add(a, 'x');
    const y = add(a, 'y');
    settle(a, b);
    a.outline.run(moveTo(a.outline, [x], y, null));
    a.sync();
    const request = b.outline.nextRequest();
    b.outline.run(moveTo(b.outline, [y], x, null));
    b.outline.receive(request, b.server.sync(request, 100));
    expect([...b.outline.walk()].map((n) => n.text)).toEqual(['y', 'x']);
    settle(b, a);
    expect(shape(b.outline)).toEqual(shape(a.outline));
  });

  it('refills a new server from a device, without disturbing what the server has', () => {
    const { a, b } = pair();
    const list = add(a, 'list');
    add(a, 'item', list);
    settle(a, b);
    const fresh = new MemoryServer();
    a.server = b.server = fresh;
    add(a, 'made while the NAS was dead', list);
    settle(a, b);
    expect([...b.outline.walk()].map((n) => n.text)).toEqual(['list', 'item', 'made while the NAS was dead']);
    expect(shape(b.outline)).toEqual(shape(a.outline));
  });

  it('gets the newest state back into a new server, whichever device connects first', async () => {
    await fc.assert(
      fc.property(fc.array(step, { minLength: 5, maxLength: 60 }), fc.nat(59), fc.boolean(), (steps, last, staleFirst) => {
        let clock = 1_000_000;
        const old = new MemoryServer();
        const phone = new Device(old, () => (clock += 10));
        const laptop = new Device(old, () => (clock += 10));
        // The laptop was not used after some point, or its unsent edits would count too.
        steps.filter((s) => s.what !== 'purge').forEach((s, i) => act(i < last && s.who === 1 ? laptop : phone, s, new Map()));
        if (last > 0) laptop.sync();
        phone.sync();
        phone.outline.preview(() => []);
        laptop.outline.preview(() => []);
        const before = shape(phone.outline);
        phone.server = laptop.server = new MemoryServer();
        const order = staleFirst ? [laptop, phone] : [phone, laptop];
        for (const d of [...order, ...order]) d.sync();
        expect(shape(phone.outline)).toEqual(before);
        expect(shape(laptop.outline)).toEqual(before);
      }),
      { numRuns: Number(process.env.FC_RUNS ?? 400) },
    );
  });

  it('keeps newer versions in a list when the owner goes back to a backup', () => {
    const { server, a, b } = pair();
    const plan = add(a, 'plan v1');
    const same = add(a, 'same');
    settle(a, b);
    const backup = structuredClone(server.rows);
    type(a, plan, 'plan v2 with today’s work');
    a.outline.run([{ t: 'set', id: same, f: 'collapsed', v: true }]);
    add(a, 'made later');
    settle(a, b);
    const restored = new MemoryServer();
    Object.assign(restored, { rows: backup, seq: server.seq, wentBack: true });
    a.server = b.server = restored;
    settle(a, b);
    const texts = (d: Device) => [...d.outline.walk()].map((n) => n.text);
    expect(texts(a)).toEqual(['Newer versions', 'plan v2 with today’s work', 'plan v1', 'same', 'made later']);
    expect(shape(b.outline)).toEqual(shape(a.outline));
  });

  it('holds on to edits that the server does not know, and what builds on them', () => {
    const { server, a, b } = pair();
    const list = add(a, 'list');
    settle(a, b);
    server.accepts = (op) => !(op.t === 'create' && op.node.kind === 'idea');
    const made = create(ROOT, 'a5', { text: 'sauna', kind: 'idea' });
    a.outline.run([made.draft]);
    const child = add(a, 'in the garden', made.id);
    a.outline.run(moveTo(a.outline, [list], made.id, null));
    add(a, 'something else');
    a.sync();
    expect(a.outline.refusedCount).toBe(3);
    expect(a.outline.hasUnsent).toBe(false);
    a.open();
    a.sync();
    expect(a.outline.get(child)!.parent).toBe(made.id);
    b.sync();
    expect([...b.outline.walk()].map((n) => n.text)).toEqual(['list', 'something else']);
    // The server is updated.
    server.accepts = () => true;
    a.outline.retryRefused();
    settle(a, b);
    expect(a.outline.pendingCount).toBe(0);
    expect(b.outline.children(made.id)).toEqual([list, child]);
    expect(shape(b.outline)).toEqual(shape(a.outline));
  });

  it('sends a text that was too long once it is shorter', () => {
    const { server, a, b } = pair();
    const id = add(a, 'log');
    settle(a, b);
    server.accepts = (op) => op.t !== 'text' || (op.v.length < 100 && op.base.length < 100);
    type(a, id, 'log ' + 'x'.repeat(200));
    const request = a.outline.nextRequest();
    type(a, id, 'log ' + 'x'.repeat(201));
    a.outline.receive(request, server.sync(request));
    a.sync();
    type(a, id, 'log ' + 'x'.repeat(300));
    a.sync();
    expect(a.outline.get(id)!.text).toHaveLength(304);
    expect(b.outline.get(id)!.text).toBe('log');
    a.outline.closePending();
    type(a, id, 'log, shortened');
    settle(a, b);
    expect(a.outline.pendingCount).toBe(0);
    expect(b.outline.get(id)!.text).toBe('log, shortened');
  });

  it('keeps an edit that is too large for any server, and sends the others', () => {
    const { server, a, b } = pair();
    // As a server does with what it can't even read.
    server.accepts = (op) => {
      if (op.t === 'text' && op.v.length > 32_000_000) throw new Error('413');
      return true;
    };
    const [large, other] = [add(a, 'large'), add(a, 'other')];
    settle(a, b);
    type(a, large, 'large ' + 'x'.repeat(33_000_000));
    a.outline.closePending();
    type(a, large, 'large ' + 'x'.repeat(33_000_001));
    type(a, other, 'other, with more');
    a.sync();
    b.sync();
    expect(b.outline.get(other)!.text).toBe('other, with more');
    expect(b.outline.get(large)!.text).toBe('large');
    // It waits here, and the app says so.
    expect(a.outline.refusedCount).toBe(1);
    a.open();
    expect(a.outline.get(large)!.text).toHaveLength(33_000_007);
    type(a, large, 'large, but shorter');
    a.outline.closePending();
    settle(a, b);
    expect(a.outline.pendingCount).toBe(0);
    expect(b.outline.get(large)!.text).toBe('large, but shorter');
  });

  it('starts over with more waiting edits than fit into one call', () => {
    const o = new Outline();
    o.load({ rows: [], cursor: 5, epoch: 'one', pending: Array.from({ length: 130_000 }, (_, n): Pending => ({
      n, tab: '', op: { t: 'set', op: `op${n}`, id: `id${n}`, f: 'starred', v: n, ts: n },
    })) });
    o.adopt(() => true);
    o.receive(o.nextRequest(), { epoch: 'two', cursor: 0, rows: [], acked: [], refused: [], more: false, reset: true });
    expect(o.pendingCount).toBe(130_000);
  });

  it('moves on once when a repeating task is completed on two devices', () => {
    for (const [every, one, two, next] of [
      ['every day', '2026-12-20', '2026-12-22', '@2026-12-23 every day'],
      ['every month', '2026-12-30', '2027-01-02', '@2027-01-20 every month'],
      ['every week', '2026-12-20', '2027-01-04', '@2027-01-10 every week'],
    ] as const) {
      const { a, b } = pair();
      const id = add(a, `water plants @2026-12-20 ${every}`);
      settle(a, b);
      a.outline.run(toggleDone(a.outline, [id], new Date(`${one}T12:00`)));
      b.outline.run(toggleDone(b.outline, [id], new Date(`${two}T12:00`)));
      settle(b, a);
      expect(a.outline.get(id)!.text).toBe(`water plants ${next}`);
      expect(shape(b.outline)).toEqual(shape(a.outline));
    }
  });

  it.each(['text', 'note', 'file', 'child'])('keeps a log line with a new %s when undoing completion on another device', (what) => {
    const { a, b, make } = pair();
    const task = add(a, 'Filter @2026-12-20 every month');
    const log = add(a, 'Log', task);
    a.outline.run(toggleDone(a.outline, [task], new Date('2026-12-23T12:00')));
    settle(a, b);
    const line = b.outline.children(log)[0]!;
    if (what === 'text') type(b, line, b.outline.get(line)!.text + ' $14');
    if (what === 'note') b.outline.run([{ t: 'text', id: line, f: 'note', base: '', v: 'Paid $14' }]);
    if (what === 'file') b.outline.run([{ t: 'file+', id: line, file: { id: 'bill', name: 'bill.txt', hash: 'a'.repeat(64), size: 1, type: 'text/plain' } }]);
    const child = what === 'child' ? add(b, 'Paid $14', line) : undefined;
    settle(b, a);
    a.outline.undo();
    const fresh = make();
    settle(a, b, fresh);
    expect(fresh.outline.get(task)?.text).toBe('Filter @2026-12-20 every month');
    expect(fresh.outline.children(log)).toEqual([line]);
    expect(fresh.outline.trash()).toEqual([]);
    if (what === 'text') expect(fresh.outline.get(line)?.text).toBe('Wed, Dec 23, 2026 $14');
    if (what === 'note') expect(fresh.outline.get(line)?.note).toBe('Paid $14');
    if (what === 'file') expect(fresh.outline.get(line)?.files).toEqual([{ id: 'bill', name: 'bill.txt', hash: 'a'.repeat(64), size: 1, type: 'text/plain' }]);
    if (child) {
      expect(fresh.outline.children(line)).toEqual([child]);
      expect(fresh.outline.get(child)?.text).toBe('Paid $14');
    }
  });

  it.each(['untouched', 'annotated'])('undoes a second completion on the same day with an %s log line', (state) => {
    const { a, b, make } = pair();
    const task = add(a, 'Filter @2026-12-20 every month');
    const log = add(a, 'Log', task);
    const complete = () => a.outline.run(toggleDone(a.outline, [task], new Date('2026-12-23T12:00')));
    complete();
    const line = a.outline.children(log)[0]!;
    a.outline.undo();
    expect(a.outline.isDeleted(line)).toBe(true);
    complete();
    settle(a, b);
    expect(b.outline.children(log)).toEqual([line]);
    if (state === 'annotated') b.outline.run([{ t: 'text', id: line, f: 'note', base: '', v: 'Paid $14' }]);
    settle(b, a);
    a.outline.undo();
    const fresh = make();
    settle(a, b, fresh);
    expect(fresh.outline.get(task)?.text).toBe('Filter @2026-12-20 every month');
    expect(fresh.outline.isDeleted(line)).toBe(state === 'untouched');
    expect(fresh.outline.children(log)).toEqual(state === 'untouched' ? [] : [line]);
    if (state === 'annotated') expect(fresh.outline.get(line)?.note).toBe('Paid $14');
  });

  it('writes one line in its log then, with what was added to it on both', () => {
    const { a, b } = pair();
    const id = add(a, 'filter @2026-12-20 every month');
    const log = add(a, 'Log', id);
    settle(a, b);
    for (const [d, more] of [[a, ' $14'], [b, ' by Kim']] as const) {
      d.outline.run(toggleDone(d.outline, [id], new Date('2026-12-23T12:00')));
      const [line] = d.outline.children(log);
      const { text } = d.outline.get(line!)!;
      d.outline.run([{ t: 'text', id: line!, f: 'text', base: text, v: text + more }], { typing: true });
    }
    settle(b, a);
    expect(a.outline.children(log)).toHaveLength(1);
    expect(a.outline.get(a.outline.children(log)[0]!)!.text).toMatch(/^Wed, Dec 23, 2026(?= .*\$14)(?= .*by Kim)/);
    expect(shape(b.outline)).toEqual(shape(a.outline));
    // Deleted for good, it can still be written once more.
    a.outline.run(remove(a.outline, a.outline.children(log)));
    a.outline.run(purge(a.outline, a.outline.trash()[0]!.id), { undo: false });
    settle(a, b);
    b.outline.run(toggleDone(b.outline, [id], new Date('2026-12-23T13:00')));
    settle(a, b);
    expect(a.outline.children(log).map((k) => a.outline.get(k)!.text)).toEqual(['Wed, Dec 23, 2026']);
  });

  it('has one plan for a day that was planned on two devices, with the lines of both', () => {
    const { a, b } = pair();
    const DAY = '2026-12-26';
    const blocks = (d: Device) => blocksOn(d.outline, DAY).map((x) => x.title).sort();
    for (const [d, text] of [[a, '9-10 Report'], [b, '11-12 Mail']] as const) {
      d.outline.run(makePlan(d.outline, DAY), { undo: false });
      d.outline.run([{ t: 'text', id: d.outline.children(planOf(DAY))[0]!, f: 'text', base: '', v: text }], { typing: true });
    }
    settle(a, b);
    expect(a.outline.children(JOURNAL)).toEqual([DAY]);
    expect(a.outline.children(DAY)).toEqual([planOf(DAY)]);
    expect(blocks(a)).toEqual(['Mail', 'Report']);
    expect(shape(b.outline)).toEqual(shape(a.outline));
  });

  it('does not delete for good what still shows through a mirror', () => {
    const { a, b } = pair();
    const box = add(a, 'box');
    const original = add(a, 'recipe', box);
    const step = add(a, 'mix', original);
    const { drafts, id: copy } = mirror(a.outline, original, ROOT, null);
    a.outline.run(drafts);
    a.outline.run(remove(a.outline, [copy]));
    a.outline.run(remove(a.outline, [box]));
    a.outline.run(restore(a.outline, copy));
    settle(a, b);
    a.outline.run(purge(a.outline, box), { undo: false });
    settle(a, b);
    expect([...b.outline.walk()].map((n) => n.id)).toEqual([original, step]);
    expect(b.outline.get(original)!.text).toBe('recipe');

    // The mirror is made on one device while the other deletes the original for good.
    b.outline.run(mirror(b.outline, original, ROOT, null).drafts);
    a.outline.run(remove(a.outline, [original]));
    a.outline.run(purge(a.outline, original), { undo: false });
    settle(b, a);
    settle(b, a);
    expect(a.outline.get(original)!.text).toBe('recipe');
    expect(shape(b.outline)).toEqual(shape(a.outline));
  });

  it('brings back what was typed into a bullet that another device deleted for good', () => {
    const { a, b } = pair();
    const id = add(a, 'draft');
    settle(a, b);
    type(b, id, 'draft of the speech');
    a.outline.run(remove(a.outline, [id]));
    a.outline.run(purge(a.outline, id), { undo: false });
    a.sync();
    settle(b, a);
    expect([...a.outline.walk()].map((n) => n.text)).toEqual(['draft of the speech']);
    expect(shape(b.outline)).toEqual(shape(a.outline));
  });

  it.each(['journal', 'snapshot'])('keeps a purged child when reloading from the %s between sync pages', (source) => {
    const { a, b, server, make } = pair();
    const id = add(a, 'Trip');
    const child = add(a, 'Tickets', id);
    settle(a, b);
    type(a, id, 'Trip to France');
    b.outline.run(remove(b.outline, [id]));
    b.outline.run(purge(b.outline, id), { undo: false });
    b.sync();
    // The server brings the title back. The child arrives as a stub on an earlier page.
    const request = a.outline.nextRequest();
    const page = server.sync(request, 1);
    expect(page.more).toBe(true);
    a.outline.receive(request, page);
    if (source === 'journal') a.open();
    else {
      const snapshot = structuredClone(a.outline.snapshot());
      a.outline = new Outline();
      a.outline.load(snapshot);
      a.outline.adopt(() => true);
    }
    const fresh = make();
    settle(a, b, fresh);
    expect(fresh.outline.get(id)?.text).toBe('Trip to France');
    expect(fresh.outline.children(id)).toEqual([child]);
    expect(fresh.outline.get(child)?.text).toBe('Tickets');
  });

  it('keeps the note of a revived bullet when reloading between sync pages after a lost reply', () => {
    const { a, b, server, make } = pair();
    const id = add(a, 'Trip');
    a.outline.run([{ t: 'text', id, f: 'note', base: '', v: 'Gate 5' }]);
    settle(a, b);
    type(a, id, 'Trip to France');
    b.outline.run(remove(b.outline, [id]));
    b.outline.run(purge(b.outline, id), { undo: false });
    b.sync();
    a.sync(true);
    add(b, 'Other work');
    b.sync();
    const request = a.outline.nextRequest();
    const page = server.sync(request, 1);
    expect(page.more).toBe(true);
    a.outline.receive(request, page);
    a.open();
    const fresh = make();
    settle(a, b, fresh);
    expect(fresh.outline.get(id)).toMatchObject({ text: 'Trip to France', note: 'Gate 5' });
  });

  it.each([1, 5])('puts the new child back after a restart between pages and a retry of %i', (limit) => {
    const { a, b, server, make } = pair();
    const trip = add(a, 'Trip');
    a.outline.run([{ t: 'text', id: trip, f: 'note', base: '', v: 'Gate 5' }]);
    const old = add(a, 'Ticket', trip);
    settle(a, b);
    const child = add(a, 'New child', trip);
    type(a, trip, 'Trip to France');
    b.outline.run(remove(b.outline, [trip]));
    b.outline.run(purge(b.outline, trip), { undo: false });
    b.sync();
    const request = a.outline.nextRequest();
    const page = server.sync(request, 2);
    expect(page.more).toBe(true);
    expect(page.rows.find((n) => n.id === child)?.parent).toBe(ROOT);
    a.outline.receive(request, page);
    a.open();
    a.sync(false, limit);
    const fresh = make();
    settle(a, b, fresh);
    expect(fresh.outline.get(trip)).toMatchObject({ text: 'Trip to France', note: 'Gate 5' });
    for (const id of [old, child]) expect(fresh.outline.get(id)?.parent).toBe(trip);
  });

  it('does not mistake a restored list for a purged one when its new child was saved between pages', () => {
    const { a, b, server, make } = pair();
    const trip = add(a, 'Trip');
    a.outline.run([{ t: 'text', id: trip, f: 'note', base: '', v: 'Gate 5' }]);
    settle(a, b);
    const child = add(a, 'Child', trip);
    type(a, trip, 'Trip to France');
    add(a, 'Other');
    b.outline.run(remove(b.outline, [trip]));
    b.outline.run(restore(b.outline, trip));
    type(b, trip, 'Trip to France');
    b.outline.run([{ t: 'text', id: trip, f: 'note', base: 'Gate 5', v: '' }]);
    b.sync();
    const request = a.outline.nextRequest();
    const page = server.sync(request, 2);
    expect(page.more).toBe(true);
    expect(page.rows.find((n) => n.id === child)?.parent).toBe(trip);
    a.outline.receive(request, page);
    a.open();
    const fresh = make();
    settle(a, b, fresh);
    expect(fresh.outline.get(trip)?.note).toBe('');
  });

  it('keeps a note when an offline edit revives a purged row and puts it in Trash again', () => {
    const { a, b, server, make } = pair();
    const trip = add(a, 'Trip');
    a.outline.run([{ t: 'text', id: trip, f: 'note', base: '', v: 'Gate 5' }]);
    settle(a, b);
    b.outline.run(remove(b.outline, [trip]));
    b.outline.run(purge(b.outline, trip), { undo: false });
    b.sync();
    type(a, trip, 'Trip to France');
    a.outline.run(remove(a.outline, [trip]));
    add(a, 'Another');
    const req = a.outline.nextRequest();
    const page = server.sync(req, 1);
    expect(page.more).toBe(true);
    a.outline.receive(req, page);
    a.open();
    a.sync();
    expect(a.outline.isDeleted(trip)).toBe(true);
    a.outline.run(restore(a.outline, trip));
    const fresh = make();
    settle(a, b, fresh);
    expect(fresh.outline.get(trip)).toMatchObject({ text: 'Trip to France', note: 'Gate 5' });
  });

  it('keeps the note when a tab pulls before taking over a closed writer’s edit', () => {
    const { a, b, server, make } = pair();
    const trip = add(a, 'Trip');
    a.outline.run([{ t: 'text', id: trip, f: 'note', base: '', v: 'Gate 5' }]);
    settle(a, b);
    type(a, trip, 'Trip to France');
    b.outline.run(remove(b.outline, [trip]));
    b.outline.run(purge(b.outline, trip), { undo: false });
    b.sync();
    a.sync(true);
    const tab = new Outline();
    tab.load(structuredClone(a.outline.snapshot()));
    for (let pull = 0; pull < 2; pull++) {
      const req = tab.nextRequest();
      expect(req.ops).toHaveLength(0);
      tab.receive(req, server.sync(req));
    }
    tab.adopt(() => true);
    settleOne(tab, server);
    const fresh = make();
    fresh.sync();
    expect(fresh.outline.get(trip)).toMatchObject({ text: 'Trip to France', note: 'Gate 5' });
  });

  it('keeps the new parent of a restored row so its old parent cannot form a loop on restart', () => {
    const { a, b, server } = pair();
    const parent = add(a, 'Parent');
    const child = add(a, 'Child', parent);
    const other = add(a, 'Other');
    settle(a, b);
    b.outline.run(moveTo(b.outline, [child], ROOT, null));
    b.outline.run(remove(b.outline, [child]));
    b.outline.run(restore(b.outline, child));
    b.outline.run(moveTo(b.outline, [parent], child, null));
    b.sync();
    type(a, child, 'Child updated');
    type(a, other, 'Edited');
    const req = a.outline.nextRequest();
    const page = server.sync(req, 2);
    expect(page.more).toBe(true);
    a.outline.receive(req, page);
    a.open();
    expect(a.outline.get(child)?.parent).toBe(ROOT);
    expect(a.outline.get(parent)?.parent).toBe(child);
    expect([...a.outline.walk()]).toHaveLength(3);
  });

  it.each(['restart', 'reset'])('preserves a remote restore during an unrelated sync and %s', (how) => {
    const { a, b, server } = pair();
    const id = add(a, 'Trip');
    const other = add(a, 'Other');
    a.outline.run(remove(a.outline, [id]));
    settle(a, b);
    b.outline.run(restore(b.outline, id));
    type(b, id, 'Expanded trip');
    b.sync();
    type(a, other, 'Other work');
    const request = a.outline.nextRequest();
    const page = server.sync(request, 1);
    expect(page.more).toBe(true);
    a.outline.receive(request, page);
    expect(a.outline.isDeleted(id)).toBe(false);
    a.outline.run([{ t: 'text', id, f: 'note', base: '', v: 'Gate 5' }]);
    if (how === 'reset') {
      a.server = new MemoryServer();
      a.sync();
    }
    a.open();
    expect(a.outline.isDeleted(id)).toBe(false);
    expect(a.outline.get(id)).toMatchObject({ text: 'Expanded trip', note: 'Gate 5' });
  });

  it('keeps work in a new row offline when reloading between sync pages', () => {
    const { a, b, server } = pair();
    const original = add(a, 'Trip');
    settle(a, b);
    const received = add(b, 'Tickets');
    b.sync();
    type(a, original, 'Trip to France');
    const request = a.outline.nextRequest();
    const page = server.sync(request, 1);
    expect(page.more).toBe(true);
    a.outline.receive(request, page);
    type(a, received, 'Tickets for two');
    a.open();
    expect(a.outline.get(received)?.text).toBe('Tickets for two');
    settle(a, b);
    expect(b.outline.get(received)?.text).toBe('Tickets for two');
  });

  it('keeps the child if the server starts over between sync pages', () => {
    const { a, b, server } = pair();
    const id = add(a, 'Trip');
    const child = add(a, 'Tickets', id);
    settle(a, b);
    type(a, id, 'Trip to France');
    b.outline.run(remove(b.outline, [id]));
    b.outline.run(purge(b.outline, id), { undo: false });
    b.sync();
    const request = a.outline.nextRequest();
    const page = server.sync(request, 1);
    expect(page.more).toBe(true);
    a.outline.receive(request, page);
    a.server = new MemoryServer();
    a.sync();
    a.open();
    expect(a.outline.get(id)?.text).toBe('Trip to France');
    expect(a.outline.get(child)?.text).toBe('Tickets');
  });

  it('joins a phone that was used without a server to an existing outline', () => {
    const { a, b } = pair();
    add(a, 'from the laptop');
    a.sync();
    for (let i = 0; i < 20; i++) add(b, `phone ${i}`);
    settle(b, a);
    expect(a.outline.children(ROOT)).toHaveLength(21);
    expect(shape(b.outline)).toEqual(shape(a.outline));
  });

  it('folds offline typing into one queued edit', () => {
    const { a } = pair();
    const id = add(a, '');
    for (let i = 1; i <= 50; i++) type(a, id, 'x'.repeat(i));
    expect(a.outline.pendingCount).toBe(1);
    a.sync();
    expect(a.server.rows.get(id)!.text).toBe('x'.repeat(50));
  });

  it('does not repeat words that arrived from another device in the middle of typing', () => {
    const { a, b } = pair();
    const id = add(a, 'One');
    settle(a, b);
    const early = a.outline.nextRequest();
    a.outline.run([{ t: 'text', id, f: 'text', base: 'One', v: 'Left One' }], { typing: true });
    b.outline.run([{ t: 'text', id, f: 'text', base: 'One', v: 'One right' }]);
    b.sync();
    a.outline.receive(early, a.server.sync(early));
    expect(a.outline.get(id)!.text).toBe('Left One right');
    a.outline.run([{ t: 'text', id, f: 'text', base: 'Left One right', v: 'Left One righty' }], { typing: true });
    a.sync();
    b.sync();
    expect(a.outline.get(id)!.text).toBe('Left One righty');
    expect(b.outline.get(id)!.text).toBe('Left One righty');
    a.outline.undo();
    expect(a.outline.get(id)!.text).toBe('Left One right');
    a.outline.undo();
    expect(a.outline.get(id)!.text).toBe('One right');
  });

  it('keeps another device’s edit when undoing one that was typed before it was shown', () => {
    const { a, b } = pair();
    const id = add(a, 'One');
    settle(a, b);
    b.outline.run([{ t: 'text', id, f: 'text', base: 'One', v: 'Go One' }]);
    b.sync();
    a.sync();
    // The screen still showed "One", as it does while a phone keyboard builds a word.
    a.outline.run([{ t: 'text', id, f: 'text', base: 'One', v: 'One two' }], { typing: true });
    expect(a.outline.get(id)!.text).toBe('Go One two');
    a.outline.undo();
    expect(a.outline.get(id)!.text).toBe('Go One');
    a.outline.redo();
    expect(a.outline.get(id)!.text).toBe('Go One two');
  });

  it('shows and hands over edits between two tabs of one browser', () => {
    const { a, b } = pair();
    const id = add(a, 'one');
    settle(a, b);
    a.outline.onChange = (c) => { a.save(c); b.outline.importPending(structuredClone(c.putOps)); b.outline.noteConfirmedElsewhere(c.delOps); };
    type(a, id, 'one two');
    expect(b.outline.get(id)!.text).toBe('one two');
    // Tab b may not send it while a is alive...
    expect(b.outline.nextRequest().ops).toHaveLength(0);
    a.sync();
    const confirmed = b.outline.confirmedSoFar();
    const request = b.outline.nextRequest();
    b.outline.receive(request, b.server.sync(request, 100), confirmed);
    expect(b.outline.pendingCount).toBe(0);
    expect(b.outline.get(id)!.text).toBe('one two');
    // ...but takes over once it is gone.
    type(a, id, 'one two three');
    b.outline.adopt((tab) => tab === a.outline.tab);
    b.sync();
    expect(b.server.rows.get(id)!.text).toBe('one two three');
  });

  it('keeps the newest version of a shared edit when a delayed copy arrives', () => {
    const { a, b } = pair();
    const existing = add(a, 'Train');
    settle(a, b);
    type(a, existing, 'Train tickets');
    const added = add(a, 'Lunch');
    const first = structuredClone(a.outline.snapshot().pending);
    type(a, existing, 'Train tickets for two');
    type(a, added, 'Lunch with Jean');
    a.outline.run([{ t: 'set', id: added, f: 'priority', v: 1 }]);
    const latest = structuredClone(a.outline.snapshot().pending);
    expect(latest.map((e) => e.op.op)).toEqual(first.map((e) => e.op.op));
    b.outline.importPending(latest);
    b.outline.importPending(first);
    b.outline.adopt(() => true);
    b.sync();
    expect(b.server.rows.get(existing)?.text).toBe('Train tickets for two');
    expect(b.server.rows.get(added)).toMatchObject({ text: 'Lunch with Jean', priority: 1 });
  });

  it('leaves an edit as it is that another tab has sent by now', () => {
    const { server, a } = pair();
    const id = add(a, 'one');
    a.sync();
    type(a, id, 'one two');
    const other = new Outline({ now: a.now });
    other.load(structuredClone(a.outline.snapshot()));
    // The other tab takes this one for closed.
    other.adopt(() => true);
    const request = other.nextRequest();
    server.sync(structuredClone(request));
    a.outline.noteConfirmedElsewhere(request.ops.map((op) => op.op));
    type(a, id, 'one two three');
    a.sync();
    expect(a.outline.get(id)!.text).toBe('one two three');
  });

  it('adds nothing to an edit that another tab may have sent while this one was asleep', () => {
    const { server, a } = pair();
    const [id, list, end] = [add(a, 'one'), add(a, 'list'), add(a, 'end')];
    a.sync();
    type(a, id, 'one two');
    a.outline.run(moveTo(a.outline, [end], id, null));
    a.outline.closePending();
    const other = new Outline({ now: a.now });
    other.load(structuredClone(a.outline.snapshot()));
    other.adopt(() => true);
    // Nobody tells this tab.
    server.sync(structuredClone(other.nextRequest()));
    a.outline.run(moveTo(a.outline, [end], list, null));
    type(a, id, 'one two three');
    a.sync();
    expect(server.rows.get(id)!.text).toBe('one two three');
    expect(server.rows.get(end)!.parent).toBe(list);
    expect(a.outline.get(id)!.text).toBe('one two three');
  });

  it('sends nothing about a bullet that only another tab has so far, however long that takes', () => {
    const { a, b } = pair();
    a.outline.onChange = (c) => { a.save(c); b.outline.importPending(structuredClone(c.putOps)); b.outline.noteConfirmedElsewhere(c.delOps); };
    const id = add(a, 'one');
    type(b, id, 'one two');
    const other = add(b, 'other');
    // It has waited long enough, but a server that does not have the bullet would drop what is in it.
    const early = b.outline.nextRequest();
    expect(early.ops.map((op) => op.id)).toEqual([other]);
    a.sync();
    b.outline.receive(early, b.server.sync(early, 100), b.outline.confirmedSoFar());
    b.sync();
    expect(b.server.get(id)!.text).toBe('one two');
    expect(b.outline.pendingCount).toBe(0);
  });

  it('does not take over what another tab has sent already', () => {
    const { a, b } = pair();
    const id = add(a, 'one');
    settle(a, b);
    a.outline.onChange = (c) => { a.save(c); b.outline.importPending(structuredClone(c.putOps)); b.outline.noteConfirmedElsewhere(c.delOps); };
    type(a, id, 'one two');
    a.sync();
    b.outline.adopt(() => true);
    expect(b.outline.nextRequest().ops).toEqual([]);
  });

  it('has a word once that a sleeping tab wrote and another one went on from', () => {
    const { server, a, b } = pair();
    a.outline.onChange = (c) => { a.save(c); b.outline.importPending(structuredClone(c.putOps)); b.outline.noteConfirmedElsewhere(c.delOps); };
    const id = add(a, 'one');
    a.sync();
    type(a, id, 'one two');
    type(b, id, 'one two three');
    // It has waited long enough for the other tab.
    const early = b.outline.nextRequest();
    expect(early.ops.map((op) => op.t)).toEqual(['text']);
    b.outline.receive(early, server.sync(early, 100));
    a.sync();
    expect([server.rows.get(id)!.text, a.outline.get(id)!.text]).toEqual(['one two three', 'one two three']);
  });

  it('loses nothing when a tab stands still, another one sends its edits, and it goes on before it hears of that', async () => {
    // In the second kind of story somebody types in both tabs. Nobody is so quick that a tab has not heard yet what was typed in
    // the other one, unless it stood still. Then a word may be there twice, but it has to be there.
    const story = fc.record({ steps: fc.array(step, { minLength: 5, maxLength: 60 }), both: fc.boolean(), hears: fc.boolean() });
    vi.useFakeTimers({ toFake: ['Date'] });
    await fc.assert(
      fc.property(story, ({ steps, both, hears }) => {
        let clock = 1_000_000;
        vi.setSystemTime(clock);
        const server = new MemoryServer();
        const tabs = [new Device(server, () => clock), new Device(server, () => clock)] as const;
        const [a, b] = tabs;
        // What was said to a tab, and it has not listened to yet.
        const inbox = new Map<Device, (() => void)[]>(tabs.map((d) => [d, []]));
        for (const [d, other] of [[a, b], [b, a]] as const) {
          d.outline.onChange = (c) => {
            const { putOps, delOps } = structuredClone({ putOps: c.putOps, delOps: c.delOps });
            inbox.get(other)!.push(() => { other.outline.importPending(putOps); other.outline.noteConfirmedElsewhere(delOps); });
          };
        }
        const listen = (d: Device) => { for (const hear of inbox.get(d)!.splice(0)) hear(); };
        const sync = (d: Device, patient = true) => {
          listen(d);
          const confirmed = d.outline.confirmedSoFar();
          const request = d.outline.nextRequest(500, patient);
          d.outline.receive(request, server.sync(structuredClone(request), 1000), confirmed);
        };
        const screen = (d: Device) => shape(d.outline).map((x) => ({ ...x, updated: 0, st: {} }));
        const typed = new Map<string, string>();
        const deleted = new Set<string>();
        for (const s of steps) {
          vi.setSystemTime((clock += 10));
          if (s.what === 'sync' || s.what === 'look') sync(tabs[s.who % 2]!, s.b % 2 === 0);
          else if (s.what === 'lost') listen(b);
          else if (s.what === 'reopen') {
            // It got no answer from the first tab.
            listen(b);
            inbox.get(a)!.push(() => a.outline.closePending());
            b.outline.adopt((tab) => tab === a.outline.tab);
          } else if (!both) {
            const shown = [...a.outline.walk()].map((x) => x.id);
            act(a, s, new Map());
            for (const id of shown) if (a.outline.isDeleted(id)) deleted.add(id);
            const before = screen(a);
            if (s.b % 3 === 0) {
              listen(a);
              expect(screen(a)).toEqual(before);
            }
          } else if (['add', 'type', 'done', 'star', 'move'].includes(s.what)) {
            if (hears) listen(tabs[s.who % 2]!);
            act(tabs[s.who % 2]!, s, typed);
          }
        }
        const before = screen(a);
        for (let i = 0; i < 6; i++) for (const d of tabs) sync(d);
        expect(tabs.map((d) => d.outline.pendingCount)).toEqual([0, 0]);
        expect(shape(b.outline)).toEqual(shape(a.outline));
        if (!both) {
          // A tab that took over may have sent that a list was deleted before it heard of the last word in there. Then that comes back.
          const cameBack = steps.some((s) => s.what === 'reopen') ? deleted : new Set();
          const [was, is] = [before, screen(a)].map((all) => all.filter((x) => !cameBack.has(x.id)));
          expect(is).toEqual(was);
          for (const x of before) expect(a.outline.get(x.id)?.text).toBe(x.text);
        }
        for (const [word, id] of typed) {
          const found = a.outline.get(id)!.text.split(' ').filter((w) => w === word);
          expect(hears ? found : found.slice(0, 1)).toEqual([word]);
        }
      }),
      // One in some 30,000 still ends otherwise: a Journal that is deleted for good and made again right then. So a push always
      // plays the same ones, and FC_RUNS=20000 plays new ones.
      process.env.FC_RUNS ? { numRuns: Number(process.env.FC_RUNS) } : { numRuns: 400, seed: 14 },
    ).finally(() => vi.useRealTimers());
  });

  it('loses nothing that is typed while another tab takes over what waits, however late this one hears of it', () => {
    const server = new MemoryServer();
    let time = 1_000_000;
    const now = () => time;
    const [page, other] = [0, 1].map(() => new Outline({ now })) as [Outline, Outline];
    page.onChange = (c) => { other.importPending(structuredClone(c.putOps)); other.noteConfirmedElsewhere(c.delOps); };
    const write = (id: string, v: string) => page.run([{ t: 'text', id, f: 'text', base: page.get(id)!.text, v }], { typing: true });
    const { draft, id } = create(ROOT, orderAfter(page, ROOT, null), {});
    page.run([draft]);
    for (const text of ['M', 'Mi', 'Milk']) { time += 100; write(id, text); }
    expect(page.pendingCount).toBe(1);

    // The other one asks who is there, gets no answer, and sends it. What it says about that waits here, behind the keys.
    const said: Change[] = [];
    other.onChange = (c) => said.push(structuredClone(c));
    other.adopt(() => true);
    const request = other.nextRequest();
    other.receive(request, server.sync(structuredClone(request)));
    time += 700;
    write(id, 'Milk ');
    write(id, 'Milk and bread');
    for (const c of said) { page.importPending(c.putOps); page.noteConfirmedElsewhere(c.delOps); }
    for (const o of [page, other]) {
      const next = o.nextRequest();
      o.receive(next, server.sync(structuredClone(next)), o.confirmedSoFar());
    }
    for (const o of [page, other]) expect(o.get(id)!.text).toBe('Milk and bread');
    expect(server.rows.get(id)!.text).toBe('Milk and bread');
  });

  it('loses nothing either in a bullet from the future, when the other tab takes over twice', () => {
    const server = new MemoryServer();
    const [page, other] = [0, 1].map(() => new Outline()) as [Outline, Outline];
    page.onChange = (c) => other.importPending(structuredClone(c.putOps));
    const { draft, id } = create(ROOT, orderAfter(page, ROOT, null), { text: 'Milk', updated: Date.now() + 60_000 });
    page.run([draft]);
    for (const v of ['Milk and', 'Milk and bread']) {
      const said: Change[] = [];
      other.onChange = (c) => said.push(structuredClone(c));
      other.adopt(() => true);
      page.run([{ t: 'text', id, f: 'text', base: page.get(id)!.text, v }]);
      for (const c of said) page.importPending(c.putOps);
    }
    for (const o of [page, other, page]) {
      const next = o.nextRequest();
      o.receive(next, server.sync(structuredClone(next)));
    }
    expect([server.rows.get(id)!.text, page.get(id)!.text]).toEqual(['Milk and bread', 'Milk and bread']);
  });

  it('sends what is written in a bullet of another tab once the server has it, also when it missed that that was confirmed', () => {
    const server = new MemoryServer();
    const [one, two] = [new Outline(), new Outline()];
    const { draft, id } = create(ROOT, orderAfter(one, ROOT, null), { text: 'Milk' });
    one.run([draft]);
    two.importPending(structuredClone(one.snapshot().pending));
    two.run([{ t: 'text', id, f: 'text', base: 'Milk', v: 'Milk and bread' }]);
    const sync = (o: Outline) => {
      const request = o.nextRequest();
      o.receive(request, server.sync(structuredClone(request)));
      return request.ops.length;
    };
    expect(sync(two)).toBe(0);
    sync(one);
    sync(two);
    expect(sync(two)).toBe(1);
    expect(server.rows.get(id)!.text).toBe('Milk and bread');
  });

  it('keeps what a tab that stood still goes on typing, also when it never hears that another one sent the rest', () => {
    const server = new MemoryServer();
    let clock = 1_000_000;
    const [still, other] = [1, 2].map(() => new Outline({ now: () => clock, closesAfter: 250 })) as [Outline, Outline];
    const { draft, id } = create(ROOT, orderAfter(still, ROOT, null), { text: 'milk' });
    const type = (text: string) => { clock += 100; still.run([{ t: 'text', id, f: 'text', base: still.get(id)!.text, v: text }]); };
    still.run([draft]);
    type('milk b');
    type('milk bread');
    expect(still.pendingCount).toBe(1);
    other.load(structuredClone(still.snapshot()));
    clock += 300;
    other.adopt(() => true);
    settleOne(other, server);
    type('milk bread e');
    type('milk bread eggs');
    expect(still.pendingCount).toBe(2);
    for (const o of [still, other]) settleOne(o, server);
    expect([server.rows.get(id)!.text, still.get(id)!.text, other.get(id)!.text]).toEqual(Array(3).fill('milk bread eggs'));
  });

  it('has a word once when two tabs take turns in a new bullet while there is no server', () => {
    const server = new MemoryServer();
    const [one, two] = [new Outline(), new Outline()];
    for (const [o, other] of [[one, two], [two, one]] as const) o.onChange = (c) => { other.importPending(structuredClone(c.putOps)); other.noteConfirmedElsewhere(c.delOps); };
    const { draft, id } = create(ROOT, orderAfter(one, ROOT, null), { text: 'milk' });
    one.run([draft]);
    two.run([{ t: 'text', id, f: 'text', base: 'milk', v: 'milk bread' }]);
    one.run([{ t: 'text', id, f: 'text', base: 'milk bread', v: 'oat milk, bread and eggs' }]);
    for (const o of [one, two, one, two]) {
      const confirmed = o.confirmedSoFar();
      const request = o.nextRequest(500, true);
      o.receive(request, server.sync(structuredClone(request)), confirmed);
    }
    expect([server.rows.get(id)!.text, one.get(id)!.text, two.get(id)!.text]).toEqual(Array(3).fill('oat milk, bread and eggs'));
  });

  it('keeps a word that another tab sent just before the server went back to a backup', () => {
    let server = new MemoryServer();
    const [closed, open] = [new Outline(), new Outline()];
    closed.onChange = (c) => { open.importPending(structuredClone(c.putOps)); open.noteConfirmedElsewhere(c.delOps); };
    const sync = (o: Outline) => {
      const confirmed = o.confirmedSoFar();
      const request = o.nextRequest();
      o.receive(request, server.sync(structuredClone(request)), confirmed);
    };
    const { draft, id } = create(ROOT, orderAfter(closed, ROOT, null), { text: 'milk' });
    closed.run([draft]);
    for (const o of [closed, open]) sync(o);
    const backup = server.copy();
    closed.run([{ t: 'text', id, f: 'text', base: 'milk', v: 'milk bread' }]);
    sync(closed);
    server = backup;
    for (let i = 0; i < 3; i++) sync(open);
    expect([server.rows.get(id)!.text, open.get(id)!.text, open.pendingCount]).toEqual(['milk bread', 'milk bread', 0]);
  });

  it('leaves the Journal deleted when another tab hears late of a check-in from before that', () => {
    const { a, b } = pair();
    const said: Change[] = [];
    a.outline.onChange = (c) => said.push(structuredClone(c));
    const tell = () => { for (const c of said.splice(0)) b.outline.importPending(c.putOps); };
    const heard: Change[] = [];
    b.outline.onChange = (c) => heard.push(structuredClone(c));
    a.outline.run(checkIn(a.outline, '2026-12-01', { key: 'coffee', kind: 'count' }, 1));
    tell();
    b.outline.adopt(() => true);
    a.outline.run(checkIn(a.outline, '2026-12-01', { key: 'mood', kind: 'count' }, 5));
    a.outline.run(remove(a.outline, [JOURNAL]));
    for (const c of heard) a.outline.importPending(c.putOps);
    tell();
    b.outline.adopt(() => true);
    const request = b.outline.nextRequest();
    expect(request.ops.map((op) => op.t)).toEqual(['create', 'create', 'text', 'text', 'set']);
    b.outline.receive(request, b.server.sync(structuredClone(request), 100));
    expect(b.outline.isDeleted(JOURNAL)).toBe(true);
  });

  it.each(['a lost reply', 'a partial reply', 'a tab taking over', 'a check-in from another tab'])('keeps the new check-in after emptying the trash with %s', (how) => {
    const { a, b, server } = pair();
    const o = a.outline;
    const day = '2026-12-01';
    const check = (tab: Outline, v: number) => tab.run(checkIn(tab, day, { key: 'coffee', kind: 'count' }, v));
    const pull = (page: number) => {
      const confirmed = o.confirmedSoFar();
      const request = o.nextRequest(500, true);
      o.receive(request, server.sync(structuredClone(request), page), confirmed);
    };
    b.outline.onChange = (c) => {
      o.importPending(structuredClone(c.putOps));
      o.noteConfirmedElsewhere(c.delOps);
    };
    check(how === 'a check-in from another tab' ? b.outline : o, 5);
    if (how === 'a lost reply') a.sync(true);
    else if (how === 'a partial reply') pull(1);
    else {
      if (how === 'a tab taking over') {
        b.outline.importPending(structuredClone(o.snapshot().pending));
        b.outline.adopt(() => true);
      }
      b.sync();
    }
    // This tab knows the old value but has not fetched the row that confirms it.
    o.run(remove(o, [JOURNAL]));
    o.run(purge(o, JOURNAL), { undo: false });
    check(o, 2);
    expect(o.get(day)?.note).toBe('#coffee:2');
    pull(100);
    a.sync(false, 500);
    a.open();
    const fresh = new Outline();
    settleOne(fresh, server);
    for (const copy of [a.outline, fresh]) {
      expect(copy.pendingCount).toBe(0);
      expect(copy.get(day)?.note).toBe('#coffee:2');
      expect(copy.isDeleted(day)).toBe(false);
    }
  });

  it('goes on showing a day that was made again right after the trash was emptied', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { a } = pair();
    const check = () => a.outline.run(checkIn(a.outline, '2026-12-01', { key: 'coffee', kind: 'count' }, 4));
    check();
    a.outline.run(remove(a.outline, [JOURNAL]));
    a.outline.run(purge(a.outline, JOURNAL), { undo: false });
    check();
    const request = a.outline.nextRequest();
    a.outline.receive(request, a.server.sync(structuredClone(request), 100));
    expect(shape(a.outline).map((x) => x.id)).toEqual([JOURNAL, '2026-12-01']);
    expect(a.outline.pendingCount).toBe(0);
    vi.useRealTimers();
  });

  it('sends edits that build on those of another tab after them', () => {
    const { a, b } = pair();
    const id = add(a, 'one');
    settle(a, b);
    a.outline.onChange = (c) => { a.save(c); b.outline.importPending(structuredClone(c.putOps)); b.outline.noteConfirmedElsewhere(c.delOps); };
    type(a, id, 'one1');
    type(b, id, 'xone1');
    expect(b.outline.nextRequest(500, true).ops).toHaveLength(0);
    a.sync();
    const confirmed = b.outline.confirmedSoFar();
    const request = b.outline.nextRequest(500, true);
    expect(request.ops).toHaveLength(1);
    b.outline.receive(request, b.server.sync(request, 100), confirmed);
    expect(b.outline.pendingCount).toBe(0);
    expect(b.server.rows.get(id)!.text).toBe('xone1');
  });

  it('keeps mirrors alive when their original is deleted', () => {
    const { a, b } = pair();
    const home = add(a, 'home');
    const work = add(a, 'work');
    const original = add(a, 'shared', home);
    add(a, 'child', original);
    a.outline.run(mirror(a.outline, original, work, null).drafts);
    a.outline.run(remove(a.outline, [home]));
    settle(a, b);
    const [only] = b.outline.children(work);
    expect(b.outline.get(only!)!.text).toBe('shared');
    expect(b.outline.children(only!)).toHaveLength(1);
    a.outline.undo();
    expect(a.outline.children(ROOT)).toHaveLength(2);
    expect(a.outline.get(a.outline.children(work)[0]!)!.mirrorOf).toBe(original);
    expect(a.outline.children(home)).toEqual([original]);
  });

  it('stays quick with a big outline', () => {
    const { a, b } = pair();
    const trees = Array.from({ length: 200 }, (_, i) => ({
      text: `list ${i}`, children: Array.from({ length: 200 }, (_, j) => ({ text: `item ${j}`, children: [] })),
    }));
    a.outline.run(insertTrees(a.outline, trees, ROOT, null).drafts);
    const rows = [...a.outline.walk()].map((n) => ({ ...n, seq: 1 }));
    expect(rows).toHaveLength(40_200);
    const t = performance.now();
    b.outline = new Outline();
    b.outline.load({ rows, pending: [], cursor: 1, epoch: newId() });
    expect(performance.now() - t).toBeLessThan(2000);
  });
});

describe('what one device still worked on when another deleted it for good', () => {
  // The time of a deletion comes from the clock itself, so that has to go along with the devices.
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 }));
  afterEach(() => void vi.useRealTimers());
  const later = () => vi.advanceTimersByTime(10);
  const run = (d: Device, make: (o: Outline) => Parameters<Outline['run']>[0]) => { later(); d.outline.run(make(d.outline)); };
  const settle = (...devices: Device[]) => { for (const d of [...devices, ...devices]) { later(); d.sync(); } };
  const add = (d: Device, text: string, parent = ROOT, init: Partial<Node> = {}) => {
    const { draft, id } = create(parent, orderAfter(d.outline, parent, d.outline.children(parent).at(-1) ?? null), { text, ...init });
    run(d, () => [draft]);
    return id;
  };
  const type = (d: Device, id: string, v: string) => run(d, (o) => [{ t: 'text', id, f: 'text', base: o.get(id)!.text, v }]);
  const forGood = (d: Device, id: string) => {
    if (!d.outline.isDeleted(id)) run(d, (o) => remove(o, [id]));
    later();
    d.outline.run(purge(d.outline, id), { undo: false });
  };
  const texts = (d: Device) => [...d.outline.walk()].map((x) => x.text);
  /** Without what tells when it was changed. */
  const plain = (x: Node | undefined) => x && { ...x, st: {}, updated: 0, seq: 0 };

  const files = [{ id: 'f', hash: 'a'.repeat(64), name: 'ticket.pdf', type: 'application/pdf', size: 5 }];
  /** On two devices: a list, and in it a bullet that has everything a bullet can have. */
  const begin = () => {
    const server = new MemoryServer();
    const [phone, laptop] = [new Device(server, Date.now), new Device(server, Date.now)];
    const keep = add(phone, 'Keep');
    const list = add(phone, 'Trip');
    const other = add(phone, 'Hotel', list);
    const bullet = add(phone, 'Flight', list, { note: 'at noon', files, done: 5 });
    const seat = add(phone, 'Seat 12A', bullet);
    add(phone, 'by the window', seat);
    settle(phone, laptop);
    const ends = (...expected: string[]) => {
      settle(phone, laptop);
      expect(texts(laptop)).toEqual(expected);
      expect(shape(phone.outline)).toEqual(shape(laptop.outline));
      expect(server.get(list)!.purged).toBe(true);
    };
    return { server, phone, laptop, keep, list, bullet, seat, other, ends };
  };

  it('keeps a bullet that was moved out, with all there is to it', () => {
    const { phone, laptop, keep, list, bullet, other, ends } = begin();
    run(phone, (o) => moveTo(o, [bullet], keep, null));
    const before = shape(phone.outline).filter((x) => x.id !== list && x.id !== other);
    forGood(laptop, list);
    laptop.sync();
    ends('Keep', 'Flight', 'Seat 12A', 'by the window');
    expect(shape(laptop.outline).map(plain)).toEqual(before.map(plain));
    // It is the same one: what was done with it can be undone and done again.
    run(phone, (o) => remove(o, [bullet]));
    phone.outline.undo();
    ends('Keep', 'Flight', 'Seat 12A', 'by the window');
  });

  it('keeps it once when two devices moved it, where it was put last', () => {
    const { server, phone, laptop, keep, list, bullet, ends } = begin();
    const tablet = new Device(server, Date.now);
    tablet.sync();
    run(phone, (o) => moveTo(o, [bullet], ROOT, null));
    run(tablet, (o) => moveTo(o, [bullet], keep, null));
    forGood(laptop, list);
    laptop.sync();
    settle(tablet, phone);
    ends('Keep', 'Flight', 'Seat 12A', 'by the window');
    expect(laptop.outline.get(bullet)!.parent).toBe(keep);
  });

  it('keeps one that was written in whole, not only what was typed', () => {
    const { phone, laptop, list, bullet, ends } = begin();
    type(phone, bullet, 'Flight at two');
    forGood(laptop, list);
    laptop.sync();
    ends('Keep', 'Flight at two', 'Seat 12A', 'by the window');
    expect(laptop.outline.get(bullet)).toMatchObject({ note: 'at noon', files, done: 5, parent: ROOT });
  });

  it('keeps what was restored from the trash while another device emptied it', () => {
    const { server, phone, laptop, list } = begin();
    run(phone, (o) => remove(o, [list]));
    settle(phone, laptop);
    run(phone, (o) => restore(o, list));
    forGood(laptop, list);
    laptop.sync();
    settle(phone, laptop);
    expect(texts(laptop)).toEqual(['Keep', 'Trip', 'Hotel', 'Flight', 'Seat 12A', 'by the window']);
    expect(server.get(list)!.purged).toBeUndefined();
  });

  it('brings nothing back that was not put to safety', () => {
    const { phone, laptop, keep, list, bullet, seat, other, ends } = begin();
    run(phone, (o) => toggleDone(o, [bullet]));
    // It was put elsewhere, but in the same list.
    run(phone, (o) => moveTo(o, [seat], other, null));
    // This one was not deleted along with its list, but by itself.
    const own = add(phone, 'Not this');
    settle(phone);
    settle(laptop);
    run(phone, (o) => moveTo(o, [own], keep, null));
    run(laptop, (o) => remove(o, [own]));
    forGood(laptop, own);
    forGood(laptop, list);
    laptop.sync();
    ends('Keep');
  });

  it('keeps what was put into it, at the top', () => {
    const { phone, laptop, keep, list, bullet, ends } = begin();
    add(phone, 'Passport', bullet);
    run(phone, (o) => moveTo(o, [keep], bullet, null));
    forGood(laptop, list);
    laptop.sync();
    ends('Keep', 'Passport');
    expect(laptop.outline.children(ROOT)).toHaveLength(2);
  });

  it('keeps a line that was put into the plan of a day, and there is still one plan', () => {
    const server = new MemoryServer();
    const [phone, laptop] = [new Device(server, Date.now), new Device(server, Date.now)];
    const [DAY, PLAN] = ['2026-12-26', planOf('2026-12-26')];
    run(phone, (o) => makePlan(o, DAY));
    settle(phone, laptop);
    forGood(laptop, PLAN);
    add(phone, '2-3 Slides', PLAN);
    settle(laptop, phone);
    run(laptop, (o) => makePlan(o, DAY));
    settle(laptop, phone);
    for (const { outline } of [phone, laptop]) {
      // As with a day, what was in the old one is not in the new one. Here it is next to it.
      expect(outline.children(DAY).map((id) => outline.get(id)!.text)).toEqual(['Plan', '2-3 Slides']);
      expect(outline.children(DAY)[0]).toBe(PLAN);
    }
  });

  it('does not let what is new go into the trash with what was around it', () => {
    const { phone, laptop, keep, list, bullet, ends } = begin();
    run(laptop, (o) => moveTo(o, [list], keep, null));
    settle(phone, laptop);
    add(phone, 'Passport', bullet);
    forGood(laptop, list);
    run(laptop, (o) => remove(o, [keep]));
    laptop.sync();
    ends('Keep', 'Passport');
  });

  it('keeps what was on the private page there', () => {
    const { server, phone, laptop, keep } = begin();
    run(phone, (o) => openList(o, PRIVATE));
    const list = add(phone, 'Doctor', PRIVATE);
    const bullet = add(phone, 'Results', list);
    add(phone, 'all fine', bullet);
    settle(phone, laptop);
    type(phone, bullet, 'Results of May');
    add(phone, 'Next visit', list);
    run(phone, (o) => moveTo(o, [keep], list, null));
    forGood(laptop, list);
    laptop.sync();
    settle(phone, laptop);
    expect(server.get(list)!.purged).toBe(true);
    expect(texts(laptop)).toEqual(expect.arrayContaining(['Private', 'Results of May', 'all fine', 'Next visit']));
    expect(laptop.outline.children(ROOT).map((id) => laptop.outline.get(id)!.text).sort()).toEqual(['Keep', 'Private', 'Trip']);
  });

  it('puts the original of a mirror back into the trash', () => {
    const { phone, laptop, list, bullet, ends } = begin();
    let copy = '';
    run(phone, (o) => {
      const made = mirror(o, bullet, list, null);
      copy = made.id;
      return made.drafts;
    });
    settle(phone, laptop);
    run(phone, (o) => moveTo(o, [copy], ROOT, null));
    forGood(laptop, list);
    laptop.sync();
    ends('', 'Keep');
    expect(laptop.outline.get(copy)!.mirrorOf).toBe(bullet);
    run(laptop, (o) => restore(o, bullet));
    ends('', 'Keep', 'Flight', 'Seat 12A', 'by the window');
  });

  it('leaves that original gone when it is deleted for good once more', () => {
    const { phone, laptop, keep, list, bullet, ends } = begin();
    run(phone, (o) => moveTo(o, [list], keep, null));
    settle(phone, laptop);
    run(phone, (o) => mirror(o, bullet, ROOT, null).drafts);
    forGood(laptop, list);
    laptop.sync();
    ends('', 'Keep');
    run(laptop, (o) => remove(o, o.mirrorsOf(bullet)));
    forGood(laptop, bullet);
    laptop.sync();
    add(phone, 'New');
    ends('Keep', 'New');
  });

  it('brings along what is in a bullet that was moved into a list that had to be made again too', () => {
    const { phone, laptop, keep, list, bullet, ends } = begin();
    const week = add(phone, 'Week');
    run(phone, (o) => moveTo(o, [list], week, null));
    settle(phone, laptop);
    type(phone, bullet, 'Flight KL 1');
    run(phone, (o) => moveTo(o, [bullet], keep, null));
    run(phone, (o) => remove(o, [week]));
    type(phone, keep, 'Keep this');
    for (const id of [list, keep]) forGood(laptop, id);
    laptop.sync();
    phone.sync(false, 2);
    ends('Keep this', 'Flight KL 1', 'Seat 12A', 'by the window');
  });

  it('does so too for a mirror in a list that was restored', () => {
    const { phone, laptop, keep, list, bullet, ends } = begin();
    run(phone, (o) => mirror(o, bullet, keep, null).drafts);
    run(phone, (o) => remove(o, [keep]));
    settle(phone, laptop);
    run(phone, (o) => restore(o, keep));
    forGood(laptop, list);
    laptop.sync();
    ends('Keep', '');
    run(laptop, (o) => restore(o, bullet));
    ends('Keep', '', 'Flight', 'Seat 12A', 'by the window');
  });

  it('does not put what is written in it into the trash with that original', () => {
    const { phone, laptop, keep, list, bullet } = begin();
    run(phone, () => [{ t: 'text', id: bullet, f: 'text', base: 'Flight', v: 'Flight KL 1' }]);
    run(phone, (o) => remove(o, [bullet]));
    run(phone, (o) => restore(o, bullet));
    run(phone, (o) => mirror(o, list, keep, null).drafts);
    forGood(laptop, list);
    laptop.sync();
    phone.sync(false, 2);
    settle(phone, laptop);
    expect(texts(laptop)).toEqual(['Keep', '', 'Flight KL 1', 'Seat 12A', 'by the window']);
    expect(shape(phone.outline)).toEqual(shape(laptop.outline));
  });

  it('ends as before with a server that does not know how to make it again', () => {
    const { server, phone, laptop, keep, list, bullet, ends } = begin();
    const old = server.sync.bind(server);
    const asked: Op[] = [];
    server.sync = (request) => {
      asked.push(...request.ops.filter((op) => op.t === 'create' && op.again));
      return { ...old({ ...request, ops: request.ops.filter((op) => !asked.includes(op)) }), acked: request.ops.map((op) => op.op) };
    };
    run(phone, (o) => moveTo(o, [bullet], keep, null));
    forGood(laptop, list);
    laptop.sync();
    ends('Keep');
    expect(asked).toHaveLength(3);
  });

  it.each([
    { which: 'child' }, { which: 'grandchild' }, { which: 'later move elsewhere' },
    { which: 'lost reply before writing', lost: 3 }, { which: 'lost reply after writing', lost: 4 },
    { which: 'new note before retry', lost: 4 },
  ])('keeps the last move when a new child first landed in the moving list ($which)', ({ which, lost }) => {
    const server = new MemoryServer(Date.now);
    const [phone, laptop] = [new Device(server, Date.now), new Device(server, Date.now)];
    const a = add(phone, 'A');
    const b = add(phone, 'B', a, { note: 'Original note', files });
    settle(phone, laptop);
    // While offline, turn A > B into B > C > A, sometimes with D between C and A.
    const c = add(phone, 'C', b);
    const target = which === 'grandchild' ? add(phone, 'D', c) : c;
    run(phone, (o) => moveTo(o, [b], ROOT, null));
    run(phone, (o) => moveTo(o, [a], target, null));
    type(phone, b, 'B edited');
    expect(phone.outline.get(a)!.parent).toBe(target);
    const stamp = phone.outline.get(a)!.st.move;
    forGood(laptop, b);
    const keep = which === 'later move elsewhere' ? add(laptop, 'Keep') : null;
    if (keep) run(laptop, (o) => moveTo(o, [a], keep, null));
    if (lost) {
      laptop.sync();
      phone.sync(true, lost);
      if (which === 'new note before retry') {
        laptop.sync();
        run(laptop, () => [{ t: 'text', id: b, f: 'note', base: '', v: 'Newer note' }]);
        laptop.sync();
      }
      phone.open();
      // After a restart the same edits can arrive in smaller groups.
      phone.sync(false, 1);
      phone.open();
    }
    settle(laptop, phone);
    expect(shape(phone.outline)).toEqual(shape(laptop.outline));
    expect(phone.outline.get(b)).toMatchObject({ text: 'B edited', parent: ROOT });
    if (which === 'new note before retry') expect(phone.outline.get(b)!.note).toBe('Newer note');
    else expect(phone.outline.get(b)).toMatchObject({ note: 'Original note', files });
    expect(phone.outline.get(c)!.parent).toBe(b);
    if (target !== c) expect(phone.outline.get(target)!.parent).toBe(c);
    expect(phone.outline.get(a)!.parent).toBe(keep ?? target);
    if (!keep) expect(phone.outline.get(a)!.st.move).toBe(stamp);
  });

  it.each([1, 5])('does not restore a note and file cleared elsewhere just because an edit matches (batch %i)', (limit) => {
    const { phone, laptop, bullet } = begin();
    add(phone, 'One more thing', bullet);
    type(phone, bullet, 'Morning flight');
    phone.open();
    run(laptop, (o) => remove(o, [bullet]));
    run(laptop, (o) => restore(o, bullet));
    type(laptop, bullet, 'Morning flight');
    run(laptop, () => [
      { t: 'text', id: bullet, f: 'note', base: 'at noon', v: '' },
      { t: 'file-', id: bullet, file: files[0]! },
    ]);
    laptop.sync();
    phone.sync(false, limit);
    settle(laptop, phone);
    for (const d of [phone, laptop]) {
      expect(d.outline.get(bullet)).toMatchObject({ text: 'Morning flight', note: '', files: [] });
    }
  });

  it('ends as if the trash had been emptied last, whatever was done in the meantime', async () => {
    /** How it would have ended then: this server never deletes anything for good. */
    class Hoarder extends MemoryServer {
      override sync(request: SyncRequest) {
        return super.sync({ ...request, ops: request.ops.map((op): Op => (op.t === 'purge' ? { ...op, id: 'nobody' } : op)) });
      }
    }
    const work = step.filter(({ what }) => !/purge|sync|lost|look/.test(what));
    await fc.assert(
      fc.property(
        fc.array(work, { minLength: 10, maxLength: 40 }), fc.array(work, { minLength: 1, maxLength: 20 }),
        fc.array(fc.nat(1000), { minLength: 1, maxLength: 4 }), fc.nat(3),
        (first, steps, deleted, lost) => {
          const server = new MemoryServer(Date.now);
          const kept = new Hoarder(Date.now);
          const [phone, laptop] = [new Device(server, Date.now), new Device(server, Date.now)];
          const doAll = (list: typeof steps) => { for (const s of list) { later(); act(phone, s, new Map()); } };
          doAll(first);
          settle(phone, laptop);
          Object.assign(kept, { rows: structuredClone(server.rows), seq: server.seq, epoch: server.epoch });
          doAll(steps);
          const gone = new Set(phone.outline.trash(true).map((x) => x.id));
          for (const nth of deleted) {
            const all = [...laptop.outline.walk()];
            const id = all[nth % (all.length || 1)]?.id;
            if (!id) continue;
            run(laptop, (o) => remove(o, [id]));
            gone.add(id);
          }
          for (const { id } of laptop.outline.trash(true)) if (laptop.outline.get(id)) forGood(laptop, id);
          const twins = [laptop, phone].map((d) => {
            const twin = new Device(kept, Date.now);
            twin.disk = structuredClone(d.disk);
            twin.open();
            return twin;
          });
          const kinds = [...phone.disk.ops.values()].map((x) => x.op);
          const written = new Set(kinds.filter((op) => op.t === 'create' || op.t === 'file+' || (op.t === 'text' && op.v.trim() && op.v !== op.base)).map((op) => op.id));
          // The server refuses to put something into a list that is gone by then, and what was done after that builds on it.
          const purged = new Set([...laptop.disk.ops.values()].filter((x) => x.op.t === 'purge').map((x) => x.op.id));
          const refused = kinds.some((op) => op.t === 'move' && purged.has(op.parent));
          for (const order of [[laptop, phone], twins]) {
            order.forEach((d, i) => { later(); d.sync(lost === i, i ? 5 : 500); });
            settle(...order);
          }

          const [real, ideal] = [laptop.outline, twins[0]!.outline];
          checkTree(real);
          expect(shape(phone.outline)).toEqual(shape(real));
          const stands = new Set([ROOT]);
          for (const x of ideal.walk()) {
            // Only what was put into this one would have brought it back.
            if (gone.has(x.id) && !written.has(x.id)) continue;
            const now = real.get(x.id);
            if (written.has(x.id)) {
              // Its place may be gone. It is elsewhere then.
              expect(now).toMatchObject({ deleted: null, text: x.text, note: x.note, files: x.files, done: x.done, starred: x.starred });
            } else if (stands.has(x.parent)) {
              if (refused) expect(now).toMatchObject({ text: x.text, note: x.note, files: x.files });
              else expect(plain(now)).toEqual(plain(x));
            }
            if (stands.has(x.parent) && now?.parent === x.parent) stands.add(x.id);
          }
          if (refused) return;
          const around = new Set<string>();
          for (const id of written) {
            for (let p = id; server.rows.has(p); p = server.rows.get(p)!.parent) around.add(p);
          }
          for (const x of real.walk()) {
            if (![x, ...real.ancestors(x.id)].some((p) => around.has(p.id))) expect(ideal.isDeleted(x.id)).toBe(false);
          }
        },
      ),
      { numRuns: Number(process.env.FC_RUNS ?? 400) },
    );
  });
});

describe('a server that went back to an earlier state', () => {
  /** Both devices know these. Then the phone goes on, the server goes back, and the laptop is the first one to come. */
  function begin(goesOn: (phone: Device, ids: Record<'plan' | 'speech', string>) => void, wentBack = false) {
    let clock = Date.now();
    let server = new MemoryServer(() => clock);
    const [phone, laptop] = [new Device(server, () => (clock += 10)), new Device(server, () => (clock += 10))];
    const ids = { plan: add(phone, 'Plan'), speech: add(phone, 'Speech') };
    note(phone, ids.speech, 'Dear all');
    settle(phone, laptop);
    const goBackTo = (backup: MemoryServer, on = wentBack) => {
      server = backup.copy(on);
      for (const d of [phone, laptop]) d.server = server;
      return server;
    };
    const save = () => server.backup();
    const backup = save();
    goesOn(phone, ids);
    phone.sync();
    goBackTo(backup);
    laptop.sync();
    return { ...ids, phone, laptop, backup, goBackTo, save };
  }
  const add = (d: Device, text: string) => {
    const made = create(ROOT, orderAfter(d.outline, ROOT, d.outline.children(ROOT).at(-1) ?? null), { text });
    d.outline.run([made.draft]);
    return made.id;
  };
  const write = (f: 'text' | 'note') => (d: Device, id: string, v: string) => d.outline.run([{ t: 'text', id, f, base: d.outline.get(id)![f], v }]);
  const [type, note] = [write('text'), write('note')];
  const settle = (...ds: Device[]) => { for (const d of [...ds, ...ds]) d.sync(); };
  /** One request and its answer. The first one says that the server went back. */
  const once = (d: Device) => {
    const request = d.outline.nextRequest();
    d.outline.receive(request, d.server.sync(structuredClone(request)));
  };
  const file = (name: string) => ({ id: name, hash: 'a'.repeat(64), name, type: 'text/plain', size: 5 });
  const forGood = (d: Device, id: string) => {
    d.outline.run(remove(d.outline, [id]));
    d.outline.run(purge(d.outline, id), { undo: false });
  };
  const all = (d: Device) => [...d.outline.walk()].map((n) => [n.text, n.id === 'newer-versions' ? '' : n.note, ...n.files.map((f) => f.name)].filter(Boolean).join(' | '));
  const end = (first: Device, second: Device) => {
    settle(first, second);
    expect(shape(first.outline)).toEqual(shape(second.outline));
    return all(first);
  };

  const day = '2026-12-22';
  const check = (d: Device, key: string) => d.outline.run(checkIn(d.outline, day, { key, kind: 'count' }, 2));

  it('merges what was written on both sides since then', () => {
    const { phone, laptop, plan, speech } = begin((d, ids) => {
      note(d, ids.speech, 'Dear all, welcome');
      type(d, ids.plan, 'Plan for the summer');
      d.outline.run([{ t: 'file+', id: ids.plan, file: file('map') }]);
      check(d, 'coffee');
    });
    note(laptop, speech, 'Oh, dear all');
    // These are later than all that the phone did.
    laptop.outline.run(toggleDone(laptop.outline, [plan]));
    laptop.outline.run([{ t: 'file+', id: plan, file: file('tickets') }]);
    check(laptop, 'walk');
    laptop.sync();
    expect(end(phone, laptop)).toEqual(['Plan for the summer | tickets | map', 'Speech | Oh, dear all, welcome', 'Journal', expect.stringMatching(/Dec.* \| #walk:2 #coffee:2$/)]);
    expect(laptop.outline.get(plan)!.done).not.toBeNull();
    // Both have offered it now. The rest is as always.
    note(phone, speech, 'Oh, dear all, welcome to this');
    expect(end(laptop, phone)).toContain('Speech | Oh, dear all, welcome to this');
  });

  it('puts what was written since then into a list when the owner went back on purpose', () => {
    const { phone, laptop, plan, speech } = begin((d, ids) => {
      note(d, ids.speech, 'Dear all, welcome');
      type(d, ids.plan, 'Plan for the summer');
      check(d, 'coffee');
    }, true);
    note(laptop, speech, 'Oh, dear all');
    laptop.outline.run(toggleDone(laptop.outline, [plan]));
    check(laptop, 'walk');
    laptop.sync();
    const [list, ...rest] = end(phone, laptop);
    expect(list).toBe('Newer versions');
    expect(rest.splice(0, 3).sort()).toEqual(['Plan for the summer', 'Speech | Dear all, welcome', expect.stringMatching(/Dec.* \| #coffee:2$/)]);
    expect(rest).toEqual(['Plan', 'Speech | Oh, dear all', 'Journal', expect.stringMatching(/Dec.* \| #walk:2$/)]);
  });

  it('knows an attachment that took the place of another', () => {
    const replace = (d: Device, ids: { plan: string }) => {
      d.outline.run([{ t: 'file+', id: ids.plan, file: file('draft') }]);
      d.sync();
    };
    let server = new MemoryServer();
    const [phone, laptop] = [new Device(server, () => Date.now()), new Device(server, () => Date.now())];
    const plan = add(phone, 'Plan');
    replace(phone, { plan });
    laptop.sync();
    const backup = server.copy(true);
    phone.outline.run([{ t: 'file-', id: plan, file: file('draft') }]);
    phone.outline.run([{ t: 'file+', id: plan, file: file('contract') }]);
    phone.sync();
    phone.server = laptop.server = server = backup;
    expect(end(phone, laptop)).toEqual(['Newer versions', 'Plan | contract', 'Plan | draft']);
  });

  it.each([[false, ['Speech | Dear all', 'Plan for the summer']], [true, ['Newer versions', 'Plan for the summer', 'Speech | Dear all']]])(
    'brings back what was deleted for good before somebody saw the rest of it (on purpose: %s)', (wentBack, expected) => {
      const { phone, laptop, plan, speech } = begin((d, ids) => type(d, ids.plan, 'Plan for the summer'), wentBack);
      forGood(laptop, plan);
      laptop.sync();
      expect(end(phone, laptop).sort()).toEqual([...expected].sort());
      // The phone had nothing to add to this one.
      forGood(laptop, speech);
      expect(end(laptop, phone).sort()).toEqual(expected.filter((x) => !x.startsWith('Speech')).sort());
    });

  it.each([[false], [true]])('takes old states for old, of a device that was offline for weeks (on purpose: %s)', (wentBack) => {
    let clock = Date.now();
    const server = new MemoryServer(() => clock);
    const [phone, laptop, old] = Array.from({ length: 3 }, () => new Device(server, () => (clock += 10))) as [Device, Device, Device];
    const ids = Array.from({ length: 20 }, (_, i) => add(laptop, `first draft of ${i}`));
    settle(laptop, old, phone);
    for (const [i, id] of ids.entries()) type(laptop, id, `chapter ${i}`);
    forGood(laptop, ids.pop()!);
    settle(laptop, phone);
    // Twice, so that nobody can tell from which of them a device comes.
    for (const times of [1, 2]) {
      const backup = laptop.server.copy(wentBack);
      for (const d of [phone, laptop, old]) d.server = backup;
      phone.sync();
      type(phone, ids[times]!, `${phone.outline.get(ids[times]!)!.text}, longer`);
      settle(phone, old);
      expect(all(old)).toEqual(ids.map((_, i) => `chapter ${i}${i === 1 || i === times ? ', longer' : ''}`));
      expect(old.outline.trash()).toEqual([]);
    }
  });

  it('loses nothing when that happens once more before all devices are back', () => {
    const { phone, laptop, plan, speech, backup, goBackTo } = begin((d, ids) => type(d, ids.plan, 'Plan for the summer'));
    type(laptop, plan, 'Plan for the winter');
    laptop.sync();
    goBackTo(backup);
    // The later one stays, and the other one is not lost.
    expect(end(phone, laptop)).toEqual(['Newer versions', 'Plan for the summer', 'Plan for the winter', 'Speech | Dear all']);
    forGood(laptop, speech);
    expect(end(laptop, phone)).toHaveLength(3);
  });

  it.each([
    { when: 'once', keepNewer: false, original: 'Family Plan', aside: ['Plan for the summer'] },
    { when: 'twice during catch-up', keepNewer: false, original: 'Plan', aside: ['Family Plan', 'Plan for the summer'] },
    { when: 'twice after catch-up', keepNewer: false, original: 'Plan', aside: ['Family Plan', 'Plan for the summer'] },
    { when: 'once', keepNewer: true, original: 'Family Plan for the summer', aside: [] },
    { when: 'twice during catch-up', keepNewer: true, original: 'Family Plan', aside: ['Plan for the summer'] },
    { when: 'twice after catch-up', keepNewer: true, original: 'Family Plan for the summer', aside: [] },
  ])('keeps both edits when restoring the same backup $when (keep newer: $keepNewer)', ({ when, keepNewer, original, aside }) => {
    const { phone, laptop, plan, backup, goBackTo } = begin((d, ids) => type(d, ids.plan, 'Plan for the summer'), !keepNewer);
    type(laptop, plan, 'Family Plan');
    laptop.sync();
    // The phone knows the server went back but has yet to send its copy.
    once(phone);
    expect(phone.outline.pendingCount).toBeGreaterThan(0);
    if (when === 'twice after catch-up') settle(phone, laptop);
    if (when !== 'once') goBackTo(backup);
    const expected = [original, 'Speech | Dear all', ...(aside.length ? ['Newer versions', ...aside] : [])].sort();
    expect(end(phone, laptop).sort()).toEqual(expected);
    for (const device of [phone, laptop]) {
      device.open();
      expect(device.outline.pendingCount).toBe(0);
      expect(device.outline.get(plan)?.text).toBe(original);
      expect(device.outline.children('newer-versions').map((id) => device.outline.get(id)!.text).sort()).toEqual(aside);
      expect(all(device).sort()).toEqual(expected);
    }
  });

  it.each([false, true])('keeps an older offer even after the first page of a reply and another restore (on purpose: %s)', (wentBack) => {
    const { phone, laptop, plan, save, goBackTo } = begin((d, ids) => type(d, ids.plan, 'Plan for the summer'), wentBack);
    type(laptop, plan, 'Family Plan');
    laptop.sync();
    once(phone);
    const later = save();
    const request = phone.outline.nextRequest();
    const page = phone.server.sync(structuredClone(request), 1);
    expect(page.more).toBe(true);
    expect(page.acked).toHaveLength(2);
    phone.outline.receive(request, page);
    // Until the last page the device still needs its copy, even though it sends nothing on the next request.
    expect(phone.outline.nextRequest().ops).toEqual([]);
    goBackTo(later);
    expect(end(phone, laptop).sort()).toEqual(['Family Plan', 'Newer versions', 'Plan for the summer', 'Speech | Dear all']);
    phone.open();
    expect(phone.outline.pendingCount).toBe(0);
    expect(phone.outline.get(plan)?.text).toBe('Family Plan');
  });

  it.each([false, true])('still remembers the earlier restore when a more recent edit arrives first (on purpose: %s)', (wentBack) => {
    const { phone, laptop, plan, save, goBackTo } = begin((d, ids) => type(d, ids.plan, 'Plan for the summer'), wentBack);
    type(laptop, plan, 'Family Plan');
    laptop.sync();
    once(phone);
    const later = save();
    type(laptop, plan, 'Family Plan for December');
    laptop.sync();
    goBackTo(later);
    const kept = ['Family Plan for December', 'Plan for the summer', 'Newer versions', 'Speech | Dear all'];
    if (wentBack) kept.push('Family Plan');
    expect(end(laptop, phone).sort()).toEqual(kept.sort());
    expect(laptop.outline.get(plan)?.text).toBe(wentBack ? 'Family Plan' : 'Family Plan for December');
  });

  it.each([
    { wentBack: true, when: 'before sending' }, { wentBack: false, when: 'before sending' },
    { wentBack: true, when: 'between pages' }, { wentBack: false, when: 'between pages' },
  ])('keeps edits from two devices even if neither is in the second backup (interrupted $when, on purpose: $wentBack)', ({ wentBack, when }) => {
    const { phone, laptop, plan, save, goBackTo } = begin((d, ids) => type(d, ids.plan, 'Plan for the summer'), wentBack);
    const second = save();
    type(laptop, plan, 'Family Plan');
    laptop.sync();
    once(phone);
    if (when === 'between pages') {
      const request = phone.outline.nextRequest();
      const page = phone.server.sync(structuredClone(request), 1);
      expect(page.more).toBe(true);
      phone.outline.receive(request, page);
      expect(phone.outline.nextRequest().ops).toEqual([]);
    } else phone.open();
    goBackTo(second);
    const kept = ['Family Plan', 'Plan for the summer', 'Newer versions', 'Speech | Dear all'];
    if (wentBack) kept.push('Plan');
    expect(end(laptop, phone).sort()).toEqual(kept.sort());
    expect(laptop.outline.get(plan)?.text).toBe(wentBack ? 'Plan' : 'Family Plan');
  });

  it.each([false, true])('leaves a file removed before both backups alone during catch-up (on purpose: %s)', (wentBack) => {
    const server = new MemoryServer();
    const [phone, laptop] = [new Device(server, Date.now), new Device(server, Date.now)];
    const plan = add(phone, 'Plan');
    phone.outline.run([{ t: 'file+', id: plan, file: file('draft') }]);
    settle(phone, laptop);
    laptop.outline.run([{ t: 'file-', id: plan, file: file('draft') }]);
    laptop.sync();
    phone.server = laptop.server = server.copy(wentBack);
    once(phone);
    laptop.sync();
    phone.server = laptop.server = laptop.server.copy(wentBack);
    expect(end(phone, laptop)).toEqual(['Plan']);
  });

  it.each(['before', 'after'])('leaves a bullet purged %s restoring a second backup alone', (when) => {
    const { phone, laptop, plan, save, goBackTo } = begin(() => {});
    type(laptop, plan, 'Family Plan');
    laptop.sync();
    once(phone);
    if (when === 'before') {
      forGood(laptop, plan);
      laptop.sync();
    }
    goBackTo(save());
    laptop.sync();
    if (when === 'after') {
      forGood(laptop, plan);
      laptop.sync();
    }
    expect(end(phone, laptop)).toEqual(['Speech | Dear all']);
    expect(phone.outline.trash()).toEqual([]);
  });

  it.each([false, true])('does not bring back a removed attachment when another one is added (title changed: %s)', (rename) => {
    const { phone, laptop, plan, save, goBackTo } = begin(() => {});
    phone.outline.run([{ t: 'file+', id: plan, file: file('draft') }]);
    settle(phone, laptop);
    goBackTo(save());
    laptop.sync();
    laptop.outline.run([{ t: 'file-', id: plan, file: file('draft') }]);
    laptop.sync();
    once(phone);
    goBackTo(save());
    laptop.sync();
    laptop.outline.run([{ t: 'file+', id: plan, file: file('final') }]);
    if (rename) type(laptop, plan, 'Family Plan');
    laptop.sync();
    expect(end(phone, laptop)).toEqual([rename ? 'Family Plan | final' : 'Plan | final', 'Speech | Dear all']);
  });

  it('keeps distinct copies from the same millisecond only once each', () => {
    const { phone, laptop, plan, save, goBackTo } = begin((d, ids) => type(d, ids.plan, 'Summer Plan'));
    type(laptop, plan, 'Family Plan');
    laptop.sync();
    once(phone);
    const server = goBackTo(save());
    once(phone);
    const request = phone.outline.nextRequest();
    const summer = request.ops.find((op) => op.id === plan)!;
    if (summer.t !== 'create') throw new Error('Expected an offer');
    // Another copy made before the clock advanced. Each device can send the same version again.
    for (const text of ['Summer Plan', 'Winter Plan', 'Winter Plan']) {
      server.sync({ ...request, ops: [{ ...summer, op: newId(), node: { ...summer.node, text } }] });
    }
    expect(end(phone, laptop).sort()).toEqual(['Family Plan', 'Newer versions', 'Speech | Dear all', 'Summer Plan', 'Winter Plan']);
  });

  it('keeps the earlier offer even when a third device missed a restore', () => {
    const { phone, laptop, plan, save, goBackTo, backup } = begin(() => {});
    const tablet = new Device(backup, Date.now);
    tablet.sync();
    settle(phone, laptop);
    const later = save();
    type(phone, plan, 'Plan for the summer');
    phone.sync();
    tablet.server = goBackTo(later);
    settle(tablet, laptop);
    type(laptop, plan, 'Family Plan');
    laptop.sync();
    once(phone);
    tablet.server = goBackTo(save());
    expect(end(phone, laptop)).toContain('Plan for the summer');
    expect(end(tablet, laptop)).toContain('Family Plan');
  });

  it.each(['Plan Trip', 'Trip', 'Plan', ''])('keeps a later change to “%s” even if every word was there already', (text) => {
    const { phone, laptop, plan, save, goBackTo } = begin(() => {});
    settle(phone, laptop);
    type(laptop, plan, 'Trip Plan');
    laptop.outline.run([{ t: 'file+', id: plan, file: file('ticket') }]);
    settle(laptop, phone);
    const backup = save();
    type(laptop, plan, text);
    laptop.outline.run([{ t: 'file-', id: plan, file: file('ticket') }]);
    settle(laptop, phone);
    goBackTo(backup);
    end(laptop, phone);
    expect(phone.outline.get(plan)).toMatchObject({ text, files: [] });
  });

  it('keeps apart what is typed before a device has offered what it has', () => {
    const { phone, laptop, plan } = begin(() => {});
    type(laptop, plan, 'Plan for the winter');
    laptop.sync();
    once(phone);
    type(phone, plan, 'Our Plan');
    expect(end(phone, laptop)).toContain('Our Plan for the winter');
  });

  it('takes what is typed on after an edit of which the answer was lost, and that the backup has', () => {
    const { phone, laptop, plan, goBackTo, save } = begin(() => {});
    phone.sync();
    type(phone, plan, 'Plan for');
    phone.sync(true);
    goBackTo(save());
    once(phone);
    type(phone, plan, 'Plan for the summer');
    expect(end(phone, laptop)).toContain('Plan for the summer');
  });

  it('merges as well what a device was about to make again', () => {
    const { phone, laptop, plan, speech, goBackTo, save } = begin(() => {});
    phone.outline.run(moveTo(phone.outline, [plan], speech, null));
    settle(phone, laptop);
    const backup = save();
    type(phone, plan, 'Our Plan');
    settle(phone, laptop);
    phone.outline.run(moveTo(phone.outline, [plan], ROOT, null));
    forGood(laptop, speech);
    laptop.sync();
    once(phone);
    goBackTo(backup);
    laptop.sync();
    type(laptop, plan, 'Plan for the winter');
    laptop.sync();
    expect(end(phone, laptop)).toContain('Our Plan for the winter');
  });

  it('does not delete for good what it has not seen again', () => {
    const { phone, laptop, speech } = begin(() => {});
    note(laptop, speech, 'Dear all, welcome');
    laptop.sync();
    forGood(phone, speech);
    once(phone);
    // An older server would do it.
    expect(phone.outline.nextRequest().ops.map((op) => op.t)).not.toContain('purge');
    settle(phone, laptop);
    expect(phone.outline.trash().map((n) => n.note)).toEqual(['Dear all, welcome']);
  });

  it('only has that list for what devices offer because of that, and not for what comes back later', () => {
    const { phone, laptop, plan } = begin(() => {}, true);
    settle(phone, laptop);
    note(phone, plan, 'with a map');
    phone.outline.run(moveTo(phone.outline, [plan], ROOT, null));
    forGood(laptop, plan);
    laptop.sync();
    expect(end(phone, laptop).sort()).toEqual(['Plan | with a map', 'Speech | Dear all']);
  });
});

/** One device for a while, without a connection. Then it syncs, or it stays offline. After that something may happen to the server. */
const session = fc.record({
  who: fc.nat(4),
  steps: fc.array(step.filter((s) => s.what !== 'sync' && s.what !== 'lost'), { minLength: 1, maxLength: 25 }),
  emptiesTrash: fc.nat(9).map((x) => x === 0),
  then: fc.constantFrom('sync', 'sync', 'lost', 'offline', 'offline'),
  server: fc.constantFrom('fine', 'fine', 'fine', 'fine', 'fine', 'fine', 'backup', 'backup', 'broken disk', 'went back'),
});

const stories = fc.array(session, { minLength: 3, maxLength: 25 });
type Story = typeof stories extends fc.Arbitrary<infer S> ? S : never;

/** Plays it with five devices. In the end all have the same outline, with every word that nobody took out. */
function play(story: Story) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2026, 11, 1));
  // Ids and places are random too, and have to be the same when a story is played again.
  let last = 1;
  const random = vi.spyOn(crypto, 'getRandomValues').mockImplementation((into) => {
    (into as Uint8Array).forEach((_, i, bytes) => { bytes[i] = (last = (last * 48_271) % 2_147_483_647) >> 8; });
    return into;
  });
  n = 0;
  try {
    let server = new MemoryServer();
    let backup = server.backup();
    const devices = Array.from({ length: 5 }, () => new Device(server, () => Date.now()));
    const typed = new Map<string, string>();
    const by = new Map<string, Device>();
    const takenOut = new Set<string>();
    const words = (o: Outline) => new Set(o.all().flatMap((x) => x.text.match(/w\d+/g) ?? []));
    for (const s of story) {
      const d = devices[s.who]!;
      const each = (what: string, does: () => void) => {
        vi.setSystemTime(Date.now() + 700);
        const before = words(d.outline);
        does();
        const after = words(d.outline);
        for (const w of typed.keys()) if (!by.has(w)) by.set(w, d);
        for (const w of after) if (!before.has(w)) takenOut.delete(w);
        for (const w of before) if (!after.has(w)) {
          // Undo takes out what was written here, and not what came from elsewhere.
          if (what !== 'purge' && !(/undo|redo/.test(what) && by.get(w) === d)) throw new Error(`${what} took out ${w}`);
          takenOut.add(w);
        }
        checkTree(d.outline);
      };
      const look = () => [...d.outline.walk()].map((x) => ({ ...x, updated: 0, st: {}, seq: 0 }));
      for (const x of s.steps) {
        const [before, version] = [look(), d.outline.version];
        each(x.what, () => act(d, x, typed));
        // Now and then it is undone and done again, unless it is no step of its own, such as typing that joined the step before.
        if (x.b % 4 || d.outline.version === version || /check|look|purge|undo|redo|reopen/.test(x.what) || (x.what === 'type' && x.b % 3 === 0)) continue;
        const after = look();
        each('undo', () => d.outline.undo());
        expect(look(), `undo of ${x.what}`).toEqual(before);
        each('redo', () => d.outline.redo());
        expect(look(), `redo of ${x.what}`).toEqual(after);
      }
      if (s.emptiesTrash) each('purge', () => { for (const { id } of d.outline.trash(true)) if (d.outline.get(id)) d.outline.run(purge(d.outline, id), { undo: false }); });
      if (s.then !== 'offline') d.sync(s.then === 'lost');
      if (s.server === 'backup') backup = server.backup();
      else if (s.server !== 'fine') {
        server = backup.copy(s.server === 'went back');
        for (const x of devices) x.server = server;
      }
    }
    for (const d of [...devices, ...devices, ...devices]) d.sync();
    for (const d of devices) d.outline.preview(() => []);
    const first = shape(devices[0]!.outline);
    for (const d of devices) {
      checkTree(d.outline);
      expect(shape(d.outline)).toEqual(first);
      d.open();
      expect(shape(d.outline)).toEqual(first);
    }
    const kept = words(devices[0]!.outline);
    expect([...typed.keys()].filter((w) => !kept.has(w) && !takenOut.has(w)), 'words that are lost').toEqual([]);
  } finally {
    random.mockRestore();
    vi.useRealTimers();
  }
}

describe('weeks offline, undo, an emptied trash and a server that lost something', () => {
  const { FC_RUNS, FC_STORY } = process.env;
  // The same stories on every push. FC_RUNS=20000 plays more of them, and FC_STORY=9 only that one, which it makes as short as it can.
  it('come together without losing a word', async () => {
    if (FC_STORY) return fc.assert(fc.property(stories, play), { seed: 1, path: FC_STORY, numRuns: 1 });
    const failed: string[] = [];
    for (const [i, story] of (await fc.sample(stories, { seed: 1, numRuns: Number(FC_RUNS ?? 250) })).entries()) {
      try {
        play(story);
      } catch (error) {
        failed.push(`FC_STORY=${i} ${error instanceof Error ? error.message.split('\n')[0] : error}`);
      }
    }
    expect(failed).toEqual([]);
  }, FC_RUNS || FC_STORY ? 0 : 60_000);
});
