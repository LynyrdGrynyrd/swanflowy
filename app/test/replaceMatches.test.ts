import { expect, it } from 'vitest';
import {
  addTo, deadlineIn, finish, fromText, link, mirror, MOMENTS, moveTo, nodeLink, NOTES, openList, Outline, PRIVATE, remindersIn, ROOT,
} from '@swanflowy/core';
import { MemoryServer, settle } from '../../core/test/memory-server.ts';
import { replaceMatches } from '../src/panels/replaceMatches.ts';
import { applyReview } from '../src/panels/reviewEdits.ts';

const scan = (o: Outline, scope: string) => finish(replaceMatches(o, scope, 'station', 'station road', true));

it('applies a replacement across sync batches only once after a lost reply, then undoes and redoes it in one step', () => {
  const server = new MemoryServer();
  const writer = new Outline();
  const reader = new Outline();
  const children = Array.from({ length: 500 }, (_, i) => ({ text: 'station ' + i, children: [] }));
  const made = addTo(writer, NOTES, [{ text: 'East station', children }]);
  writer.run(made.drafts);
  const page = made.ids[0]!;
  const ids = [...writer.children(page)];
  settle(writer, server);
  settle(reader, server);
  const original = server.seq;

  const review = scan(writer, page);
  expect(review.rows).toHaveLength(501);
  expect(applyReview(writer, writer.searchVersion, review.rows)).toBe(true);
  expect(writer.pendingCount).toBe(501);
  const first = writer.nextRequest();
  expect(first.ops).toHaveLength(500);
  server.sync(structuredClone(first)); // Committed, but the reply was lost.
  expect(server.seq).toBe(original + 500);
  const retry = writer.nextRequest();
  expect(retry).toEqual(first);
  writer.receive(retry, server.sync(retry));
  expect(server.seq).toBe(original + 500);

  const check = (word: string) => {
    settle(writer, server);
    settle(reader, server);
    for (const o of [writer, reader]) {
      expect(o.get(page)?.text).toBe('East ' + word);
      expect(o.children(page)).toEqual(ids);
      expect(ids.map((id) => o.get(id)?.text)).toEqual(children.map((_, i) => word + ' ' + i));
    }
  };
  check('station road');
  expect(server.seq).toBe(original + 501);
  writer.undo();
  check('station');
  writer.redo();
  check('station road');
});

it('keeps files, the link destination, markup and scheduled dates when changing a title and a multiline note', () => {
  const o = new Outline();
  const page = addTo(o, NOTES, fromText('Trip'));
  o.run(page.drafts);
  const root = page.ids[0]!;
  const file = { id: 'ticket', hash: 'a'.repeat(64), name: 'station.pdf', type: 'application/pdf', size: 13 };
  const fixed = [link('station', nodeLink(root)), 'https://example.org/station', '#station', '`station`'].join(' ');
  const note = (word: string) => `🚆 **${word}** to ${word}\n${fixed}\nDeadline @2035-04-15\n@2035-04-10 09:00`;
  const made = addTo(o, root, [{ text: 'North station', note: note('station'), kind: 'todo', files: [file], children: [] }]);
  o.run(made.drafts);
  const id = made.ids[0]!;
  const { rows } = scan(o, root);
  expect(rows.map(({ field, count }) => [field, count])).toEqual([['text', 1], ['note', 2]]);
  for (const row of rows) expect(row.hits.map(({ start, end }) => row.before.slice(start, end))).toEqual(Array(row.count).fill('station'));
  expect(applyReview(o, o.searchVersion, rows)).toBe(true);
  const changed = o.get(id)!;
  expect(changed).toMatchObject({ parent: root, text: 'North station road', note: note('station road'), files: [file], kind: 'todo' });
  expect(deadlineIn(changed)?.date).toBe('2035-04-15');
  expect(remindersIn(changed).map((r) => r.at)).toEqual(['2035-04-10 09:00']);
  o.undo();
  expect(o.get(id)).toMatchObject({ text: 'North station', note: note('station'), files: [file] });
});

it('keeps a scoped replacement inside its list, including when a mirror points outside it', () => {
  const o = new Outline();
  const made = addTo(o, NOTES, [
    { text: 'Journey', children: [{ text: 'Inside station', children: [] }, { text: 'station', kind: 'code', children: [] }] },
    { text: 'Outside station', children: [] },
  ]);
  o.run(made.drafts);
  const [scope, outside] = made.ids as [string, string];
  const inside = o.children(scope)[0]!;
  o.run(mirror(o, outside, scope, null).drafts);
  o.run(mirror(o, inside, scope, null).drafts);
  for (const area of [PRIVATE, MOMENTS, '2035-01-01']) {
    const hidden = addTo(o, area, fromText('Secret station'));
    o.run(hidden.drafts);
    o.run(mirror(o, hidden.ids[0]!, scope, null).drafts);
  }
  const { rows } = scan(o, scope);
  expect(rows.map((r) => r.id)).toEqual([inside]);
  expect(new Set(scan(o, ROOT).rows.map((r) => r.id))).toEqual(new Set([inside, outside]));
  expect(applyReview(o, o.searchVersion, rows)).toBe(true);
  expect(o.get(outside)?.text).toBe('Outside station');
  expect(scan(o, PRIVATE).rows.map((r) => r.before)).toEqual(['Secret station']);
});

it.each(['edited', 'deleted', 'moved'])('rejects the whole review when a match is %s on another device', (change) => {
  const server = new MemoryServer();
  const writer = new Outline();
  const phone = new Outline();
  const made = addTo(writer, NOTES, fromText('First station\nLast station'));
  writer.run(made.drafts);
  writer.run(openList(writer, PRIVATE));
  settle(writer, server);
  settle(phone, server);
  const version = writer.searchVersion;
  const { rows } = scan(writer, NOTES);
  expect(rows).toHaveLength(2);

  const id = made.ids[1]!;
  if (change === 'edited') phone.run([{ t: 'text', id, f: 'text', base: 'Last station', v: 'A new route' }]);
  if (change === 'deleted') phone.run([{ t: 'set', id, f: 'deleted', v: Date.now() }]);
  if (change === 'moved') phone.run(moveTo(phone, [id], PRIVATE, null));
  settle(phone, server);
  settle(writer, server);

  expect(applyReview(writer, version, rows)).toBe(false);
  expect(writer.pendingCount).toBe(0);
  expect(scan(writer, NOTES).rows.map((r) => r.before)).toEqual(['First station']);
});

it('reports a skipped note that would create a deadline and applies only the safe title', () => {
  const o = new Outline();
  const made = addTo(o, NOTES, [{ text: 'Arrive soon', kind: 'todo', note: 'Arrive @2035-04-15', children: [] }]);
  o.run(made.drafts);
  const review = finish(replaceMatches(o, NOTES, 'Arrive', 'Deadline', true));
  expect(review.skipped).toBe(1);
  expect(review.reason).toBeTruthy();
  expect(review.rows).toMatchObject([{ field: 'text', after: 'Deadline soon' }]);
  expect(applyReview(o, o.searchVersion, review.rows)).toBe(true);
  const changed = o.get(made.ids[0]!)!;
  expect(changed).toMatchObject({ text: 'Deadline soon', note: 'Arrive @2035-04-15' });
  expect(deadlineIn(changed)).toBeUndefined();
});
