import { expect, it } from 'vitest';
import { addTo, mirror, moveTo, NOTES, openList, Outline, PRIVATE, remove, type Tree } from '@swanflowy/core';
import { insertTemplate, readTemplate, sameSource } from '../src/panels/template.ts';

const day = '2028-02-29';
const item = (text: string, children: Tree[] = []): Tree => ({ text, children });

function meeting(child: Partial<Tree> = {}) {
  const o = new Outline();
  const seed = addTo(o, NOTES, [
    { ...item('Meeting {{date}}', [
      item('Agenda', [{ ...item('Minutes'), ...child }]), item('Next steps'),
    ]), kind: 'h1', starred: 1, collapsed: true },
    item('Other'),
  ]);
  o.run(seed.drafts, { undo: false });
  const [root, other] = seed.ids as [string, string];
  const agenda = o.children(root)[0]!;
  return { o, root, other, agenda, minutes: o.children(agenda)[0]! };
}

it('copies folded headings and notes without sharing identities, history or stars', () => {
  const { o, root, other } = meeting({ kind: 'h3', note: 'On {{date}}' });
  const preview = readTemplate(o, root, day);
  expect(preview.count).toBe(2);
  expect(preview.rows.map((r) => r.depth)).toEqual([0, 1, 2, 1]);
  const copy = insertTemplate(o, preview)!;
  expect(o.children(NOTES)).toEqual([root, copy, other]);
  expect(o.get(copy)).toMatchObject({ kind: 'h1', text: 'Meeting ' + day, collapsed: true, starred: null });
  const cloned = [...o.walk(copy)];
  expect(cloned[1]).toMatchObject({ kind: 'h3', note: 'On ' + day, parent: cloned[0]!.id });
  expect(cloned[2]?.parent).toBe(copy);
  expect(cloned.every((node) => preview.rows.every((r) => r.id !== node.id))).toBe(true);
  o.run([{ t: 'text', id: cloned[1]!.id, f: 'text', base: 'Minutes', v: 'Done' }]);
  expect([...o.walk(root)][1]?.text).toBe('Minutes');
});

const unsupported: Partial<Tree>[] = [
  { files: [{ id: 'photo', name: 'photo.jpg', type: 'image/jpeg', size: 1, hash: '0'.repeat(64) }] },
  { view: 'table' }, { view: 'board' }, { kind: 'todo' }, { kind: 'code' }, { kind: 'idea' }, { kind: 'quote' },
  { done: 1 }, { lastDone: 1 }, { priority: 1 }, { note: '@2028-03-12 08:00' }, { text: '@{{date}} 08:00' },
  { text: '41,200 mi · 11.3 gal · $38.00 · Dec 24, 2026' }, { note: 'https://example.org/Vehicle?vehicleId=1' },
];
it.each(unsupported)('blocks the entire folded list for %j', (child) => {
  const { o, root } = meeting(child);
  const before = o.pendingCount;
  const preview = readTemplate(o, root, day);
  expect(preview).toMatchObject({ rows: [], blocked: expect.any(String) });
  expect(insertTemplate(o, preview)).toBeUndefined();
  expect(o.pendingCount).toBe(before);
});

it('never expands a mirror to private words or carries an old preview into Private', () => {
  const { o, root, other } = meeting();
  o.run(openList(o, PRIVATE));
  const hidden = addTo(o, PRIVATE, [item('Kept private')]);
  o.run(hidden.drafts);
  const before = readTemplate(o, root, day, '');
  o.run(moveTo(o, [root], PRIVATE, null));
  expect(insertTemplate(o, before)).toBeUndefined();
  expect(readTemplate(o, root, day, '')).toMatchObject({ rows: [], blocked: expect.stringContaining('another area') });
  const copy = insertTemplate(o, readTemplate(o, root, day))!;
  expect(o.get(copy)?.parent).toBe(PRIVATE);
  o.run(mirror(o, hidden.ids[0]!, other, null).drafts);
  const blocked = readTemplate(o, other, day);
  expect(blocked.blocked).toMatch(/mirror/i);
  expect(JSON.stringify(blocked)).not.toContain('Kept private');
});

it.each(['delete', 'reparent', 'fold', 'change kind', 'move into a board', 'mirror into a table'])(
  'changing the date cannot approve a stale list after %s', (change) => {
    const { o, root, other, minutes, agenda } = meeting();
    const target = change === 'mirror into a table' ? minutes : root;
    const preview = readTemplate(o, target, day);
    const tomorrow = '2028-03-01';
    expect(sameSource(preview, readTemplate(o, target, tomorrow))).toBe(true);
    if (change === 'delete') o.run(remove(o, [minutes]));
    if (change === 'reparent') o.run(moveTo(o, [minutes], root, agenda));
    if (change === 'fold') o.run([{ t: 'set', id: agenda, f: 'collapsed', v: true }]);
    if (change === 'change kind') o.run([{ t: 'set', id: minutes, f: 'kind', v: 'h2' }]);
    if (change === 'move into a board') {
      o.run([{ t: 'set', id: other, f: 'view', v: 'board' }]);
      o.run(moveTo(o, [root], other, null));
      expect(readTemplate(o, root, day).blocked).toMatch(/board/);
    }
    if (change === 'mirror into a table') {
      o.run([{ t: 'set', id: other, f: 'view', v: 'table' }]);
      o.run(mirror(o, agenda, other, null).drafts);
      expect(readTemplate(o, target, day).blocked).toMatch(/table/);
    }
    const pending = o.pendingCount;
    expect(sameSource(preview, readTemplate(o, target, tomorrow))).toBe(false);
    expect(insertTemplate(o, preview)).toBeUndefined();
    expect(o.pendingCount).toBe(pending);
  },
);

it('rejects nonexistent days and trees deeper than insertTrees can display', () => {
  const { o, root, minutes } = meeting();
  for (const date of ['', '2027-02-29', '2028-13-01']) expect(readTemplate(o, root, date).blocked).toMatch(/date/);
  let list = item('Last');
  for (let i = 0; i < 198; i++) list = item('Sublist', [list]);
  o.run(addTo(o, minutes, [list]).drafts);
  expect(readTemplate(o, root, day)).toMatchObject({ rows: [], blocked: expect.stringContaining('200') });
});
