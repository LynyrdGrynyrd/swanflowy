import { expect, it } from 'vitest';
import { replaceText } from '../src/panels/replaceText.ts';

const all = (text: string, find: string, to: string) => replaceText(text, find, to, true, 'note');

it('uses literal ranges in the source and selects one occurrence without changing its neighbors', () => {
  const before = '🦢 a.b aXb a.b';
  const hits = [{ start: 3, end: 6 }, { start: 11, end: 14 }];
  expect(all(before, 'a.b', '$&$1')).toEqual({ hits, after: '🦢 $&$1 aXb $&$1' });
  expect(replaceText(before, 'a.b', 'Y', true, 'text', 1)).toEqual({ hits, after: '🦢 a.b aXb Y' });
  expect(all('aaaaa', 'aa', 'X')).toEqual({ hits: [{ start: 0, end: 2 }, { start: 2, end: 4 }], after: 'XXa' });
  expect(all('[a+b]? [a+b]?', '[a+b]?', 'once').after).toBe('once once');
});

it('skips no-ops, accents and other quote forms even when ignoring case', () => {
  const original = "École école Ecole E\u0301cole can't can’t";
  expect(replaceText(original, 'école', 'école', false, 'text')).toEqual({
    hits: [{ start: 0, end: 5 }], after: "école école Ecole E\u0301cole can't can’t",
  });
  expect(all(original, 'École', 'School').after).toBe("School école Ecole E\u0301cole can't can’t");
  expect(replaceText("CAN'T can’t", "can't", 'can', false, 'text').after).toBe('can can’t');
  expect(all('abc', '', 'x')).toEqual({ after: 'abc', hits: [] });
  expect(all('abc', 'abc', 'abc')).toEqual({ after: 'abc', hits: [] });
});

it('does not cut composed letters, flags, skin tones, family emoji or line endings apart', () => {
  const emoji = '👩🏽‍💻';
  for (const [whole, part] of [['e\u0301', 'e'], ['e\u0301', '\u0301'], ['🇲🇽', '🇲'], [emoji, '👩'], [emoji, '💻'], ['\r\n', '\n']] as const) {
    expect(all(whole, part, 'x')).toEqual({ after: whole, hits: [] });
  }
  expect(all(emoji + ' ' + emoji, emoji, '🛤️').after).toBe('🛤️ 🛤️');
  expect(all('ab', 'b', '\u0301').unsafe).toBeTruthy();
});

it('keeps styled words editable and leaves the marks, code, tags, people, dates and links alone', () => {
  const protectedWords = '#train @train #train:3 `train` [**train**](#/train) [train]() HTTP://example.org/train #/train?q=train';
  const before = 'train **train** *train* ~~train~~ ==train== ' + protectedWords;
  const result = all(before, 'train', 'bus');
  expect(result.after).toBe('bus **bus** *bus* ~~bus~~ ==bus== ' + protectedWords);
  expect(result.hits).toHaveLength(5);
  expect(all(before, '**', '').hits).toEqual([]);
  expect(all(before, 'train *', 'bus').hits).toEqual([]);
  expect(all('week @2030-01-02 every week', 'week', 'day').after).toBe('day @2030-01-02 every week');
  expect(replaceText('Trip @2030-01-02', 'Trip', 'Travel', true, 'text').after).toBe('Travel @2030-01-02');
});

it('keeps whole reminder lines, multiple deadlines and generated records out of the match list', () => {
  expect(replaceText('Trip @2030-01-02 12:00', 'Trip', 'Travel', true, 'text').hits).toEqual([]);
  const note = 'Deadline @2031-01-01\nDeadline @2031-01-02\nDeadline @2032-01-01 09:30\nDeadline here';
  expect(all(note, 'Deadline', 'Pay').after).toBe(note.replace('Deadline here', 'Pay here'));
  expect(all('In LubeLogger\nWas in LubeLogger already\nAsk LubeLogger', 'LubeLogger', 'me').after)
    .toBe('In LubeLogger\nWas in LubeLogger already\nAsk me');
  const fill = '41,200 mi · 11.3 gal · $38.00 · Dec 24, 2026';
  expect(replaceText(fill, '11.3', '15', true, 'text')).toEqual({ after: fill, hits: [] });
});

it('rejects a new or changed token even when the edit touched only adjacent text', () => {
  for (const [before, find, to] of [
    ['Trip @2030-01-01', 'Trip', 'Deadline'],
    ['x\nDeadline @2030-01-01', '\n', ' '],
    ['Task @2030-04-03 soon', 'soon', 'every week'],
    ['Task @2030-04-03', 'Task ', 'Task'],
    ['train #train', 'train ', 'bus'],
    ['[label](#/id) train', 'train', '[x](#/new)'],
    ['Go https://example.org/train next', ' next', 'X'],
    ['**train**', 'train', ''],
    ['Go train', 'train', '`code`'],
    ['Go train', 'train', 'https://example.org'],
    ['Go train', 'train', '#/id'],
    ['Go train', 'train', '@2030-01-01 14:00'],
    ['Go train', 'train', '#train'],
    ['Go train', 'train', '@Ana'],
  ] as const) {
    const result = all(before, find, to);
    expect(result.unsafe, before + ' → ' + to).toBeTruthy();
    expect(result.after).toBe(before);
  }
});

it('can apply a safe occurrence even if another match in the same field makes a batch unsafe', () => {
  const note = 'Trip\nTrip @2030-01-01';
  const blocked = all(note, 'Trip', 'Deadline');
  expect(blocked.hits).toHaveLength(2);
  expect(blocked.unsafe).toBeTruthy();
  expect(replaceText(note, 'Trip', 'Deadline', true, 'note', 0)).toEqual({
    after: 'Deadline\nTrip @2030-01-01', hits: blocked.hits,
  });
  expect(replaceText(note, 'Trip', 'Deadline', true, 'note', 1).unsafe).toBeTruthy();
});

it('supports removal and multi-line notes while keeping titles to one line', () => {
  expect(all('first\nsecond', 'first\nsecond', 'one\ntwo').after).toBe('one\ntwo');
  expect(all('first\nsecond', 'first\nsecond', '').after).toBe('');
  expect(replaceText('one', 'one', '', true, 'text').after).toBe('');
  expect(replaceText('one', 'one', 'a\nb', true, 'text').unsafe).toBeTruthy();
});

it('checks the resulting length before expanding repeated matches', () => {
  const text = 'x'.repeat(1000);
  const tooMuch = all(text, 'x', 'z'.repeat(1001));
  expect(tooMuch.unsafe).toBeTruthy();
  expect(tooMuch.after).toBe(text);
  expect(tooMuch.hits).toHaveLength(1000);
  expect(all(text, 'x', 'z'.repeat(1000)).after).toHaveLength(1_000_000);
});

it('protects the vehicle and delivery state without blocking unrelated text', () => {
  const note = 'Car /Vehicle?vehicleId=34\nNumber 34';
  expect(all(note, '34', '99').after).toBe('Car /Vehicle?vehicleId=34\nNumber 99');
  expect(all('In nowhere', 'nowhere', 'LubeLogger').unsafe).toBeTruthy();
});

it('supports a long selected phrase without exceeding the pattern limit', () => {
  const phrase = 'a.'.repeat(50_000);
  expect(replaceText(phrase, phrase, 'new', false, 'note').after).toBe('new');
  expect(all('é' + phrase, 'é' + phrase, 'new').after).toBe('new');
});
