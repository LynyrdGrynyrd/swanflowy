import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { insertTrees, link, moveTo, nodeLink, Outline, readOp, ROOT, type Draft, type SyncRequest } from '@swanflowy/core';
import { checkSnapshot, makeBackup, restoreBackup } from '../src/backups.ts';
import { Database } from '../src/db.ts';

let dir: string;
let db: Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'swanflowy-'));
  db = new Database(dir);
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function send(request: SyncRequest) {
  const ops = request.ops.map((op) => {
    const checked = readOp(op);
    if (!checked) throw new Error('The server would refuse this edit');
    return checked;
  });
  return db.sync(request, ops, []);
}

function page(outline: Outline, request = outline.nextRequest()) {
  const response = send(request);
  outline.receive(request, response);
  return response;
}

function sync(outline: Outline) {
  for (let i = 0; i < 20; i++) {
    const response = page(outline);
    if (!response.more && !response.reset && !outline.pendingCount) return;
  }
  throw new Error('Sync did not settle');
}

function restart(outline: Outline) {
  const next = new Outline();
  next.load(structuredClone(outline.snapshot()));
  next.adopt(() => true);
  return next;
}

// The preview has selected these exact fields. Leave token matching to the app tests.
function rename(outline: Outline, ids: string[]) {
  outline.finishRename();
  const drafts: Draft[] = [];
  for (const id of ids) {
    const row = outline.get(id)!;
    for (const f of ['text', 'note'] as const) {
      const base = row[f];
      const v = base.replaceAll('#train', '#rail');
      if (v !== base) drafts.push({ t: 'text', id, f, base, v });
    }
  }
  outline.oneUndo(() => outline.run(drafts), Symbol());
}

function resumeBatch(laptop: Outline, phone: Outline, check: (o: Outline) => void) {
  const initial = db.latest;
  expect(laptop.pendingCount).toBe(2002);
  laptop = restart(laptop);
  check(laptop);
  const first = laptop.nextRequest();
  expect(first.ops).toHaveLength(500);
  send(first); // The server committed the page. The reply never reached the laptop.
  expect(db.latest).toBe(initial + 500);
  db.close();
  db = new Database(dir);
  laptop = restart(laptop);
  const retry = laptop.nextRequest();
  expect(retry).toEqual(first);
  page(laptop, retry);
  expect(db.latest).toBe(initial + 500);
  expect(laptop.pendingCount).toBe(1502);
  laptop = restart(laptop);
  sync(laptop);
  expect(db.latest).toBe(initial + 2002);
  check(laptop);
  expect(page(phone).more).toBe(true);
  phone = restart(phone);
  sync(phone);
  check(phone);
  return [laptop, phone];
}

it('resumes a rename after a lost reply and a restart on either side of a page boundary', () => {
  const laptop = new Outline();
  const phone = new Outline();
  // One more row than fits in a response. The note makes two edits on the same bullet.
  const trees = Array.from({ length: 2001 }, (_, i) => ({
    text: `Trip ${i} #train`, note: i ? '' : '🚆 #train, **#train**', children: [],
  }));
  const { drafts, ids } = insertTrees(laptop, trees, ROOT, null);
  laptop.run(drafts);
  sync(laptop);
  sync(phone);

  rename(laptop, ids);
  const titles = trees.map((_, i) => `Trip ${i} #rail`);
  resumeBatch(laptop, phone, (o) => {
    expect(o.children(ROOT)).toEqual(ids);
    expect(ids.map((id) => o.get(id)!.text)).toEqual(titles);
    expect(o.get(ids[0]!)!.note).toBe('🚆 #rail, **#rail**');
  });
});

it('resumes a large sort after a lost reply and restarts, then restores the original positions from backup', async () => {
  const laptop = new Outline();
  const phone = new Outline();
  const bytes = Buffer.from('Seat 12');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const folder = join(dir, 'files', hash.slice(0, 2));
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, hash), bytes);
  const file = { id: 'ticket', hash, name: 'ticket.txt', type: 'text/plain', size: bytes.length };
  const trees = [
    { ref: 'trip', text: 'Trip 1', files: [file], children: [{ text: 'Seats', children: [] }] },
    ...Array.from({ length: 2001 }, (_, i) => ({ text: `Trip ${i + 2}`, children: [] })),
  ];
  const made = insertTrees(laptop, [
    { text: 'Trips', note: link('First', nodeLink('trip')), children: trees },
    { mirrorRef: 'trip', children: [] },
  ], ROOT, null);
  laptop.run(made.drafts);
  sync(laptop);
  sync(phone);
  const list = made.ids[0]!;
  const ids = [...laptop.children(list)];
  const first = ids[0]!;
  const seat = laptop.children(first)[0]!;
  const positions = (o: Outline) => ids.map((id) => o.get(id)!.order);
  const original = positions(laptop);
  const backup = makeBackup(db)!;
  const check = (o: Outline, expected: string[], keys: string[]) => {
    expect(o.children(list)).toEqual(expected);
    expect(positions(o)).toEqual(keys);
    expect(ids.every((id, i) => o.get(id)?.parent === list && o.get(id)?.text === trees[i]!.text)).toBe(true);
    expect(o.children(first)).toEqual([seat]);
    expect(o.get(seat)).toMatchObject({ parent: first, text: 'Seats' });
    expect(o.get(first)?.files).toEqual([file]);
    expect(o.get(list)?.note).toBe(link('First', nodeLink(first)));
    expect(o.get(made.ids[1]!)?.mirrorOf).toBe(first);
  };
  const reversed = ids.toReversed();
  laptop.run(moveTo(laptop, reversed, list, null));
  const sorted = positions(laptop);
  const devices = resumeBatch(laptop, phone, (o) => check(o, reversed, sorted));
  expect(await checkSnapshot(backup)).toBe(1);
  db.close();
  restoreBackup(dir, backup);
  db = new Database(dir);
  for (const device of devices) {
    sync(device);
    check(device, ids, original);
  }
});

it('preserves concurrent words through one Undo, Redo and restoring an earlier backup', () => {
  const laptop = new Outline();
  const phone = new Outline();
  const { drafts, ids } = insertTrees(laptop, [
    { text: 'Route #train', note: 'Seats #train, #train', children: [] },
    ...Array.from({ length: 500 }, (_, i) => ({ text: `Map ${i} #train`, children: [] })),
  ], ROOT, null);
  laptop.run(drafts);
  sync(laptop);
  sync(phone);
  const id = ids[0]!;
  rename(laptop, ids);
  phone.run([{ t: 'text', id, f: 'text', base: 'Route #train', v: 'New route #train' }]);
  sync(phone);
  sync(laptop);
  sync(phone);
  const check = (o: Outline, tag: string, seats = 'Seats') => {
    expect(o.get(id)).toMatchObject({ text: `New route ${tag}`, note: `${seats} ${tag}, ${tag}` });
    expect(ids.slice(1).map((id) => o.get(id)!.text)).toEqual(Array.from({ length: 500 }, (_, i) => `Map ${i} ${tag}`));
  };
  check(laptop, '#rail');
  check(phone, '#rail');
  laptop.undo();
  sync(laptop);
  sync(phone);
  check(laptop, '#train');
  check(phone, '#train');
  const backup = makeBackup(db)!;
  phone.run([{ t: 'text', id, f: 'note', base: 'Seats #train, #train', v: 'Window seats #train, #train' }]);
  sync(phone);
  sync(laptop);
  laptop.redo();
  sync(laptop);
  sync(phone);
  check(laptop, '#rail', 'Window seats');
  check(phone, '#rail', 'Window seats');

  db.close();
  restoreBackup(dir, backup);
  db = new Database(dir);
  sync(laptop);
  sync(phone);
  check(laptop, '#train');
  check(phone, '#train');
});

it('keeps a single title separate from typing and leaves its automatic link label alone', () => {
  const laptop = new Outline();
  const phone = new Outline();
  const { drafts, ids } = insertTrees(laptop, [{ text: 'Route #train', children: [] }], ROOT, null);
  const id = ids[0]!;
  const label = (name: string) => link(name, nodeLink(id));
  laptop.run(drafts);
  const see = insertTrees(laptop, [{ text: label('Route #train'), children: [] }], ROOT, id);
  laptop.run(see.drafts);
  sync(laptop);
  laptop.run([{ t: 'text', id, f: 'text', base: 'Route #train', v: 'Fast route #train' }], { typing: true });
  rename(laptop, ids);
  sync(laptop);
  sync(phone);
  expect(phone.get(id)!.text).toBe('Fast route #rail');
  expect(phone.get(see.ids[0]!)!.text).toBe(label('Fast route #train'));
  laptop.undo();
  expect(laptop.get(id)!.text).toBe('Fast route #train');
  expect(laptop.get(see.ids[0]!)!.text).toBe(label('Fast route #train'));
  laptop.undo();
  expect(laptop.get(id)!.text).toBe('Route #train');
  expect(laptop.get(see.ids[0]!)!.text).toBe(label('Route #train'));
});
