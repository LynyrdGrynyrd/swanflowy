import { describe, expect, it } from 'vitest';
import { applyToRow, blankNode, INBOX, readOp, receiveOp, ROOT, waitsFor, type Node, type RestoreOp } from '../src/index.ts';
import { MemoryServer } from './memory-server.ts';

const file = { id: 'map', type: 'image/png', name: 'map.png', size: 30, hash: 'a'.repeat(64) };
const node = (id: string, init: Partial<Node> = {}) => blankNode(id, init.parent ?? ROOT, 'a0', { created: 5, updated: 10, ...init });
const restore = (n: Node, ts = 20): RestoreOp => ({ t: 'restore', node: n, id: n.id, ts, op: 'restore-' + n.id });
const line = node('trip-2026-12-11');
const putLine = { ...restore(line), purgedAt: 10 };
const undo = { ...restore({ ...line, deleted: 20 }), reverse: 'previous' };
const fill = { ...restore(node(INBOX, { note: 'Trip', files: [file] })), fill: true as const };

describe('a restore edit', () => {
  it('checks each restore mode and never turns a restore into a replay', () => {
    const op = restore(node('trip', { note: 'Visit', files: [file] }));
    for (const edit of [op, putLine, undo, fill]) expect(readOp({ ...edit, again: true })).toEqual(edit);
    for (const bad of [
      { ...op, fill: true }, { ...op, purgedAt: 10 }, { ...op, id: 'other' }, { ...op, node: { ...op.node, files: [{}] } },
      { ...undo, reverse: '' }, { ...undo, purgedAt: 10 }, { ...fill, reverse: 'other' }, { ...putLine, purgedAt: -1 },
      { ...op, op: 'restore:previous:2' },
    ]) expect(readOp(bad)).toBeNull();
  });

  it.each([node('trip'), node('trip', { deleted: 4 }), node(INBOX, { deleted: 4, purged: true })])(
    'leaves a row with an advanced clock alone ($id, deleted $deleted)', (before) => {
      const server = new MemoryServer();
      server.put({ ...before, updated: 900_001, st: { deleted: 900_001 } });
      const row = server.get(before.id)!;
      const op = restore(node(before.id, { text: 'From a ZIP' }), 800_000);
      expect(applyToRow(row, op)).toBe(row);
      receiveOp(server, op, 1);
      expect(server.get(before.id)).toBe(row);
      expect(server.lastAhead).toBe(0);
      expect(server.seq).toBe(1);
    },
  );

  it('caps dates on a new row but preserves its note, files and hidden parent', () => {
    const server = new MemoryServer();
    server.put(node('trip', { deleted: 3 }));
    const op = restore(node('train', { parent: 'trip', updated: 100_000, st: { move: 100_000 }, files: [file], note: 'Train' }));
    receiveOp(server, op, 100);
    expect(server.get('train')).toEqual({ ...op.node, seq: 2, updated: 60_100, st: { move: 60_100 } });
    expect(server.get('trip')?.deleted).toBe(3);
  });

  it('does not reparent missing rows or restore mirrors without an original', () => {
    const server = new MemoryServer();
    server.put(node('gone', { deleted: 3, purged: true }));
    for (const id of ['gone', 'missing']) {
      receiveOp(server, restore(node('train', { parent: id })));
      receiveOp(server, restore(node('also', { mirrorOf: id })));
      expect(server.seq).toBe(1);
    }
  });

  it('hides only mirrors that would expose a deleted original', () => {
    const server = new MemoryServer();
    server.put(node('trip', { deleted: 3 }));
    server.put(node('train', { parent: 'trip' }));
    receiveOp(server, restore(node('also', { mirrorOf: 'train' })));
    receiveOp(server, restore(node('inside', { parent: 'trip', mirrorOf: 'train' })));
    expect(server.get('also')).toMatchObject({ deleted: 20, st: { deleted: 20 } });
    expect(server.get('inside')?.deleted).toBeNull();
  });

  it('holds dependent restores, mirrors and edits behind a refused restore', () => {
    const missing = new Set<string>();
    expect(waitsFor(restore(node('trip')), missing, true)).toBe(true);
    expect(waitsFor(restore(node('train', { parent: 'trip' })), missing)).toBe(true);
    expect(waitsFor(restore(node('also', { mirrorOf: 'train' })), missing)).toBe(true);
    expect(waitsFor({ t: 'text', op: 'edit', id: 'train', ts: 21, f: 'text', base: '', v: 'New' }, missing)).toBe(true);
    expect(waitsFor(restore(node('house')), missing)).toBe(false);
  });

  it('fills only a missing note and missing file IDs', () => {
    const present = node(INBOX, { text: 'Keep this' });
    expect(applyToRow(undefined, fill)).toBeUndefined();
    expect(applyToRow(present, fill)).toEqual({ ...present, note: 'Trip', files: [file], updated: 20 });
    const changed = { ...present, note: 'More recent', files: [{ ...file, name: 'edited.png' }] };
    expect(applyToRow(changed, fill)).toBe(changed);
  });

  it('does not add to a shared list under a newly deleted parent', () => {
    const server = new MemoryServer();
    server.put(node('trip', { deleted: 3 }));
    server.put(node(INBOX, { parent: 'trip' }));
    receiveOp(server, fill);
    expect(server.seq).toBe(2);
    expect(server.get(INBOX)).toMatchObject({ note: '', files: [] });
  });

  it('only replaces the exact permanent deletion of a known log entry', () => {
    const gone = { ...line, deleted: 10, purged: true as const };
    expect(applyToRow(gone, putLine)).toEqual(line);
    expect(applyToRow(gone, restore(line))).toBe(gone);
    expect(applyToRow(gone, { ...putLine, purgedAt: 9 })).toBe(gone);
    expect(applyToRow(undefined, putLine)).toBeUndefined();
    expect(applyToRow(line, putLine)).toBe(line);
  });

  it('checks the receipt before changing visibility and never applies the text in a reversal', () => {
    const server = new MemoryServer();
    const first = { ...restore({ ...line, text: 'Keep' }), op: 'previous' };
    const send = (op: RestoreOp) => server.sync({ epoch: null, cursor: 0, ops: [op] });
    send(first);
    expect(send({ ...undo, op: 'wrong', reverse: 'unknown' }).cursor).toBe(1);
    send(undo);
    expect(server.get(line.id)).toMatchObject({ deleted: 20, text: 'Keep' });
    send({ ...restore(line), op: 'redo', reverse: undo.op });
    expect(server.get(line.id)).toMatchObject({ deleted: null, text: 'Keep' });
    expect(send({ ...undo, op: 'stale' }).cursor).toBe(3);
  });
});
