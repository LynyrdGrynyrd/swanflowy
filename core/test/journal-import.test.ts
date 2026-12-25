import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  addTo, CHECK_INS, checkIn, checkIns, fromJournalTable, fromText, isDay, JOURNAL, journal, makePlan, noteOf, openDays, Outline, planOf, readTable, remove, ROOT, toJournalTable, toText, type Tree,
} from '../src/index.ts';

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

describe('a journal to a table', () => {
  it('has a column for each check-in and question, and the first day on top', () => {
    const o = device();
    o.run(addTo(o, CHECK_INS, [
      { text: 'How I feel', note: '#mood faces', children: [] }, { text: 'Coffee', note: '#coffee count, at most 3 a day', children: [] }, { text: 'Walk', note: '#walk yes or no', children: [] },
      { text: 'Thanks', note: '#thanks words: What was good, "really"?', children: [] },
    ], 'last').drafts);
    o.run(addTo(o, '2026-12-21', [...fromText('- Tiles\n  - blue\n- [ ] Soup\n  > hot'), { text: 'The sun', note: '#thanks', children: [] }]).drafts);
    const files = [{ id: 'f', name: 'voice.webm', type: 'audio/webm', size: 1, hash: '0'.repeat(64) }];
    o.run(addTo(o, '2026-12-22', [{ text: '', files, note: '#thanks', children: [] }, { text: '', files, children: [] }]).drafts);
    o.run([{ t: 'text', id: '2026-12-21', f: 'note', base: '', v: '#mood:4 #walk #vacation at the sea' }]);
    for (const c of checkIns(o).slice(1, 2)) o.run(checkIn(o, '2026-12-20', c, 2));
    const table = readTable(toJournalTable(o));
    expect(table).toEqual([
      ['date', 'How I feel (#mood faces)', 'Coffee (count, at most 3 a day)', 'Walk (yes or no)', 'Thanks (words: What was good, "really"?)', 'text'],
      ['2026-12-20', '', '2', '', '', ''],
      ['2026-12-21', '4', '', 'yes', 'The sun', '#vacation at the sea\nTiles\n  - blue\n[ ] Soup\n  > hot'],
    ]);
  });

  it('has no plan in it, and no line for a day with only that', () => {
    const o = device();
    o.run(addTo(o, '2026-12-21', fromText('Rain')).drafts);
    const before = toJournalTable(o);
    for (const day of ['2026-12-21', '2026-12-22']) {
      o.run(makePlan(o, day));
      o.run(addTo(o, planOf(day), fromText('9-10 Report')).drafts);
    }
    expect(toJournalTable(o)).toBe(before);
  });

  it('has no cell that a spreadsheet takes for a formula, and reads it back as it was', () => {
    const o = device();
    const texts = ['=1+1', '+1 for this', '- a dash', '@Ann called', "'=quoted", "'tis", '＝1'];
    texts.forEach((text, i) => o.run(addTo(o, `2026-12-0${i + 1}`, [{ text, children: [] }]).drafts));
    const csv = toJournalTable(o);
    const cells = readTable(csv).slice(1).map((row) => row.at(-1)!);
    expect(cells).toEqual(["'=1+1", "'- +1 for this", "'- - a dash", "'@Ann called", "''=quoted", "'tis", "'＝1"]);
    const other = device();
    load(other, csv);
    expect(journal(other).map((d) => d.written[0]!.text).reverse()).toEqual(texts);
  });

  it('puts answers where they were, and leaves other words as text', () => {
    const o = device();
    load(o, 'date,Thanks (words: What was good?),Weather\n2026-12-20,"Snow\nSoup",Cold');
    load(o, 'date,Thanks,Weather (count)\n2026-12-21,Sun,warm');
    load(o, 'date,Thanks\n2026-12-22,3');
    expect(kinds(o)).toEqual(['Thanks: #thanks words: What was good?']);
    expect(journal(o).map((d) => d.written.map((n) => [n.text, n.note]))).toEqual([
      [['Thanks: 3', '']], [['Sun', '#thanks'], ['Weather (count): warm', '']], [['Snow', '#thanks'], ['Soup', '#thanks'], ['Weather: Cold', '']],
    ]);
  });

  it('comes back from there without loss, and adds nothing where it came from', async () => {
    const bits = fc.constantFrom('=', '+', '-', '@', "'", '"', ',', ';', '\t', ' ', '(', ')', '- ', '* ', '> ', '#a', ':', '1', 'yes', 'no', 'é', '雪', 'word', '=SUM(A1)', '|', '\\');
    // Bullets as text have no spaces at the end, and none that is only a dash.
    const line = fc.array(bits, { minLength: 1, maxLength: 6 }).map((b) => b.join('').trim()).filter((t) => t !== '' && fromText(`- ${t}`)[0]!.text === t);
    const name = fc.array(fc.constantFrom('Tea', 'tea', 'date', 'text', 'Sleep', ' ', '=', '-', '+', "'", ',', ';', '"', '(', ')', 'é', '2', '雪'), { minLength: 1, maxLength: 5 }).map((b) => b.join('').trim()).filter(Boolean);
    const tree: fc.Arbitrary<Tree> = fc.record({
      text: line, note: fc.oneof(fc.constant(''), line, fc.constant('one\n\ntwo')), kind: fc.constantFrom('bullet', 'todo', 'idea', 'h2'),
      children: fc.array(fc.record({ text: line, children: fc.constant([]) }), { maxLength: 2 }),
    });
    const what = fc.constantFrom('faces', 'yes or no', 'count, at most 3 a day', 'number in h, at least 7.5 a day', 'number', 'words: What #else, "now" (or; never)?', 'words');
    const checks = fc.uniqueArray(fc.record({ name, key: fc.constantFrom('', '#a ', '#b2 ', '#c-c '), what }), { maxLength: 5, selector: (c) => c.name });
    const days = fc.dictionary(fc.integer({ min: 10, max: 28 }).map((d) => `2026-11-${d}`), fc.record({
      values: fc.array(fc.option(fc.integer({ min: 1, max: 500 })), { maxLength: 5 }), trees: fc.array(tree, { maxLength: 3 }), answers: fc.array(line, { maxLength: 2 }), rest: fc.constantFrom('', 'at home', '#vacation', '=x\n- y'),
    }), { maxKeys: 4 });
    await fc.assert(fc.property(checks, days, (checks, days) => {
      const a = device();
      a.run(addTo(a, CHECK_INS, checks.map((c) => ({ text: c.name, note: c.key + c.what, children: [] })), 'last').drafts);
      const all = checkIns(a);
      for (const [day, { values, trees, answers, rest }] of Object.entries(days)) {
        a.run(openDays(a, [day]));
        if (rest) a.run([{ t: 'text', id: day, f: 'note', base: '', v: rest }]);
        all.forEach((c, i) => {
          const v = values[i];
          if (c.kind === 'words') a.run(addTo(a, day, answers.map((text) => ({ text, note: `#${c.key}`, children: [] })), 'last').drafts);
          else if (v) a.run(checkIn(a, day, c, c.kind === 'faces' ? (v % 5) + 1 : c.kind === 'yes' ? 1 : c.kind === 'count' ? v : v / 100));
        });
        a.run(addTo(a, day, trees, 'last').drafts);
      }
      const csv = toJournalTable(a);
      const b = device();
      load(b, csv);
      const inOrder = [...all.filter((c) => c.kind !== 'words'), ...all.filter((c) => c.kind === 'words')];
      expect(checkIns(b).map((c) => ({ ...c, id: '' }))).toEqual(inOrder.map((c) => ({ ...c, id: '' })));
      for (const { day, values } of journal(a)) {
        const there = journal(b).find((d) => d.day === day)!;
        for (const c of all) expect([c.key, there.values.get(c.key)]).toEqual([c.key, values.get(c.key)]);
        const lines = (o: Outline) => o.children(day).map((id) => toText(o, [id])).sort();
        const rest = days[day]!.rest.split('\n').filter(Boolean).map((t) => `- ${t}`);
        expect(lines(b)).toEqual([...lines(a), ...rest].sort());
      }
      expect(toJournalTable(b)).toBe(csv);
      expect(fromJournalTable(a, csv).drafts).toEqual([]);
    }), { numRuns: 300 });
  });
});
