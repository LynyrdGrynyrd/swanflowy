import { describe, expect, it } from 'vitest';
import {
  addTo, agenda, checkIn, checkIns, CHECK_INS, fromText, GOALS, mirror, MOMENTS, nodeLink, openList, Outline, remove, ROOT, startYear, toAsk, toText, VALUES, yearToEnd,
  type Tree,
} from '../src/index.ts';
import { MemoryServer, settle } from './memory-server.ts';

const on = (day: string) => new Date(`${day}T10:00:00`);
const DECEMBER = on('2026-12-28');

/** An outline where everything is written on the day that `clock` says. */
function device(day = '2026-03-01') {
  const clock = { now: on(day) };
  const o = new Outline({ now: () => clock.now.getTime() });
  const dated = (trees: Tree[]): Tree[] => trees.map((t) => ({ ...t, created: clock.now.getTime(), children: dated(t.children) }));
  const write = (to: string, text: string) => {
    const made = addTo(o, to, dated(fromText(text)));
    o.run(made.drafts);
    return made.ids[0]!;
  };
  const show = (page: string) => toText(o, o.children(page));
  const find = (text: string) => [...o.walk()].find((n) => n.text === text)!.id;
  return { o, clock, write, show, find, start: (page: string, withCopy: boolean, now = DECEMBER) => o.run(startYear(o, page, withCopy, now)) };
}
const PAGE = `
- ## Mine
  - [ ] Run 10 km @2026-12-31
  - [x] Read twelve books
    > Seven of them were long
- ## Ours 2026
  - A week in the mountains`;

describe('a new year for goals and values', () => {
  it('puts what was there under its year, as it was, and begins with the headings', () => {
    const { o, write, show, find, start } = device();
    write(GOALS, PAGE);
    const before = o.children(GOALS).map((id) => [id, o.get(id)!.order]);
    const rows = [...o.walk(GOALS)];
    const old = show(GOALS);
    start(GOALS, false);
    expect(show(GOALS)).toBe(`- ## Mine\n  - \n- ## Ours 2027\n  - \n- 2026\n${old.replace(/^/gm, '  ')}`);
    const year = o.get(find('2026'))!;
    expect(year.collapsed).toBe(true);
    expect(o.children(year.id)).toEqual(before.map(([id]) => id));
    for (const { parent, order, st, updated, ...rest } of rows) expect(o.get(rest.id)).toMatchObject(rest);
    // One undo, and it is as if nothing happened.
    o.undo();
    expect(show(GOALS)).toBe(old);
    expect(o.children(GOALS).map((id) => [id, o.get(id)!.order])).toEqual(before);
    o.redo();
    expect(show(GOALS)).toContain('- 2026');
  });

  it('or with a copy, that has nothing of what is over, and does not lead back to the old year', () => {
    const { o, write, show, find, start } = device();
    const house = write(ROOT, 'House');
    write(VALUES, `- ## Mine\n  - Patience @2026-06-01 09:00 every week\n    > since @2026-01-01\n    > Deadline @2026-08-01\n  - [x] Finish the book\n  - See [House](${nodeLink(house)})\n- ## Ours`);
    const patience = [...o.walk(VALUES)].find((n) => n.text.startsWith('Patience'))!.id;
    write(find('Ours'), `See [it](${nodeLink(patience)})`);
    o.run(addTo(o, find('Ours'), [{ mirrorOf: patience, children: [] }, { mirrorOf: house, children: [] }]).drafts);
    const old = show(VALUES);
    start(VALUES, true);
    const [mine, ours, year] = o.children(VALUES) as [string, string, string];
    expect(toText(o, [year])).toBe(`- 2026\n${old.replace(/^/gm, '  ')}`);
    const copy = o.children(mine)[0]!;
    expect(toText(o, [mine])).toBe(`- ## Mine\n  - Patience\n    > since\n  - See [House](${nodeLink(house)})`);
    expect(o.get(o.children(ours)[0]!)!.text).toBe(`See [it](${nodeLink(copy)})`);
    expect(o.children(ours).slice(1).map((id) => o.get(id)!.mirrorOf)).toEqual([copy, house]);
    // It is not due twice.
    const { overdue, today, later } = agenda(o, DECEMBER);
    expect([...overdue, ...today, ...later].length).toBe(1);
    // Changing the copy leaves the old one alone.
    o.run([{ t: 'text', id: copy, f: 'text', base: 'Patience', v: 'More patience' }]);
    expect(o.get(patience)!.text).toBe('Patience @2026-06-01 09:00 every week');
  });

  it('is done once a year, with the last year above the ones before', () => {
    const { o, clock, write, show, find, start } = device();
    write(GOALS, '- ## Mine\n  - Run 10 km');
    start(GOALS, false);
    const once = show(GOALS);
    for (const day of ['2026-12-28', '2027-01-03', '2027-06-30']) {
      expect(yearToEnd(o, GOALS, on(day))).toBeNull();
      start(GOALS, false, on(day));
    }
    expect(show(GOALS)).toBe(once);
    clock.now = on('2027-02-01');
    write(find('Mine'), 'Swim');
    expect(yearToEnd(o, GOALS, on('2027-02-02'))).toBeNull();
    // What is written down on the page itself stays above the years that are over.
    write(GOALS, 'Sleep more');
    expect(o.children(GOALS).map((id) => o.get(id)!.text)).toEqual(['Mine', 'Sleep more', '2026']);
    start(GOALS, false, on('2028-01-05'));
    expect(show(GOALS)).toBe('- ## Mine\n  - \n- 2027\n  - ## Mine\n    - \n    - Swim\n  - Sleep more\n- 2026\n  - ## Mine\n    - Run 10 km');
  });

  it('knows which year it is about, and when there is nothing to put away', () => {
    const { o, clock, write, find } = device('2027-01-05');
    const at = (day: string) => yearToEnd(o, GOALS, on(day));
    expect(at('2027-01-06')).toBeNull(); // no such page
    write(GOALS, '- ## Mine\n  - \n- ## Ours');
    expect(at('2027-01-06')).toBeNull(); // nothing on it
    // Written in January, it is not for the year before.
    write(find('Mine'), 'Run 10 km');
    expect(at('2027-01-06')).toBe(2027);
    clock.now = on('2026-11-05');
    write(find('Mine'), 'Read more');
    expect([at('2026-12-28'), at('2027-01-06'), at('2027-08-01')]).toEqual([2026, 2026, 2027]);
    o.run(remove(o, [GOALS]));
    expect(at('2027-01-06')).toBeNull();
    expect(startYear(o, GOALS, true, on('2027-01-06'))).toEqual([]);
  });

  it('understands who did it by hand', () => {
    const { o, write, show, start } = device();
    write(VALUES, '- ## Ours 2027\n  - Dinner at the table\n- ## Ours 2026\n  - Go outside');
    expect(yearToEnd(o, VALUES, DECEMBER)).toBeNull();
    expect(yearToEnd(o, VALUES, on('2027-01-03'))).toBeNull();
    start(VALUES, true, on('2027-12-27'));
    expect(show(VALUES)).toBe('- ## Ours 2028\n  - Dinner at the table\n- 2027\n  - ## Ours 2027\n    - Dinner at the table\n- ## Ours 2026\n  - Go outside');
  });

  it('loses nothing when two devices do it, or when it is undone after another one wrote there', () => {
    const [a, b] = [device(), device()];
    const server = new MemoryServer(() => on('2027-02-01').getTime());
    const sync = (...all: Outline[]) => { for (const o of [...all, ...all]) settle(o, server); };
    a.write(GOALS, '- ## Mine\n  - Run 10 km\n  - Read more');
    sync(a.o, b.o);
    a.clock.now = b.clock.now = DECEMBER;
    a.start(GOALS, false);
    b.write(b.find('Mine'), 'Written on the other one');
    b.start(GOALS, true);
    sync(a.o, b.o);
    expect(a.show(GOALS)).toBe(b.show(GOALS));
    for (const text of ['Run 10 km', 'Read more', 'Written on the other one']) {
      const all = [...b.o.walk(GOALS)].filter((n) => n.text === text);
      expect(all).toHaveLength(2); // the old one and the copy
      expect(all.some((n) => b.o.ancestors(n.id).some((up) => up.text === '2026'))).toBe(true);
    }
    b.o.undo();
    sync(b.o, a.o);
    expect(a.show(GOALS)).toBe(b.show(GOALS));
    expect([...a.o.walk(GOALS)].map((n) => n.text)).toEqual(expect.arrayContaining(['Run 10 km', 'Read more', 'Written on the other one']));
  });

  it('leaves the goals of check-ins and the days alone', () => {
    const { o, write, start } = device();
    write(CHECK_INS, '- Walk\n  > #walk yes or no, at least 3 a week');
    o.run(checkIn(o, '2026-12-27', checkIns(o)[0]!, 1));
    write(GOALS, '- Run 10 km');
    const before = JSON.stringify([checkIns(o), [...o.walk('journal')]]);
    start(GOALS, true);
    expect(JSON.stringify([checkIns(o), [...o.walk('journal')]])).toBe(before);
  });
});

describe('the one thing that Today asks', () => {
  it('nothing, as long as there is nothing', () => {
    const { o, write } = device('2026-12-28');
    expect(toAsk(o, DECEMBER)).toBeNull();
    write('inbox', '- [ ] Call Ana @2026-12-28');
    write(GOALS, '- ## Mine\n  - ');
    write(MOMENTS, 'Kim');
    expect(toAsk(o, DECEMBER)).toBeNull();
  });

  it('offers the new year from late December through January, one page at a time', () => {
    const { o, write, start } = device();
    write(GOALS, 'Run 10 km');
    write(VALUES, 'Patience');
    const asked = (day: string, ...off: string[]) => toAsk(o, on(day), new Set(off));
    expect(['2026-12-25', '2026-12-26', '2027-01-31', '2027-02-01'].map((day) => asked(day)?.about)).toEqual([undefined, 'year', 'year', undefined]);
    expect(asked('2027-01-01')).toEqual({ about: 'year', key: 'goals-2026', page: GOALS, year: 2026 });
    expect(asked('2027-01-01', 'goals-2026')).toMatchObject({ page: VALUES });
    expect(asked('2027-01-01', 'goals-2026', 'values-2026')).toBeNull();
    // Another year is another question.
    expect(asked('2027-12-30', 'goals-2026')).toMatchObject({ key: 'goals-2027' });
    start(GOALS, false);
    expect(asked('2027-01-01')).toMatchObject({ page: VALUES });
    start(VALUES, true);
    expect(asked('2027-01-01')).toBeNull();
  });

  it('asks about a moment with who was quiet the longest, after a month, and only one a day', () => {
    const { o, clock, write } = device('2026-06-01');
    const [kim, sam] = [write(MOMENTS, 'Kim'), write(MOMENTS, 'Sam')];
    const asked = (day: string, ...off: string[]) => toAsk(o, on(day), new Set(off));
    // Somebody new is not asked about from the first day.
    expect(asked('2026-06-20')).toBeNull();
    expect(asked('2026-07-05')).toEqual({ about: 'moment', key: kim });
    clock.now = on('2026-07-05');
    write(kim, 'First tooth');
    expect(asked('2026-07-05')).toBeNull();
    expect(asked('2026-07-06')).toEqual({ about: 'moment', key: sam });
    expect(asked('2026-08-20')).toEqual({ about: 'moment', key: sam });
    expect(asked('2026-07-06', sam)).toBeNull();
    expect(asked('2026-09-01', sam)).toEqual({ about: 'moment', key: kim });
    // The new year goes first.
    write(GOALS, 'Run 10 km');
    expect(asked('2026-12-28')!.about).toBe('year');
    o.run(remove(o, [MOMENTS]));
    expect(asked('2026-09-01')).toBeNull();
  });

  it('counts a month from when the moment happened, even if more was written about it today', () => {
    const { o, clock, write } = device('2026-03-01');
    const kim = write(MOMENTS, 'Kim');
    clock.now = on('2026-06-10');
    write(kim, '- First steps @2026-05-01 18:00 @2026-06-10\n  - In the garden');
    expect(toAsk(o, clock.now)).toEqual({ about: 'moment', key: kim });
    write(kim, 'Waved @2026-06-09');
    expect(toAsk(o, clock.now)).toBeNull();
  });

  it('looks back on the first valid day in a moment, also when that day is in its note', () => {
    const { o, clock, write } = device('2026-09-09');
    const kim = write(MOMENTS, 'Kim');
    const steps = write(kim, 'First steps @2024-02-31 @2024-09-10 12:00 @2024-09-11');
    const tooth = write(kim, 'First tooth\n  > At home @2023-09-10');
    clock.now = on('2026-09-10');
    expect(toAsk(o, clock.now)).toMatchObject({ about: 'past', past: [{ day: '2024-09-10', id: steps }, { day: '2023-09-10', id: tooth }] });
    expect(toAsk(o, on('2026-09-11'))).toBeNull();
  });

  it('uses the words of a mirror and the person on whose page they appear', () => {
    const { o, write } = device('2026-09-09');
    const kim = write(MOMENTS, 'Kim');
    const steps = write(ROOT, 'First steps @2024-09-10');
    const copy = mirror(o, steps, kim, null);
    o.run(copy.drafts);
    expect(toAsk(o, on('2026-09-10'))).toMatchObject({ about: 'past', past: [{ day: '2024-09-10', id: copy.id, written: [o.get(steps)] }] });
    // A deletion from a device that had not seen the mirror yet.
    o.run([{ t: 'set', id: steps, f: 'deleted', v: on('2026-09-10').getTime() }]);
    expect(toAsk(o, on('2026-09-10'))).toBeNull();
  });

  it('shows what was written on this date in earlier years, when it has nothing to ask', () => {
    const { o, clock, write } = device();
    const past = (day: string) => {
      const ask = toAsk(o, on(day));
      return ask?.about === 'past' ? ask.past.map((p) => [p.day, p.id, ...p.written.map((n) => n.text)]) : ask;
    };
    write(CHECK_INS, '- Walk\n  > #walk yes or no');
    const walk = checkIns(o)[0]!;
    o.run(checkIn(o, '2024-09-10', walk, 1));
    o.run(checkIn(o, '2025-09-10', { key: 'gone', kind: 'yes' }, 1));
    expect(past('2026-09-10')).toEqual([['2024-09-10', '2024-09-10']]);
    // What was written says more than that there was a walk.
    write('2023-09-10', 'The first apples');
    expect(past('2026-09-10')).toEqual([['2023-09-10', '2023-09-10', 'The first apples']]);
    clock.now = on('2025-09-10');
    const kim = write(MOMENTS, 'Kim');
    const steps = write(kim, 'First steps');
    clock.now = on('2026-09-09');
    write(kim, 'Something else');
    expect(past('2026-09-10')).toEqual([['2025-09-10', steps, 'First steps'], ['2023-09-10', '2023-09-10', 'The first apples']]);
    // Neither today itself nor another date.
    write('2026-09-10', 'Today');
    expect([past('2023-09-10'), past('2026-09-11')]).toEqual([null, null]);
    for (const year of [2018, 2019, 2020]) write(`${year}-09-10`, String(year));
    expect(past('2026-09-10')).toHaveLength(3);
    o.run(remove(o, ['journal', MOMENTS]));
    expect(past('2026-09-10')).toBeNull();
    o.run(openList(o, 'journal'));
    expect(past('2026-09-10')).not.toBeNull();
  });
});
