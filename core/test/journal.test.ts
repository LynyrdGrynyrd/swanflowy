import { describe, expect, it } from 'vitest';
import {
  addDays, addTo, agenda, byWeekday, CHECK_INS, checkedOn, checkIn, checkIns, clearest, fold, formatDate, fromText, GOALS, historyOf, INBOX, indent, isDay, isMoments, isOnlyCheckIns, JOURNAL, journal, keptIn, lately, layout, levels, makePlan, merge3, MOMENTS,
  newKey, noteOf, openList, outdent, Outline, parseQuery, planOf, purge, readCheckIn, readDay, readNumber, remove, restore, ROOT, search, shift, soFar, streak, tagsIn, toText, trend, undoCheckIns, VALUES, valuesOf, weekOf, type CheckIn, type Day,
} from '../src/index.ts';
import { MemoryServer, settle } from './memory-server.ts';

const NOW = new Date(2026, 11, 23, 10, 0); // a Wednesday
const TODAY = '2026-12-23';
const check = (note: string, text = note.match(/#(\w+)/)![1]!): CheckIn => readCheckIn({ id: text, text, note });
const mood = check('#mood faces');
const walk = check('#walk yes or no, at least 3 a week');
const coffee = check('#coffee count, at most 3 a day');
const sleep = check('#sleep number in h');
const device = () => new Outline({ now: () => NOW.getTime() });
const text = (o: Outline) => toText(o, o.children(ROOT));
const dayAgo = (n: number) => formatDate(addDays(NOW, -n));
/** Days from their notes, today first. */
const days = (notes: string[]): Day[] =>
  notes.map((note, i) => ({ day: dayAgo(i), values: valuesOf({ note } as never), written: [] })).filter((d) => d.values.size);

describe('the plan of a day', () => {
  it('says nothing about the day: with only that, it is as empty as before', () => {
    const o = device();
    o.run(checkIn(o, dayAgo(5), walk, 1));
    const before = journal(o);
    for (const day of [dayAgo(2), TODAY, dayAgo(-1)]) {
      o.run(makePlan(o, day));
      o.run(addTo(o, planOf(day), fromText('9-10 Report\n11-12 Mail')).drafts);
      expect(readDay(o, day)).toMatchObject({ day, written: [] });
      expect(readDay(o, day).values.size).toBe(0);
    }
    expect(journal(o)).toEqual(before);
    // Not checking "yes" on a day that has something else means no, and this is nothing else.
    expect([...historyOf(journal(o), walk, TODAY)]).toEqual([[dayAgo(5), 1]]);
    // What is written next to it counts as always, and a mirror of a plan does not.
    o.run(addTo(o, dayAgo(2), [...fromText('Rain'), { mirrorOf: planOf(TODAY), children: [] }]).drafts);
    expect(readDay(o, dayAgo(2)).written.map((n) => n.text)).toEqual(['Rain']);
    expect([...historyOf(journal(o), walk, TODAY)]).toEqual([[dayAgo(2), 0], [dayAgo(5), 1]]);
  });
});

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

  it('takes back an older check-in by itself, whatever was checked in after it', () => {
    const undone = (base: string, v: string, note: string) => {
      const o = device();
      o.run([...openList(o, TODAY), { t: 'text', id: TODAY, f: 'note', base: '', v: note }]);
      o.run([undoCheckIns(o, { t: 'text', id: TODAY, f: 'note', base, v })]);
      return o.get(TODAY)!.note;
    };
    expect(undone('#coffee:3', '', '#coffee:3 #mood:4')).toBe('#mood:4');
    expect(undone('#mood:2 #coffee:3', '#mood:2 #coffee:1', '#mood:2 #coffee:3 #walk')).toBe('#mood:2 #coffee:1 #walk');
    expect(undone('#mood:2', '#mood:2 #walk', '#mood:5')).toBe('#mood:5 #walk');
    expect(undone('#coffee:3', '#coffee:1', '#coffee:4 #walk')).toBe('#coffee:4 #walk');
    // Words are not its business.
    const words = { t: 'text', id: TODAY, f: 'note', base: 'Rain #walk', v: 'Sun' } as const;
    expect(undoCheckIns(device(), words)).toBe(words);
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
    for (const o of [a, b, a]) settle(o, server);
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
    settle(b, server);
    a.run(checkIn(a, TODAY, mood, 4));
    settle(a, server);
    a.undo();
    settle(a, server);
    settle(b, server);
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
    settle(o, server);
    o.run(purge(o, JOURNAL), { undo: false });
    settle(o, server);
    o.run(checkIn(o, TODAY, mood, 5));
    settle(o, server);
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
    for (const text of ['#sleep ', '#sleep:7.5 ']) {
      const query = parseQuery(text, NOW)!;
      expect(query.testInside(o.get(TODAY)!, query.parts), text).toBe(true);
    }
  });
});

describe('numbers in tags', () => {
  it.each([
    ['#coffee:1', '#coffee:2', '#coffee:3', '#coffee:3'],
    ['#coffee:1 #walk #mood:3', '#coffee:2 #walk #mood:3', '#coffee:1 #walk #mood:5', '#coffee:2 #walk #mood:5'],
    ['#sleep:7', '#sleep:7.5', '#sleep:10', '#sleep:10'],
    ['', '#mood:4', '#mood:3', '#mood:4'],
    ['#mood:4', '#mood:4 #walk', '#mood:4 #coffee:1', '#mood:4 #walk #coffee:1'],
    ['#coffee:1', '#coffee:1 #walk', '#coffee:2', '#coffee:2 #walk'],
  ])('from %s, %s and %s make %s', (base, a, b, merged) => expect(merge3(base, a, b)).toBe(merged));
});

describe('what can be checked in', () => {
  it('takes a number however it is typed', () => {
    expect(['7.5', '7,5', ' 7:30 ', '8', '.5', '0', '', ' '].map(readNumber)).toEqual([7.5, 7.5, 7.5, 8, 0.5, 0, null, null]);
    expect(['a lot', '7:90', '-3', '1.2.3', '1e9'].map(readNumber)).toEqual(Array(5).fill(undefined));
  });

  it('stands in the note of a bullet, and reads back the same', () => {
    expect(walk).toEqual({ id: 'walk', key: 'walk', name: 'walk', kind: 'yes', unit: '', question: '', goal: { most: false, n: 3, per: 'week' } });
    expect(sleep).toMatchObject({ kind: 'number', unit: 'h', goal: null });
    for (const c of [mood, walk, coffee, sleep, check('#weight number in kg, at most 80.5 a day'), check('#count yes or no', 'Count'), check('#number count')]) {
      expect(readCheckIn({ id: c.id, text: c.name, note: noteOf(c) })).toEqual(c);
    }
    // Written by hand, without any of it.
    expect(readCheckIn({ id: 'x', text: 'Cold *shower*', note: '' })).toMatchObject({ key: 'cold-shower', name: 'Cold shower', kind: 'yes', goal: null });
  });

  it('can be a question, whatever that says', () => {
    const story = readCheckIn({ id: 'x', text: 'Story', note: '#story words, at least 5 a week: What made today count: yes or no? At most 3 a day.' });
    expect(story).toMatchObject({ key: 'story', kind: 'words', unit: '', question: 'What made today count: yes or no? At most 3 a day.', goal: { most: false, n: 5, per: 'week' } });
    expect(noteOf(story)).toBe('#story words, at least 5 a week: What made today count: yes or no? At most 3 a day.');
    expect(check('#thanks words')).toMatchObject({ kind: 'words', question: '', goal: null });
    // Words can be counted too.
    expect(check('#novel number in words, at least 500 a day')).toMatchObject({ kind: 'number', unit: 'words', goal: { n: 500 } });
  });

  it('is answered by a bullet of the day with its tag', () => {
    const o = device();
    o.run(addTo(o, CHECK_INS, [{ text: 'Thanks', note: '#thanks words: What was good?', children: [] }]).drafts);
    const [thanks] = checkIns(o);
    o.run(addTo(o, TODAY, [{ text: 'Rain', children: [] }, { text: 'The sun', note: '#thanks', children: [] }]).drafts);
    expect([...readDay(o, TODAY).values]).toEqual([['thanks', 1]]);
    expect(journal(o)[0]!.written.map((n) => n.text)).toEqual(['Rain', 'The sun']);
    expect([...historyOf(journal(o), thanks!, TODAY)]).toEqual([[TODAY, 1]]);
    o.run(remove(o, [o.children(TODAY)[1]!]));
    expect(readDay(o, TODAY).values.size).toBe(0);
    // Without the question it is a tag like any other.
    expect(readDay(o, TODAY).written).toHaveLength(1);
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

describe('over a longer time', () => {
  const none = { most: true, n: 0, per: 'day' } as const;
  const daily = { most: false, n: 1, per: 'day' } as const;
  const run = (notes: string[], c: CheckIn, goal = c.goal!) => streak(historyOf(days(notes), c, TODAY), goal, TODAY, 1);

  it('counts days in a row, and does not hold today against anyone before it is over', () => {
    expect(run(['', '#walk', '#walk', '#coffee:1', '#walk', '#walk', '#walk'], walk, daily)).toEqual({ now: 2, longest: 3 });
    expect(run(['#walk', '#walk', '', '#walk'], walk, daily)).toEqual({ now: 2, longest: 2 });
    // Days without: nothing is known about the one in the middle, so it neither counts nor ends it.
    expect(run(['', '#walk', '#walk', '', '#walk', '#coffee:2'], coffee, none)).toEqual({ now: 3, longest: 3 });
    expect(run(['#coffee:1', '#walk', '#walk', '#coffee:2'], coffee, none)).toEqual({ now: 0, longest: 2 });
    expect(run([], walk, daily)).toEqual({ now: 0, longest: 0 });
  });

  it('counts weeks in a row, from the first whole one', () => {
    // Today is a Wednesday. Weeks start on Monday, and the first day is a Friday.
    const weeks = (w: string[]) => run([...w[0]!, ...w[1]!, ...w[2]!, ...w[3]!].map((x) => (x === 'x' ? '#walk' : '#coffee:1')), walk);
    expect(weeks(['...', 'x.x.x..', 'xxx....', 'x..'])).toEqual({ now: 2, longest: 2 });
    expect(weeks(['xxx', 'x.x.x..', 'xx.....', 'x..'])).toEqual({ now: 2, longest: 2 });
  });

  it('adds up minutes for a goal by the week, and takes the average of what is known for others', () => {
    const run = check('#run number in min, at least 150 a week');
    const list = days(['#run:30 #sleep:8', '', '#run:45 #sleep:6', '#sleep:7', '#run:60']);
    expect([...historyOf(list, run, TODAY).values()]).toEqual([30, 45, 0, 60]);
    // Monday to Wednesday, and the week before.
    expect(trend(historyOf(list, run, TODAY), run, 'week', TODAY, 1, 3)).toEqual([
      { from: '2026-12-07', to: '2026-12-13', value: null }, { from: '2026-12-14', to: '2026-12-20', value: 60 }, { from: '2026-12-21', to: '2026-12-27', value: 75 },
    ]);
    expect(trend(historyOf(list, sleep, TODAY), sleep, 'week', TODAY, 1, 2).map((w) => w.value)).toEqual([7, 7]);
    // A month is told by the week too, so that the goal means the same there.
    const [november, december] = trend(historyOf(list, run, TODAY), run, 'month', TODAY, 1, 2);
    expect(november).toEqual({ from: '2026-11-01', to: '2026-11-30', value: null });
    expect(december!.value).toBeCloseTo((135 / 4) * 7);
  });

  it('compares four weeks with the four before, and knows the days of the week', () => {
    const history = historyOf(days(Array.from({ length: 57 }, (_, i) => (i < 29 ? '#coffee:1' : '#coffee:2 #walk'))), coffee, TODAY);
    expect(lately(history, coffee, TODAY)).toEqual({ now: 1, before: 2 });
    expect(lately(new Map([...history].slice(0, 30)), coffee, TODAY)).toEqual({ now: 1, before: null });
    const friday = days(Array.from({ length: 30 }, (_, i) => `#coffee:${addDays(NOW, -i).getDay() === 5 ? 3 : 0}`));
    expect(byWeekday(historyOf(friday, coffee, TODAY))).toEqual([0, 0, 0, 0, 0, 3, 0]);
    expect(byWeekday(historyOf(friday.slice(0, 20), coffee, TODAY))).toBeNull();
  });
});

describe('goals, values and moments', () => {
  it('shows the newest moment first, keeping same-day and nested bullets in their own order', () => {
    const o = device();
    const kim = addTo(o, MOMENTS, [{ text: 'Kim', children: [] }]);
    o.run(kim.drafts);
    const person = kim.ids[0]!;
    const moments = [
      { text: 'Beach @2025-06-03 08:00 @2027-06-10', children: [{ text: 'Sand @2021-03-08', children: [] }, { text: 'Sea', children: [] }] },
      { text: 'Park @2025-06-03 17:00', children: [] },
      { text: 'Home', created: NOW.getTime(), children: [] },
      { text: 'Trip', note: 'Left @2026-01-01', children: [] },
    ];
    const made = addTo(o, person, moments);
    o.run(made.drafts);
    const before = [...o.children(person)];
    const shown = (id: string) => layout(o, id, { showDone: true }).rows.map((r) => o.get(r.cid)!.text.split(' ')[0]);
    expect(shown(person)).toEqual(['Home', 'Trip', 'Beach', 'Sand', 'Sea', 'Park']);
    expect(o.children(person)).toEqual(before);
    const elsewhere = addTo(o, ROOT, [{ text: 'Trips', children: moments }]);
    o.run(elsewhere.drafts);
    expect(shown(elsewhere.ids[0]!)).toEqual(['Beach', 'Sand', 'Sea', 'Park', 'Home', 'Trip']);
  });

  function momentsByDay() {
    const o = device();
    o.run(addTo(o, MOMENTS, fromText('Kim')).drafts);
    const person = o.children(MOMENTS)[0]!;
    const made = addTo(o, person, fromText('Beach @2026-06-01\nHome @2026-06-02\nPark @2026-06-01'));
    o.run(made.drafts);
    const [beach, home, park] = made.ids as [string, string, string];
    return { o, person, beach, home, park };
  }

  it('takes only the visible moments below the one moved out in a search', () => {
    const { o, person, beach, home, park } = momentsByDay();
    const result = search(o, ROOT, parseQuery('Beach OR Home OR Park')!, true);
    const shown = layout(o, ROOT, { showDone: true, search: result }).rows.map((r) => r.id);
    expect(shown).toEqual([MOMENTS, person, home, beach, park]);
    o.run(outdent(o, [beach], person, (id) => shown.includes(id)));
    expect(o.children(person)).toEqual([home]);
    expect(o.children(beach)).toEqual([park]);
  });

  it('keeps the stored order when a shift would cross to another day', () => {
    const { o, person, beach, home } = momentsByDay();
    expect(shift(o, [beach], -1, null)).toEqual([]);
    expect(shift(o, [home], 1, null)).toEqual([]);
    expect(shift(o, [home, beach], 1, null)).toEqual([]);
    // A board keeps the columns in the order the writer chose.
    o.run([{ t: 'set', id: person, f: 'view', v: 'board' }]);
    o.run(shift(o, [beach], 1, null));
    expect(o.children(person)[0]).toBe(home);
  });

  it('uses the moment above on screen for indenting and moving within a day', () => {
    const { o, person, beach, home, park } = momentsByDay();
    o.run(indent(o, [beach]));
    expect(o.get(beach)!.parent).toBe(home);
    o.undo();
    o.run(shift(o, [park], -1, null));
    expect(layout(o, person, { showDone: true }).rows.map((r) => r.id)).toEqual([home, park, beach]);
    o.undo();
    const detail = addTo(o, home, fromText('In the morning'));
    o.run(detail.drafts);
    o.run(shift(o, detail.ids, 1, home));
    expect(o.get(detail.ids[0]!)!.parent).toBe(beach);
  });

  it('are lists that every device makes alike, with the newest moment first', () => {
    const [a, b] = [device(), device()];
    const server = new MemoryServer();
    a.run(addTo(a, GOALS, [{ text: 'Run 10 km', children: [] }]).drafts);
    b.run(addTo(b, GOALS, [{ text: 'Read more', children: [] }]).drafts);
    b.run(addTo(b, MOMENTS, [{ text: 'Kim', children: [] }]).drafts);
    const kim = b.children(MOMENTS)[0]!;
    for (const t of ['First steps', 'First word']) b.run(addTo(b, kim, [{ text: t, children: [] }]).drafts);
    for (const t of ['Kind', 'Curious']) b.run(addTo(b, VALUES, [{ text: t, children: [] }]).drafts);
    settle(a, server); settle(b, server); settle(a, server);
    expect(text(a)).toBe(text(b));
    expect(a.children(GOALS)).toHaveLength(2);
    expect(a.children(kim).map((id) => a.get(id)!.text)).toEqual(['First word', 'First steps']);
    expect(a.children(VALUES).map((id) => a.get(id)!.text)).toEqual(['Kind', 'Curious']);
    expect([isMoments(a, kim), isMoments(a, MOMENTS), isMoments(a, INBOX)]).toEqual([true, false, false]);
    // The page can go, and comes back with what was on it.
    a.run(remove(a, [GOALS]));
    expect(a.children(ROOT)).not.toContain(GOALS);
    a.run(openList(a, GOALS));
    expect(a.children(GOALS)).toHaveLength(2);
    a.run(remove(a, [kim]));
    a.run(restore(a, kim));
    expect(isMoments(a, kim)).toBe(true);
  });
});
