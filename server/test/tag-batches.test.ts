import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { insertTrees, link, nodeLink, Outline, readOp, ROOT, type Draft, type SyncRequest } from '@swanflowy/core';
import { makeBackup, restoreBackup } from '../src/backups.ts';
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

it('resumes a rename after a lost reply and a restart on either side of a page boundary', () => {
  let laptop = new Outline();
  let phone = new Outline();
  // One more row than fits in a response. The note makes two edits on the same bullet.
  const trees = Array.from({ length: 2001 }, (_, i) => ({
    text: `Trip ${i} #train`, note: i ? '' : '🚆 #train, **#train**', children: [],
  }));
  const { drafts, ids } = insertTrees(laptop, trees, ROOT, null);
  laptop.run(drafts);
  sync(laptop);
  sync(phone);
  const initial = db.latest;

  rename(laptop, ids);
  expect(laptop.pendingCount).toBe(2002);
  const titles = trees.map((_, i) => `Trip ${i} #rail`);
  const check = (o: Outline) => {
    expect(o.children(ROOT)).toEqual(ids);
    expect(ids.map((id) => o.get(id)!.text)).toEqual(titles);
    expect(o.get(ids[0]!)!.note).toBe('🚆 #rail, **#rail**');
  };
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
