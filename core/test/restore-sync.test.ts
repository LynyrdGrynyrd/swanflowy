import { describe, expect, it } from 'vitest';
import {
  blankNode, fromCopy, INBOX, JOURNAL, lineId, openList, Outline, purge, readOp, remove, restore, ROOT, toCopy, type Node,
} from '../src/index.ts';
import { MemoryServer, settle } from './memory-server.ts';

const file = { id: 'map', type: 'image/png', name: 'map.png', size: 30, hash: 'a'.repeat(64) };
const row = (id: string, parent = ROOT, init: Partial<Node> = {}) => blankNode(id, parent, 'a0', { text: id, ...init });
const zip = (...nodes: Node[]) => JSON.stringify({ app: 'swanflowy', copy: 1, nodes });
const trip = row('trip');
const train = row('train', trip.id, { note: 'At nine', files: [file] });
const day = '2026-12-24';
const today = row(day, JOURNAL, { note: 'A walk', files: [file] });
const hidden = { ...trip, deleted: 10 };

function read(server: MemoryServer) {
  const o = new Outline();
  settle(o, server);
  return o;
}

function restart(o: Outline) {
  const again = new Outline();
  again.load(structuredClone(o.snapshot()));
  again.adopt(() => true);
  return again;
}

function removeForever(o: Outline, id: string, server: MemoryServer) {
  o.run(remove(o, [id]));
  o.run(purge(o, id), { undo: false });
  settle(o, server);
  expect(o.isPurged(id)).toBe(true);
}

describe('bringing a ZIP to a server', () => {
  it('keeps a preview until the ZIP is saved and leaves shared days out of Undo', async () => {
    const o = new Outline();
    o.preview(() => openList(o, day));
    const { drafts } = fromCopy(o, zip(today, row(JOURNAL)));
    await expect(o.runImport(drafts, async (entries) => {
      expect([...entries].map((p) => p.op.t)).toEqual(['restore', 'restore']);
      throw new Error('No space');
    })).rejects.toThrow('No space');
    expect(o.isPreview(day)).toBe(true);
    expect(o.pendingCount).toBe(0);
    expect(await o.runImport(drafts, async (entries) => {
      expect([...entries]).toHaveLength(2);
      return 'shared';
    })).toBe(false);
    o.preview(() => []);
    expect(o.get(day)).toMatchObject({ note: today.note, files: [file] });
    expect(o.undo()).toBeUndefined();
    expect(restart(o).get(day)).toEqual(o.get(day));
  });

  it('clears the saved operation even when the same bullet arrives during commit', async () => {
    const server = new MemoryServer();
    const o = new Outline();
    const { drafts } = fromCopy(o, zip(trip));
    expect(await o.runImport(drafts, async (entries) => {
      expect([...entries]).toHaveLength(1);
      server.put({ ...trip, text: 'Earlier copy' });
      settle(o, server);
      return 'shared';
    })).toBe(false);
    expect(o.pendingCount).toBe(1);
    expect(o.undo()).toBeUndefined();
    settle(o, server);
    expect(o.pendingCount).toBe(0);
    expect(o.get(trip.id)?.text).toBe('Earlier copy');
  });

  it('keeps the whole deleted branch together across a lost reply, restart and one-row pages', () => {
    const server = new MemoryServer();
    const writer = new Outline();
    const plan = fromCopy(writer, zip(row('seat', 'train'), train, hidden));
    expect(plan).toMatchObject({ bullets: 3, inTrash: 3, blocked: 0, damaged: 0 });
    expect(writer.size).toBe(0);
    writer.run(plan.drafts);
    expect(writer.undo()).toBeUndefined();
    server.sync(writer.nextRequest(1)); // Lost the first reply.
    const phone = restart(writer);
    for (let n = 0; n < 5 && phone.pendingCount; n++) {
      const request = phone.nextRequest(2);
      for (const op of request.ops) {
        expect(op.t).toBe('restore');
        expect(readOp(op)).toEqual(op);
      }
      phone.receive(request, server.sync(request, 1));
      expect(phone.children(ROOT)).toEqual([]);
      expect(server.get('trip')?.deleted).toBe(10);
    }
    expect(phone.pendingCount).toBe(0);
    expect(server.seq).toBe(3);
    const reader = read(server);
    expect(reader.trash().map((n) => n.id)).toEqual(['trip']);
    expect(reader.isDeleted('seat')).toBe(true);
    expect(reader.get('train')).toMatchObject({ note: 'At nine', files: [file], deleted: null });
    expect(fromCopy(reader, toCopy(phone)).drafts).toEqual([]);
    reader.run(restore(reader, 'trip'));
    settle(reader, server);
    settle(phone, server);
    expect([...phone.walk()].map((n) => n.id)).toEqual(['trip', 'train', 'seat']);
    expect(phone.trash()).toEqual([]);
  });

  it('counts a child of an existing deleted ancestor even when the ZIP shows it live', () => {
    const server = new MemoryServer();
    server.put(hidden);
    server.put(row('travel', 'trip'));
    const phone = read(server);
    const plan = fromCopy(phone, zip(trip, row('travel', 'trip'), row('times', 'travel')));
    expect(plan).toMatchObject({ bullets: 1, inTrash: 1 });
    phone.run(plan.drafts);
    expect(phone.undo()).toBeUndefined();
    settle(phone, server);
    expect(read(server).isDeleted('times')).toBe(true);
    expect(server.get('times')?.deleted).toBeNull();
    expect(server.get('trip')?.deleted).toBe(10);
  });

  it('puts an ordinary list deleted for good back under a new ID, still in Trash, only once', () => {
    const server = new MemoryServer();
    server.put(trip);
    server.put(train);
    const o = read(server);
    removeForever(o, 'trip', server);
    const copy = zip(train, hidden);
    const plan = fromCopy(o, copy);
    expect(plan).toMatchObject({ bullets: 2, inTrash: 2, blocked: 0 });
    o.run(plan.drafts);
    settle(o, server);
    const reader = read(server);
    expect(reader.isPurged('trip')).toBe(true);
    expect(reader.isPurged('train')).toBe(true);
    expect(reader.children(ROOT)).toEqual([]);
    expect(reader.trash()).toMatchObject([{ text: 'trip', deleted: 10 }]);
    const restored = reader.trash()[0]!.id;
    expect([...reader.walk(restored)]).toMatchObject([{ text: 'train', files: [file] }]);
    expect(fromCopy(reader, copy).drafts).toEqual([]);
  });

  it('respects a deletion on a second device that the restoring device has not seen', () => {
    const server = new MemoryServer();
    server.put(trip);
    const laptop = read(server);
    const phone = read(server);
    phone.run(remove(phone, ['trip']));
    settle(phone, server);
    const deleted = server.get('trip')!;
    laptop.run(fromCopy(laptop, zip(trip, train)).drafts);
    expect(laptop.isDeleted('train')).toBe(false);
    settle(laptop, server);
    expect(server.get('trip')).toEqual(deleted);
    for (const o of [laptop, restart(laptop), read(server)]) {
      expect(o.children(ROOT)).toEqual([]);
      expect(o.children('trip')).toEqual(['train']);
      expect(o.isDeleted('train')).toBe(true);
    }
  });

  it('still honors a real edit in a list deleted elsewhere', () => {
    const server = new MemoryServer();
    server.put(hidden);
    const laptop = new Outline();
    laptop.run(fromCopy(laptop, zip(trip, train)).drafts);
    laptop.run([{ t: 'text', id: 'train', f: 'text', base: 'train', v: 'Last train' }]);
    settle(laptop, server);
    const o = read(server);
    expect(o.isDeleted('train')).toBe(false);
    expect(o.get('train')?.text).toBe('Last train');
  });

  it('waits for a refused parent before sending its children, mirrors and later writing', () => {
    const server = new MemoryServer();
    const o = new Outline();
    o.run(fromCopy(o, zip(row('also', ROOT, { mirrorOf: 'train' }), train, trip)).drafts);
    o.run([{ t: 'text', id: 'train', f: 'text', base: 'train', v: 'Last train' }]);
    server.accepts = (op) => op.id !== 'trip';
    const first = o.nextRequest();
    expect(first.ops.map((op) => op.id)).toEqual(['trip', 'train', 'also']);
    o.receive(first, server.sync(first));
    expect(server.seq).toBe(0);
    expect(o.nextRequest().ops).toEqual([]);
    server.accepts = () => true;
    const phone = restart(o);
    settle(phone, server);
    expect(read(server).content('also')).toMatchObject({ text: 'Last train', files: [file] });
  });

  it('orders a mirror after its original but never exposes a hidden original on Home', () => {
    const server = new MemoryServer();
    const o = new Outline();
    const mirror = row('also', ROOT, { mirrorOf: 'train', text: '' });
    const inside = row('inside', 'trip', { mirrorOf: 'train', text: '' });
    const plan = fromCopy(o, zip(mirror, inside, train, hidden));
    expect(plan).toMatchObject({ bullets: 4, inTrash: 4 });
    o.run(plan.drafts);
    expect(o.children(ROOT)).toEqual([]);
    settle(o, server);
    const phone = read(server);
    expect(phone.children(ROOT)).toEqual([]);
    expect(phone.isDeleted('also')).toBe(true);
    expect(phone.get('inside')?.deleted).toBeNull();
    phone.run(restore(phone, 'trip'));
    settle(phone, server);
    expect(read(server).mirrorsOf('train')).toEqual(['inside']);
  });
});

describe('days, lists and log entries with fixed IDs', () => {
  it('treats a preview of a day as a placeholder and never sends an ordinary create', () => {
    const o = new Outline();
    o.preview(() => openList(o, day));
    const plan = fromCopy(o, zip(today, row(JOURNAL, ROOT, { deleted: 12 })));
    expect(plan).toMatchObject({ bullets: 2, inTrash: 2 });
    o.run(plan.drafts);
    o.preview(() => []);
    expect(o.isDeleted(day)).toBe(true);
    expect(o.nextRequest().ops.map((op) => op.t)).toEqual(['restore', 'restore']);
    const server = new MemoryServer();
    settle(o, server);
    expect(read(server).get(day)).toMatchObject({ note: 'A walk', files: [file] });
    expect(server.get(JOURNAL)?.deleted).toBe(12);
  });

  it('fills missing parts of an empty day without changing what another device has added', () => {
    const server = new MemoryServer();
    server.put(row(JOURNAL));
    server.put(row(day, JOURNAL));
    const first = read(server);
    const second = read(server);
    const plan = fromCopy(first, zip(row(JOURNAL), today));
    expect(plan.drafts).toMatchObject([{ t: 'restore', id: day, fill: true }]);
    first.run(plan.drafts);
    expect(first.get(day)).toMatchObject({ note: today.note, files: [file] });
    second.run([{ t: 'text', id: day, f: 'note', base: '', v: 'A run' }, { t: 'file+', id: day, file: { ...file, name: 'route.png' } }]);
    settle(second, server);
    const before = server.get(day);
    settle(first, server);
    expect(first.get(day)).toEqual(before);
    expect(server.get(day)).toEqual(before);
  });

  it('does not fill a day when the journal has since gone to Trash', () => {
    const server = new MemoryServer();
    server.put(row(JOURNAL));
    server.put(row(day, JOURNAL));
    const first = read(server);
    const second = read(server);
    first.run(fromCopy(first, zip(today)).drafts);
    second.run(remove(second, [JOURNAL]));
    settle(second, server);
    settle(first, server);
    expect(first.isDeleted(day)).toBe(true);
    expect(first.get(day)).toMatchObject({ note: '', files: [] });
    expect(fromCopy(first, zip(today)).drafts).toEqual([]);
  });

  it('leaves a day unseen on this device alone when the server already has one', () => {
    const server = new MemoryServer();
    server.put(row(JOURNAL));
    server.put(row(day, JOURNAL));
    const before = server.get(day);
    const phone = new Outline();
    phone.run(fromCopy(phone, zip(today, row(JOURNAL))).drafts);
    settle(phone, server);
    expect(server.get(day)).toEqual(before);
    expect(phone.get(day)).toEqual(before);
  });

  it('does not bring back a known purged list, its children or a mirror of a child', () => {
    const server = new MemoryServer();
    server.put(row(INBOX));
    const phone = read(server);
    removeForever(phone, INBOX, server);
    const plan = fromCopy(phone, zip(row('also', ROOT, { mirrorOf: 'milk' }), row('milk', INBOX), row(INBOX), trip));
    expect(plan.drafts.map((d) => d.id)).toEqual(['trip']);
    expect(plan.blocked).toBe(3);
    phone.run(plan.drafts);
    settle(phone, server);
    expect(read(server).children(ROOT)).toEqual(['trip']);
  });

  it.each([false, true])('only fills the exact purged log entry the reader saw (purged again: %s)', (repeat) => {
    const server = new MemoryServer();
    const line = row(lineId('log', day), 'log');
    server.put(row('log'));
    server.put(line);
    const o = read(server);
    removeForever(o, line.id, server);
    const plan = fromCopy(o, zip(line));
    expect(plan.drafts).toMatchObject([{ t: 'restore', id: line.id, purgedAt: server.get(line.id)!.updated }]);
    o.run(plan.drafts);
    if (repeat) {
      const other = read(server);
      other.run([{ t: 'create', id: line.id, node: line }]);
      settle(other, server);
      removeForever(other, line.id, server);
    }
    settle(o, server);
    expect(read(server).isPurged(line.id)).toBe(repeat);
    if (!repeat) expect(o.get(line.id)?.text).toBe(line.text);
  });
});

describe('a parent that disappeared while this device was offline', () => {
  function offline() {
    const server = new MemoryServer();
    server.put(row('plans'));
    server.put({ ...trip, parent: 'plans' });
    const laptop = read(server);
    // New rows make the purge arrive on a later page than the acknowledgement.
    server.put(row('other'));
    removeForever(read(server), 'trip', server);
    laptop.run(fromCopy(laptop, zip(trip, train, row('othertrain', 'trip'))).drafts);
    return { laptop, server };
  }

  it('leaves missing rows in the ZIP without recreating them as ordinary edits', () => {
    const { laptop, server } = offline();
    const before = server.seq;
    settle(laptop, server);
    expect(server.seq).toBe(before);
    expect(laptop.isPurged('trip')).toBe(true);
    expect(laptop.get('train')).toBeUndefined();
    expect(server.get('othertrain')).toBeUndefined();
  });

  it('keeps words typed in another tab while the restore confirmation is still in transit', () => {
    const { laptop, server } = offline();
    const tab = new Outline();
    tab.load(structuredClone(laptop.snapshot()));
    tab.run([{ t: 'text', id: 'train', f: 'text', base: 'train', v: 'Morning train' }]);
    expect(tab.nextRequest().ops).toEqual([]);
    const sent = laptop.nextRequest();
    const response = server.sync(sent);
    laptop.receive(sent, response);
    tab.noteConfirmedElsewhere(response.acked);
    // Even after the other tab confirms, this one needs to find out what reached the server.
    const pull = tab.nextRequest();
    expect(pull.ops).toEqual([]);
    tab.receive(pull, server.sync(pull), tab.confirmedSoFar());
    settle(tab, server);
    settle(laptop, server);
    expect(laptop.get('train')).toMatchObject({ parent: 'plans', text: 'Morning train', files: [file] });
    expect(laptop.isPurged('trip')).toBe(true);
    expect(laptop.get('othertrain')).toBeUndefined();
  });

  it.each(['writing', 'attachment'])('keeps subsequent %s at the nearest surviving parent', (kind) => {
    const { laptop, server } = offline();
    const ticket = { ...file, id: 'ticket', name: 'ticket.png', hash: 'b'.repeat(64) };
    laptop.run([kind === 'writing'
      ? { t: 'text', id: 'train', f: 'text', base: 'train', v: 'First train' }
      : { t: 'file+', id: 'train', file: ticket }]);
    const request = laptop.nextRequest();
    expect(request.ops.map((op) => op.t)).toEqual(['restore', 'restore']);
    const response = server.sync(request, 1);
    expect(response.more).toBe(true);
    laptop.receive(request, response);
    expect(laptop.nextRequest().ops).toEqual([]);
    settle(laptop, server);
    const reader = read(server);
    expect(reader.isPurged('trip')).toBe(true);
    expect(reader.get('othertrain')).toBeUndefined();
    expect(reader.get('train')).toMatchObject({
      parent: 'plans', deleted: null, note: train.note,
      text: kind === 'writing' ? 'First train' : train.text, files: kind === 'writing' ? [file] : [file, ticket],
    });
    expect(laptop.get('train')).toEqual(reader.get('train'));
  });
});

describe('undoing a ZIP restore', () => {
  it('preserves a tie when separating it would make an invalid restore operation', () => {
    const prefix = 'a0' + 'z'.repeat(1997);
    const at = (id: string, suffix: string) => blankNode(id, ROOT, prefix + suffix, { text: id });
    const o = new Outline();
    o.run(fromCopy(o, zip(at('A', 'K'), at('C', 'L'), at('B', 'L'), at('D', 'M'))).drafts);
    expect(o.children(ROOT)).toEqual(['A', 'B', 'C', 'D']);
    expect(o.get('B')!.order).toBe(o.get('C')!.order);
    for (const op of o.nextRequest().ops) expect(readOp(op)).toEqual(op);
  });

  it('separates new tied rows around existing siblings, including one in the trash', () => {
    const server = new MemoryServer();
    server.put(row('B'));
    server.put(row('D', ROOT, { deleted: 15 }));
    const o = read(server);
    const before = toCopy(o);
    const copy = zip(row('E'), row('B'), row('C'), row('A'), row('D'));
    const plan = fromCopy(o, copy);
    expect(toCopy(o)).toBe(before);
    o.run(plan.drafts);
    settle(o, server);
    expect(o.children(ROOT)).toEqual(['A', 'B', 'C', 'E']);
    expect(o.get('A')!.order < 'a0').toBe(true);
    expect(o.get('E')!.order > 'a0').toBe(true);
    expect(o.get('C')!.order).toBe('a0'); // No room between the two existing positions.
    expect(fromCopy(o, copy).drafts).toEqual([]);
    o.undo();
    settle(o, server);
    expect(read(server).children(ROOT)).toEqual(['B']);
    expect(server.get('B')).toMatchObject({ order: 'a0', seq: 1 });
    expect(server.get('D')).toMatchObject({ order: 'a0', seq: 2, deleted: 15 });
  });

  it('undoes and redoes only new visible rows, keeping the deleted branch as it was', () => {
    const o = new Outline();
    const server = new MemoryServer();
    o.run(fromCopy(o, zip(row('home'), row('door', 'home'), train, hidden)).drafts);
    settle(o, server);
    expect(o.undo()).toBeDefined();
    settle(o, server);
    const other = read(server);
    expect(other.children(ROOT)).toEqual([]);
    expect(other.get('trip')?.deleted).toBe(10);
    expect(other.get('train')?.deleted).toBeNull();
    expect(other.isDeleted('door')).toBe(true);
    expect(o.redo()).toBeDefined();
    settle(o, server);
    settle(other, server);
    expect([...other.walk()].map((n) => n.id)).toEqual(['home', 'door']);
    expect(other.trash().map((n) => n.id)).toEqual(['trip']);
  });

  it.each([false, true])('never undoes a server collision (offline Undo: %s)', (offline) => {
    const o = new Outline();
    const server = new MemoryServer();
    server.put({ ...trip, text: 'New plans' });
    const before = server.get('trip');
    o.run(fromCopy(o, zip(trip, row('home'))).drafts);
    if (!offline) settle(o, server);
    o.undo();
    settle(o, server);
    expect(server.get('trip')).toEqual(before);
    expect(read(server).children(ROOT)).toEqual(['trip']);
  });

  it.each(['edit', 'child'])('leaves a later %s from another device alone', (kind) => {
    const server = new MemoryServer();
    const o = new Outline();
    o.run(fromCopy(o, zip(trip)).drafts);
    settle(o, server);
    const other = read(server);
    other.run([kind === 'edit'
      ? { t: 'text', id: 'trip', f: 'text', base: 'trip', v: 'New plans' }
      : { t: 'create', id: 'train', node: train }]);
    settle(other, server);
    const before = server.get('trip');
    o.undo();
    settle(o, server);
    expect(server.get('trip')).toEqual(before);
    expect([...read(server).walk()].map((n) => n.text)).toEqual(kind === 'edit' ? ['New plans'] : ['trip', 'train']);
  });
});
