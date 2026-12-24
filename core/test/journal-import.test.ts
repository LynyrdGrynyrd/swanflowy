import { describe, expect, it } from 'vitest';
import { addTo, CHECK_INS, checkIn, checkIns, fromJournalTable, fromText, isDay, JOURNAL, journal, noteOf, Outline, readTable, remove, ROOT } from '../src/index.ts';

const device = () => new Outline({ now: () => new Date(2026, 11, 23, 10).getTime() });
const load = (o: Outline, csv: string) => {
  const { drafts, ...rest } = fromJournalTable(o, csv);
  o.run(drafts);
  return rest;
};
const days = (o: Outline) => journal(o).map((d) => [d.day, o.get(d.day)!.note, ...d.written.map((n) => n.text)]);
const kinds = (o: Outline) => checkIns(o).map((c) => `${c.name}: ${noteOf(c)}`);

describe('a table', () => {
  it('is read with quotes, line breaks, and other characters between the cells', () => {
    expect(readTable('\ufeffa,b\r\n"1,5","say ""hi""\nthere"\r\n\r\n')).toEqual([['a', 'b'], ['1,5', 'say "hi"\nthere']]);
    expect(readTable('a;b;c\n1,5;;x')).toEqual([['a', 'b', 'c'], ['1,5', '', 'x']]);
    expect(readTable('"a, b"\tc\n1\t2')).toEqual([['a, b', 'c'], ['1', '2']]);
  });
});

describe('a journal from a table', () => {
  const CSV = `date,Mood,"Coffee (count, at most 3 a day)",Walk,Sleep,Weather,text
2026-12-20,4,2,yes,7:30,Rain,"Tiles
Soup"
2026-12-22,2,0,no,6,,
2026-12-21 08:00:00,,,x,,,
21/12/2026,1,1,yes,1,,lost`;

  it('makes the days and the check-ins, and undoes in one step', () => {
    const o = device();
    expect(load(o, CSV)).toEqual({ days: 3, skipped: 1 });
    expect(kinds(o)).toEqual(['Mood: #mood faces', 'Coffee: #coffee count, at most 3 a day', 'Walk: #walk yes or no', 'Sleep: #sleep number']);
    expect(days(o)).toEqual([
      ['2026-12-22', '#mood:2 #coffee:0 #sleep:6'], ['2026-12-21', '#walk'],
      ['2026-12-20', '#mood:4 #coffee:2 #walk #sleep:7.5', 'Weather: Rain', 'Tiles', 'Soup'],
    ]);
    expect(o.children(JOURNAL)).toEqual([CHECK_INS, '2026-12-22', '2026-12-21', '2026-12-20']);
    o.undo();
    expect([days(o), kinds(o)]).toEqual([[], []]);
  });

  it('leaves what is there as it is, also the second time', () => {
    const o = device();
    o.run(addTo(o, CHECK_INS, [{ text: 'How I feel', note: '#mood faces', children: [] }], 'last').drafts);
    const [mood] = checkIns(o);
    o.run(checkIn(o, '2026-12-20', mood!, 1));
    o.run(addTo(o, '2026-12-20', fromText('Soup')).drafts);
    o.run(checkIn(o, '2026-12-23', mood!, 5));
    load(o, CSV);
    expect(kinds(o)[0]).toBe('How I feel: #mood faces');
    expect(kinds(o)).toHaveLength(4);
    expect(days(o)[3]).toEqual(['2026-12-20', '#mood:1 #coffee:2 #walk #sleep:7.5', 'Soup', 'Weather: Rain', 'Tiles']);
    expect(o.children(JOURNAL).filter(isDay)).toEqual(['2026-12-23', '2026-12-22', '2026-12-21', '2026-12-20']);
    expect(fromJournalTable(o, CSV).drafts).toEqual([]);
  });

  it('puts new days between others, and brings back what is in the trash', () => {
    const o = device();
    load(o, 'date,text\n2026-12-01,a\n2026-12-10,b\n2026-12-20,c');
    o.run(remove(o, ['2026-12-10']));
    load(o, 'date,text\n2026-12-05,d\n2026-12-06,e\n2026-12-10,f\n2026-12-15,g\n2026-12-25,h');
    expect(days(o).map(([day, , ...text]) => `${day!.slice(-2)}${text.join('')}`)).toEqual(['25h', '20c', '15g', '10bf', '06e', '05d', '01a']);
    expect(o.children(JOURNAL)).toEqual(days(o).map(([day]) => day));
    o.run(remove(o, [JOURNAL]));
    load(o, 'date,text\n2026-12-20,i');
    expect(days(o)).toHaveLength(7);
    expect(o.children(ROOT)).toEqual([JOURNAL]);
  });

  it('adds up counts of the same day, and says what is wrong', () => {
    const o = device();
    load(o, 'Date;Tea\n2026-12-20;2\n2026-12-20;1,5\n2026-12-20;3');
    expect(days(o)).toEqual([['2026-12-20', '#tea:2']]); // "1,5" makes it a number, and one is enough of those
    load(o, 'date,Water\n2026-12-20,2\n2026-12-20,3');
    expect(days(o)).toEqual([['2026-12-20', '#tea:2 #water:5']]);
    load(o, 'date,Mood (faces),Nap,nap,☕\n2026-12-21,0,1,1,2\n2026-12-22,9,,x,1');
    expect(days(o).slice(0, 2)).toEqual([['2026-12-22', '#mood:5 #nap #check:1'], ['2026-12-21', '#nap #check:2']]);
    expect(() => load(o, 'day,Mood\n2026-12-20,3')).toThrow('one has to be “date”');
    expect(() => load(o, '')).toThrow('date');
  });
});
