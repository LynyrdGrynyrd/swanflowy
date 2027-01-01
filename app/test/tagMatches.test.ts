import { expect, it } from 'vitest';
import {
  addTo, CHECK_INS, finish, fromText, JOURNAL, mirror, MOMENTS, moveTo, NOTES, openList, Outline, PRIVATE, ROOT,
} from '@swanflowy/core';
import { applyReview, area } from '../src/panels/reviewEdits.ts';
import { isTagName, tagMatches } from '../src/panels/tagMatches.ts';

const scan = (o: Outline, root = ROOT, from = '#train', to = '#rail') => finish(tagMatches(o, root, from, to));

it('accepts exactly one ordinary tag, including combining marks', () => {
  for (const name of ['#train', '#猫', '#e\u0301te\u0301', '#day_2-am']) expect(isTagName(name)).toBe(true);
  for (const name of ['', 'train', '#', '##train', '@train', '#train!', '#train #rail', '#sleep:7.5', '#a:b', '#a\n']) {
    expect(isTagName(name)).toBe(false);
  }
});

it('changes only tag ranges in the heading and note, even with punctuation and repeated matches', () => {
  const o = new Outline();
  const other = '#trainers @train `#train` https://example.org/?x=#train HTTPS://example.org/?x=#train [#train](#/id) [see](#train)';
  const made = addTo(o, NOTES, [
    { kind: 'h1', text: '🚆 **#train**!', note: '(#train), ' + other + ' — #train.', children: [] },
    { kind: 'code', text: '#train', note: '#rail', children: [] },
    { text: '#rail #rail', note: '#rail', children: [] },
  ]);
  o.run(made.drafts);
  const before = o.snapshot();
  const result = scan(o);
  expect(result.rows).toMatchObject([
    { id: made.ids[0], field: 'text', count: 1, before: '🚆 **#train**!', after: '🚆 **#rail**!' },
    { id: made.ids[0], field: 'note', count: 2, before: '(#train), ' + other + ' — #train.', after: '(#rail), ' + other + ' — #rail.' },
  ]);
  expect(result.existing).toBe(2);
  expect(o.snapshot()).toEqual(before);
});

it('lists folded spellings separately and replaces only the exact spelling, never a prefix before an accent', () => {
  const o = new Outline();
  const text = '#cafe #CAFÉ #café #cafe\u0301 #cafe\u0301ine';
  o.run(addTo(o, NOTES, [{ text, children: [] }]).drafts);
  const choices = scan(o, ROOT, '#cafe', '');
  expect(new Set(choices.variants)).toEqual(new Set(['#cafe', '#CAFÉ', '#café', '#cafe\u0301']));
  expect(choices.rows).toMatchObject([{ before: text, after: text }]);
  for (const variant of choices.variants) {
    expect(scan(o, ROOT, variant).rows).toMatchObject([{ count: 1, after: text.replace(variant, '#rail') }]);
  }
});

it('excludes private trees and their mirrors, even from counts and spelling choices', () => {
  const o = new Outline();
  o.run(openList(o, NOTES));
  for (const place of [PRIVATE, MOMENTS, '2030-01-01']) {
    const hidden = addTo(o, place, fromText('#train #Train #rail #train:2'));
    o.run(hidden.drafts);
    const id = hidden.ids[0]!;
    o.run(mirror(o, id, NOTES, null).drafts);
    expect(area(o, id)).toBeTruthy();
    expect(scan(o, place).rows).toMatchObject([{ id }]);
  }
  expect(area(o, NOTES)).toBe('');
  expect(scan(o)).toEqual({ rows: [], variants: [], protectedCount: 0, existing: 0 });
});

it('keeps separate hidden areas apart, including a day moved outside Journal', () => {
  const o = new Outline();
  const day = '2030-01-01';
  const made = addTo(o, day, fromText('Trip #train'));
  o.run(made.drafts);
  o.run(openList(o, PRIVATE));
  o.run(moveTo(o, [day], ROOT, null));
  o.run(mirror(o, made.ids[0]!, PRIVATE, null).drafts);
  expect(area(o, day)).toBe(area(o, JOURNAL));
  expect(area(o, day)).not.toBe(area(o, PRIVATE));
  expect(scan(o, day).rows).toHaveLength(1);
  expect(scan(o, PRIVATE).rows).toEqual([]);
  expect(scan(o).rows).toEqual([]);
});

it('protects measurements, check-in definitions, day notes and the tags on journal answers', () => {
  const o = new Outline();
  o.run(addTo(o, CHECK_INS, [{ text: 'Trips', note: '#train words: Where?', children: [] }]).drafts);
  const day = '2030-01-01';
  o.run(addTo(o, day, [{ text: '#train #train:7.5 #train:other #trainers:5', note: '#train', children: [] }]).drafts);
  const base = o.get(day)!.note;
  o.run([{ t: 'text', id: day, f: 'note', base, v: '#train #train:3' }]);
  const result = scan(o, JOURNAL);
  expect(result.rows).toMatchObject([{ count: 1, after: '#rail #train:7.5 #train:other #trainers:5' }]);
  expect(result.protectedCount).toBe(6);
});

it('compares the location and ancestor titles of a match without depending on unrelated edits', () => {
  const o = new Outline();
  const made = addTo(o, NOTES, [{ text: 'Page', children: [{ text: '#train', children: [] }] }, { text: 'Page', children: [] }]);
  o.run(made.drafts);
  const [a, b] = made.ids as [string, string];
  const id = o.children(a)[0]!;
  const before = scan(o);
  o.run([{ t: 'text', id: b, f: 'note', base: '', v: 'Other' }]);
  expect(scan(o)).toEqual(before);
  o.run(moveTo(o, [id], b, null));
  const moved = scan(o);
  expect(moved.rows[0]!.path).not.toBe(before.rows[0]!.path);
  o.run([{ t: 'text', id: b, f: 'text', base: 'Page', v: 'Other' }]);
  expect(scan(o).rows[0]!.path).not.toBe(moved.rows[0]!.path);
});

it('includes the source and its descendants once through mirrors, with both locations in the preview', () => {
  const o = new Outline();
  const made = addTo(o, NOTES, [
    { text: '#train', children: [{ text: '#train #rail', children: [] }] },
    { text: 'Page', children: [{ text: 'Copies', children: [] }] },
  ]);
  o.run(made.drafts);
  const [id, page] = made.ids as [string, string];
  const child = o.children(id)[0]!;
  const copies = o.children(page)[0]!;
  const first = mirror(o, id, copies, null);
  o.run(first.drafts);
  o.run(mirror(o, id, copies, first.id).drafts);
  o.run(mirror(o, id, child, null).drafts); // A loop through the original.
  const direct = scan(o, id);
  const via = scan(o, page);
  expect(direct.rows.map((row) => row.id)).toEqual([id, child]);
  expect(via.rows.map((row) => row.id)).toEqual([id, child]);
  expect(via.existing).toBe(1);
  expect(scan(o, first.id)).toEqual(via);
  expect(scan(o).rows).toHaveLength(2);
  o.run([{ t: 'text', id: copies, f: 'text', base: 'Copies', v: 'Mirrors' }]);
  expect(scan(o, page).rows[1]!.path).not.toBe(via.rows[1]!.path);
  expect(scan(o, id)).toEqual(direct);
  o.run([{ t: 'set', id, f: 'deleted', v: Date.now() }]);
  expect(scan(o, page).rows).toEqual([]);
  expect(scan(o, id).rows).toEqual([]);
});

it('discards matches that moved to Private while a scan was paused', () => {
  const o = new Outline();
  const made = addTo(o, NOTES, fromText('Trip #train\nDestination #rail'));
  o.run(made.drafts);
  o.run(openList(o, PRIVATE));
  const steps = tagMatches(o, ROOT, '#train', '#rail');
  for (let i = 0; i < 3; i++) expect(steps.next().done).toBe(false);
  o.run(moveTo(o, made.ids, PRIVATE, null));
  expect(finish(steps)).toEqual({ rows: [], variants: [], protectedCount: 0, existing: 0 });
});

it('rejects a proposed field that grows past the server limit, including text after the last match', () => {
  const o = new Outline();
  const made = addTo(o, NOTES, fromText('#train #train.'));
  o.run(made.drafts);
  const target = '#' + 'x'.repeat(499_998);
  expect(scan(o, NOTES, '#train', target).rows[0]!.after.length).toBe(1_000_000);
  expect(() => scan(o, NOTES, '#train', target + 'x')).toThrow(RangeError);
});

it('rejects the entire review after a scope change and leaves Undo untouched on an empty edit', () => {
  const o = new Outline();
  const made = addTo(o, NOTES, fromText('First #train\nLast #train'));
  o.run(made.drafts);
  o.run(openList(o, PRIVATE));
  const version = o.searchVersion;
  const rows = scan(o).rows;
  o.run(moveTo(o, [made.ids[1]!], PRIVATE, null));
  expect(applyReview(o, version, rows)).toBe(false);
  expect(o.get(made.ids[0]!)?.text).toBe('First #train');
  expect(applyReview(o, o.searchVersion, scan(o, ROOT, '#train', '#train').rows)).toBe(true);
  o.undo();
  expect(o.children(NOTES)).toEqual(made.ids);
  const fresh = scan(o).rows;
  fresh[1]!.before = 'old #train';
  expect(applyReview(o, o.searchVersion, fresh)).toBe(false);
  expect(o.get(made.ids[0]!)?.text).toBe('First #train');
});

it('checks for merges outside a chosen list without widening the edit or counting hidden results', () => {
  const o = new Outline();
  const made = addTo(o, NOTES, fromText('Trips\nElsewhere #train #Train #rail #rail\nCode `#rail`'));
  o.run(made.drafts);
  const list = made.ids[0]!;
  o.run(addTo(o, list, fromText('Ticket #train')).drafts);
  o.run(addTo(o, PRIVATE, fromText('Private #rail')).drafts);
  const review = scan(o, list);
  expect(review.rows.map(({ after }) => after)).toEqual(['Ticket #rail']);
  expect(review.variants).toEqual(['#train']);
  expect(review.existing).toBe(1);
  o.run([{ t: 'set', id: made.ids[1]!, f: 'deleted', v: 1 }]);
  expect(scan(o, list).existing).toBe(0);
});
