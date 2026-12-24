import { describe, expect, it } from 'vitest';
import {
  addDays, addTo, agenda, CHECK_INS, checkedOn, checkIn, checkIns, clearest, fold, formatDate, fromText, historyOf, isDay, isOnlyCheckIns, JOURNAL, journal, keptIn, levels, merge3,
  newKey, noteOf, openList, Outline, parseQuery, purge, readCheckIn, readDay, readNumber, remove, ROOT, soFar, tagsIn, toText, valuesOf, weekOf, type CheckIn, type Day,
} from '../src/index.ts';
import { MemoryServer } from './memory-server.ts';

const NOW = new Date(2026, 11, 23, 10, 0); // a Wednesday
const TODAY = '2026-12-23';
const check = (note: string, text = note.match(/#(\w+)/)![1]!): CheckIn => readCheckIn({ id: text, text, note });
const mood = check('#mood faces');
const walk = check('#walk yes or no, at least 3 a week');
const coffee = check('#coffee count, at most 3 a day');
const sleep = check('#sleep number in h');
const device = () => new Outline({ now: () => NOW.getTime() });
const sync = (o: Outline, server: MemoryServer) => {
  for (let i = 0; i < 100; i++) {
    const request = o.nextRequest();
    const response = server.sync(structuredClone(request));
    o.receive(request, response);
    if (!response.more && !response.reset && !o.pendingCount) return;
  }
  throw new Error('sync did not settle');
};
const text = (o: Outline) => toText(o, o.children(ROOT));
const dayAgo = (n: number) => formatDate(addDays(NOW, -n));
/** Days from their notes, today first. */
const days = (notes: string[]): Day[] =>
  notes.map((note, i) => ({ day: dayAgo(i), values: valuesOf({ note } as never), written: [] })).filter((d) => d.values.size);

describe('days in the journal', () => {
  it('knows a day from other ids', () => {
    expect(['2026-12-23', '2028-02-29'].every(isDay)).toBe(true);
    expect(['2026-02-30', '2026-13-01', '2026-1-1', 'inbox', '2026-12-23x'].some(isDay)).toBe(false);
  });

  it('makes the journal and the day when something is checked in or written, with the newest day first', () => {
    const o = device();
    o.run(checkIn(o, TODAY, mood, 4));
    o.run(addTo(o, '2026-12-21', fromText('Rain\nSoup')).drafts);
    o.run(checkIn(o, '2026-12-22', walk, 1));
    o.run(addTo(o, '2026-12-22', fromText('Sun')).drafts);
    expect(o.children(ROOT)).toEqual([JOURNAL]);
    expect(o.children(JOURNAL)).toEqual([TODAY, '2026-12-22', '2026-12-21']);
    expect(o.get(TODAY)).toMatchObject({ text: 'Wednesday, December 23, 2026', note: '#mood:4' });
    expect(journal(o).map((d) => [d.day, Object.fromEntries(d.values), d.written.map((n) => n.text)])).toEqual([
      [TODAY, { mood: 4 }, []], ['2026-12-22', { walk: 1 }, ['Sun']], ['2026-12-21', {}, ['Rain', 'Soup']],
    ]);
  });

  it('changes and takes back a check-in, and leaves the rest of the note alone', () => {
    const o = device();
    const at = (c: CheckIn, v: number | null) => { o.run(checkIn(o, TODAY, c, v)); return o.get(TODAY)!.note; };
    expect(at(coffee, 1)).toBe('#coffee:1');
    expect(at(sleep, 7.5)).toBe('#coffee:1 #sleep:7.5');
    expect(at(walk, 1)).toBe('#coffee:1 #sleep:7.5 #walk');
    expect(at(coffee, 2)).toBe('#coffee:2 #sleep:7.5 #walk');
    expect(at(sleep, null)).toBe('#coffee:2 #walk');
    expect(at(walk, null)).toBe('#coffee:2');
    expect(checkedOn(o, TODAY, coffee)).toBe(2);
    expect(checkedOn(o, TODAY, walk)).toBeNull();
    expect(checkedOn(o, '2026-12-01', walk)).toBeNull();
    o.run([{ t: 'text', id: TODAY, f: 'note', base: '#coffee:2', v: 'At home, #Coffee:2 and #coffee-beans too' }]);
    expect(at(coffee, 3)).toBe('At home, #coffee:3 and #coffee-beans too');
    expect(checkIn(o, TODAY, coffee, 3)).toEqual([]);
    expect(o.undo() && o.undo() && checkedOn(o, TODAY, coffee)).toBe(2);
  });

  it('brings a day back from the trash when something is checked in', () => {
    const o = device();
    o.run(checkIn(o, TODAY, walk, 1));
    o.run(remove(o, [TODAY]));
    expect(checkedOn(o, TODAY, walk)).toBeNull();
    expect(checkIn(o, TODAY, walk, null)).toEqual([]);
    o.run(checkIn(o, TODAY, walk, 1));
    expect(checkedOn(o, TODAY, walk)).toBe(1);
  });

  it('tells a note with only check-ins from one that says more', () => {
    const all = [mood, walk, sleep];
    expect(['', '#mood:4', '#Mood:4 #sleep:7.5 #walk'].every((note) => isOnlyCheckIns(note, all))).toBe(true);
    expect(['#mood:4 at home', 'home', '#mood:4 #vacation', '#coffee:2'].some((note) => isOnlyCheckIns(note, all))).toBe(false);
  });

  it('is one day when two devices make it without a connection', () => {
    const server = new MemoryServer(() => NOW.getTime());
    const [a, b] = [device(), device()];
    a.run(checkIn(a, TODAY, mood, 4));
    a.run(checkIn(a, TODAY, coffee, 1));
    a.run(addTo(a, TODAY, fromText('On the phone')).drafts);
    b.run(checkIn(b, TODAY, walk, 1));
    b.run(checkIn(b, TODAY, coffee, 2));
    b.run(addTo(b, TODAY, fromText('On the laptop')).drafts);
    for (const o of [a, b, a]) sync(o, server);
    expect(text(a)).toBe(text(b));
    const day = readDay(a, TODAY);
    expect(Object.fromEntries(day.values)).toEqual({ mood: 4, walk: 1, coffee: 2 });
    expect(day.written.map((n) => n.text).sort()).toEqual(['On the laptop', 'On the phone']);
    // The next check-in tidies up the tag that is there twice.
    a.run(checkIn(a, TODAY, coffee, 3));
    expect(a.get(TODAY)!.note.match(/#coffee:\d/g)).toEqual(['#coffee:3']);
  });

  it('does not take away what another device wrote when the first check-in is undone', () => {
    const server = new MemoryServer(() => NOW.getTime());
    const [a, b] = [device(), device()];
    b.run(addTo(b, TODAY, fromText('On the laptop')).drafts);
    sync(b, server);
    a.run(checkIn(a, TODAY, mood, 4));
    sync(a, server);
    a.undo();
    sync(a, server);
    sync(b, server);
    expect(checkedOn(b, TODAY, mood)).toBeNull();
    expect(readDay(b, TODAY).written.map((n) => n.text)).toEqual(['On the laptop']);
  });

  it('comes back when it is used again after it was deleted, also for good', () => {
    const server = new MemoryServer(() => NOW.getTime());
    const o = device();
    o.run(checkIn(o, TODAY, mood, 4));
    o.run(remove(o, [JOURNAL]));
    expect(checkedOn(o, TODAY, mood)).toBeNull();
    expect(journal(o)).toEqual([]);
    o.run(checkIn(o, TODAY, walk, 1));
    expect(o.get(TODAY)!.note).toBe('#mood:4 #walk');
    o.run(remove(o, [TODAY]));
    o.run(addTo(o, TODAY, fromText('Back')).drafts);
    expect(journal(o)).toHaveLength(1);
    expect(o.children(JOURNAL)).toEqual([TODAY]);
    o.run(remove(o, [JOURNAL]));
    sync(o, server);
    o.run(purge(o, JOURNAL), { undo: false });
    sync(o, server);
    o.run(checkIn(o, TODAY, mood, 5));
    sync(o, server);
    expect(o.children(JOURNAL)).toEqual([TODAY]);
    expect(o.get(TODAY)).toMatchObject({ text: 'Wednesday, December 23, 2026', note: '#mood:5' });
  });

  it('is never due', () => {
    const o = device();
    o.run(checkIn(o, TODAY, mood, 4));
    const { overdue, today, later, undated } = agenda(o, NOW);
    expect([overdue, today, later, undated]).toEqual([[], [], [], []]);
  });

  it('is found by its tags', () => {
    const o = device();
    o.run(checkIn(o, TODAY, sleep, 7.5));
    expect(tagsIn('#sleep:7.5. Then #a:1.b')).toEqual(['#sleep:7.5', '#a:1']);
    for (const query of ['#sleep ', '#sleep:7.5 ']) expect(parseQuery(query, NOW)!.test(o.get(TODAY)!), query).toBe(true);
  });
});

describe('numbers in tags', () => {
  it.each([
    ['#coffee:1', '#coffee:2', '#coffee:3', '#coffee:3'],
    ['#coffee:1 #walk #mood:3', '#coffee:2 #walk #mood:3', '#coffee:1 #walk #mood:5', '#coffee:2 #walk #mood:5'],
    ['#sleep:7', '#sleep:7.5', '#sleep:10', '#sleep:10'],
    ['', '#mood:4', '#mood:3', '#mood:4'],
    ['#mood:4', '#mood:4 #walk', '#mood:4 #coffee:1', '#mood:4 #walk #coffee:1'],
  ])('from %s, %s and %s make %s', (base, a, b, merged) => expect(merge3(base, a, b)).toBe(merged));
});

describe('what can be checked in', () => {
  it('takes a number however it is typed', () => {
    expect(['7.5', '7,5', ' 7:30 ', '8', '.5', '0', '', ' '].map(readNumber)).toEqual([7.5, 7.5, 7.5, 8, 0.5, 0, null, null]);
    expect(['a lot', '7:90', '-3', '1.2.3', '1e9'].map(readNumber)).toEqual(Array(5).fill(undefined));
  });

  it('stands in the note of a bullet, and reads back the same', () => {
    expect(walk).toEqual({ id: 'walk', key: 'walk', name: 'walk', kind: 'yes', unit: '', goal: { most: false, n: 3, per: 'week' } });
    expect(sleep).toMatchObject({ kind: 'number', unit: 'h', goal: null });
    for (const c of [mood, walk, coffee, sleep, check('#weight number in kg, at most 80.5 a day'), check('#count yes or no', 'Count'), check('#number count')]) {
      expect(readCheckIn({ id: c.id, text: c.name, note: noteOf(c) })).toEqual(c);
    }
    // Written by hand, without any of it.
    expect(readCheckIn({ id: 'x', text: 'Cold *shower*', note: '' })).toMatchObject({ key: 'cold-shower', name: 'Cold shower', kind: 'yes', goal: null });
  });

  it('keeps its tag when it gets another name, and never shares one', () => {
    const o = device();
    o.run(addTo(o, CHECK_INS, [{ text: 'Café au lait', note: '#cafe-au-lait count', children: [] }]).drafts);
    const [c] = checkIns(o);
    o.run([{ t: 'text', id: c!.id, f: 'text', base: c!.name, v: 'Coffee' }]);
    expect(checkIns(o)[0]).toMatchObject({ name: 'Coffee', key: 'cafe-au-lait' });
    expect(newKey(o, 'Café au lait!')).toBe('cafe-au-lait-2');
    expect(newKey(o, '🙂')).toBe('check');
    expect(fold(newKey(o, 'Größe'))).toBe(newKey(o, 'Größe'));
    // One made on another device with the same tag is the same one.
    o.run(addTo(o, CHECK_INS, [{ text: 'Coffee', note: '#cafe-au-lait yes or no', children: [] }], 'last').drafts);
    expect(checkIns(o)).toHaveLength(1);
    // Where the list is does not count as a day.
    expect(journal(o)).toEqual([]);
    o.run(openList(o, TODAY));
    expect(o.children(JOURNAL)).toEqual([CHECK_INS, TODAY]);
  });
});

describe('looking back', () => {
  it('takes a day without a check for a no, once it is in use', () => {
    const list = days(['#mood:3', '#mood:4', '#mood:2 #walk', '', '#mood:3 #walk', '#mood:1']);
    expect([...historyOf(list, walk, TODAY)]).toEqual([[dayAgo(1), 0], [dayAgo(2), 1], [dayAgo(4), 1]]);
    expect([...historyOf(list, mood, TODAY).values()]).toEqual([3, 4, 2, 3, 1]);
    // Of a number that was not filled in nobody knows what it was.
    expect([...historyOf(days(['#walk', '#walk', '#sleep:8']), sleep, TODAY)]).toEqual([[dayAgo(2), 8]]);
  });

  it('counts for a goal by the day, and by the week from the day it starts', () => {
    expect([weekOf(TODAY, 1), weekOf(TODAY, 0), weekOf(TODAY, 3)]).toEqual(['2026-12-21', '2026-12-20', TODAY]);
    const list = days(['#walk #coffee:2', '#walk #coffee:4', '#walk', ...Array(20).fill('#walk #coffee:3')]);
    const [walks, coffees] = [historyOf(list, walk, TODAY), historyOf(list, coffee, TODAY)];
    expect([soFar(walks, walk.goal!, TODAY, 1), soFar(walks, walk.goal!, TODAY, 0)]).toEqual([3, 4]);
    expect(soFar(coffees, coffee.goal!, TODAY, 1)).toBe(2);
    expect(keptIn(coffees, coffee.goal!, TODAY, 1)).toEqual({ kept: 21, of: 22 });
    // From December 1st, a Tuesday: that week began halfway, and this one is not over.
    expect(keptIn(walks, walk.goal!, TODAY, 1)).toEqual({ kept: 2, of: 2 });
  });

  it('gives every number a color from 1 to 5', () => {
    const level = levels(new Map([['a', 0], ['b', 1], ['c', 2], ['d', 4]]), 'count');
    expect([0, 1, 2, 3, 4, 9].map(level)).toEqual([1, 2, 3, 4, 5, 5]);
    expect([1, 3, 5].map(levels(new Map(), 'faces'))).toEqual([1, 3, 5]);
    expect([0, 1].map(levels(new Map([['a', 1]]), 'yes'))).toEqual([1, 5]);
    const hours = levels(new Map([['a', 6], ['b', 7], ['c', 8]]), 'number');
    expect([6, 7, 8].map(hours)).toEqual([1, 3, 5]);
  });

  it('names a difference only when it is clear', () => {
    const good = days(Array.from({ length: 41 }, (_, i) => (i % 2 ? `#mood:${4 + (i % 4 === 1 ? 1 : 0)} #walk` : `#mood:${2 + (i % 4 ? 1 : 0)}`)));
    const found = clearest(good, mood, [mood, walk, sleep], TODAY)!;
    expect([found.by, found.with, found.without.toFixed(2)]).toEqual([walk, 4.5, '2.53']);
    expect(clearest(good.slice(0, 12), mood, [walk], TODAY)).toBeNull(); // too few days
    const same = days(Array.from({ length: 40 }, (_, i) => `#mood:${2 + (i % 3)}${i % 2 ? ' #walk' : ''}`));
    expect(clearest(same, mood, [walk], TODAY)).toBeNull();
    expect(clearest(good, walk, [mood, coffee], TODAY)).toBeNull();
  });
});
