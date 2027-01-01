import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import {
  addressesIn, compareTexts, create, dateInside, datesIn, DAY, describeDate, finish, formatDate, fromOpml, fromText, IDEAS, insertTrees, joinDue, layout, link, linkedId, linksWritten, mirror, nodeLink, oneLine, Outline, ordersBetween, orderBetween, parseInline,
  parseDue, parseQuery, parseWhen, plainText, quoteDates, relink, remindersAround, remindersIn, respelling, ringsOf, ROOT, search, searching, searchLink, searchOf, setDayFirst, splitDue, tagsIn, toOpml, toText, findBullets, indexing, remove, type Tree,
} from '../src/index.ts';
import { MemoryServer, settle } from './memory-server.ts';

const styled = (s: string) => parseInline(s).filter((x) => !x.syntax).map((x) => [x.text, x.styles.join('+')]);

describe('markup', () => {
  it('splits into pieces that always add up to the original text', async () => {
    const bits = fc.constantFrom('**', '*', '~~', '==', '`', '[', '](', ')', 'http://x.y', '#a', '@b', '@2026-12-25', ' 09:00', ' ', 'word', '\n');
    await fc.assert(fc.property(fc.array(bits, { maxLength: 25 }), (parts) => {
      const text = parts.join('');
      expect(parseInline(text).map((s) => s.text).join('')).toBe(text);
    }), { numRuns: 3000 });
  });
  it('reads nested formatting', () => {
    expect(styled('a **b *c* d** e')).toEqual([['a ', ''], ['b ', 'b'], ['c', 'b+i'], [' d', 'b'], [' e', '']]);
    expect(styled('2 * 3 * 4')).toEqual([['2 * 3 * 4', '']]);
    expect(plainText('see [the **docs**](https://a.b/c_(d)) `x*y*z`')).toBe('see the docs x*y*z');
  });
  it('finds tags but not in urls, addresses or numbers', () => {
    expect(addressesIn('https://a.b/x [c](https://c.d) mailto:e@f.g [h](#/abcdefgh) https://a.b/x, [i](https://) [j](https://[)')).toEqual(['https://a.b/x', 'https://c.d']);
    expect(tagsIn('HTTP://a.b/q=#work #e\u0301te\u0301 e\u0301#work')).toEqual(['#e\u0301te\u0301']);
    expect(tagsIn('#work a#b me@x.com https://a.b/#frag @Ann (#two) &#39;')).toEqual(['#work', '@Ann', '#two']);
  });
  it('leaves trailing punctuation out of links', () => {
    expect(parseInline('go to https://a.b/c.').find((s) => s.href)!.href).toBe('https://a.b/c');
  });
  it('fits on one line, whatever the breaks are made of', async () => {
    expect(oneLine('a  b\n c \r\n\t\n d\re\n')).toBe('a  b c d\re ');
    await fc.assert(fc.property(fc.array(fc.constantFrom(' ', '\n', '\r', '\t', 'a'), { maxLength: 12 }), (parts) => {
      expect(oneLine(parts.join(''))).toBe(parts.join('').replace(/\s*\n\s*/g, ' '));
    }));
    // An agent can send that much. It takes a few milliseconds, and took half a minute, in which nobody else got an answer.
    const start = performance.now();
    expect(oneLine('\r'.repeat(200_000))).toHaveLength(200_000);
    expect(performance.now() - start).toBeLessThan(1000);
  });
  it('knows a link to a bullet, the lists with a name of their own included', () => {
    expect(['#/Ab12', nodeLink(IDEAS), nodeLink(ROOT), '#/a/b', 'https://x.y/#/Ab12'].map(linkedId)).toEqual(['Ab12', IDEAS, null, null, null]);
    const text = `[a](${nodeLink(IDEAS)}) [b](#/other) [c](https://x.y)`;
    expect(relink(text, new Map([[IDEAS, 'new-1']]))).toBe('[a](#/new-1) [b](#/other) [c](https://x.y)');
    expect(parseInline(link('a [b]', nodeLink(IDEAS))).find((s) => s.href)).toMatchObject({ text: 'a b', href: '#/idea-list' });
    expect(['[]', '****'].map((name) => link(name, '#/x'))).toEqual(['[link](#/x)', '[link](#/x)']);
  });
  it('knows where each link is written, with its marks', () => {
    const text = 'a [**b** c](https://d.e/f_(g)) **https://h.i** `https://j.k` [l](#/abc)';
    expect(linksWritten(text).map(({ href, start, end }) => [href, text.slice(start, end)])).toEqual([
      ['https://d.e/f_(g)', '[**b** c](https://d.e/f_(g))'], ['https://h.i', 'https://h.i'], ['#/abc', '[l](#/abc)'],
    ]);
  });
  it('keeps earlier words without bringing back their reminders, even after a stray backtick', () => {
    const before = 'Mail @2026-12-25 09:00 every day or @2026-12-26';
    const text = quoteDates(before);
    expect(plainText(text)).toBe(before);
    expect(quoteDates(text)).toBe(text);
    expect(remindersIn({ id: 'x', text, note: quoteDates('First `draft ' + before) })).toEqual([]);
  });
  it('makes reminders from dates that have a time', () => {
    expect(remindersIn({ id: 'x', text: 'Call **Bo** @2026-12-25 09:00 or @2026-12-26', note: '' }))
      .toEqual([{ id: 'x', at: '2026-12-25 09:00', title: 'Call Bo or' }]);
    expect(remindersIn({ id: 'x', text: '@2026-02-31 09:00', note: '' })).toEqual([]);
  });
  it('has room for the reminders to come, however many there were on the last day', () => {
    const at = (at: string, title = at) => ({ id: title, at, title });
    const past = Array.from({ length: 300 }, (_, i) => at('2026-12-24 00:01', `past ${i}`));
    const list = remindersAround([at('2026-12-26 09:00'), ...past, at('2026-12-24 08:00'), at('2026-12-24 12:00'), at('2026-12-23 08:00')], new Date(2026, 11, 24, 9));
    expect(list).toHaveLength(52);
    expect(list.slice(-3).map((r) => r.title)).toEqual(['2026-12-24 08:00', '2026-12-24 12:00', '2026-12-26 09:00']);
  });
  it('keeps the original time of a reminder snoozed a day late, while Android can still show it', () => {
    const call = { id: 'call', at: '2026-12-25 09:00', title: 'Call' };
    const earlier = { ...call, at: '2026-12-19 09:00' };
    const now = new Date(2026, 11, 26, 10, 5);
    expect(remindersAround([earlier, call], now)).toEqual([call]);
    expect(remindersAround([earlier, call], now, DAY)).toEqual([]);
  });
  it('rings some minutes earlier as well, also over midnight, and once in each minute', () => {
    const at = (at: string, id = 'x') => ({ id, at, title: 'Tea' });
    expect(ringsOf([at('2026-12-26 09:00'), at('2026-12-26 00:05')], 0)).toEqual([at('2026-12-26 00:05'), at('2026-12-26 09:00')]);
    const rings = ringsOf([at('2026-12-26 00:05'), at('2026-12-26 00:15'), at('2026-12-26 00:15', 'y')], 10);
    expect(rings.map((r) => [r.at, r.id, r.of])).toEqual([
      ['2026-12-25 23:55', 'x', '2026-12-26 00:05'], ['2026-12-26 00:05', 'x', undefined], ['2026-12-26 00:05', 'y', '2026-12-26 00:15'],
      ['2026-12-26 00:15', 'x', undefined], ['2026-12-26 00:15', 'y', undefined],
    ]);
  });
});

it('writes links that can be read back, whatever the address', () => {
  for (const href of ['https://example.org/Tea_(plant)', 'https://example.org/a(b', 'https://example.org/a b)', '#/abc']) {
    const [found] = parseInline(link('a [label]', href)).filter((s) => s.href);
    expect(found).toMatchObject({ text: 'a label' });
    expect(decodeURIComponent(found!.href!)).toBe(href);
  }
});

it('keeps a search as a link, whatever it is looking for', async () => {
  const bits = fc.oneof(fc.string({ unit: 'grapheme' }), fc.constantFrom('"a b"', ' -', '#mood:4', '@2026-12-25', 'https://x.y/(z)?q=1&r#s', '**', '`', '[', '](', ')', '+', '%20', ' OR '));
  await fc.assert(fc.property(fc.array(bits, { minLength: 1, maxLength: 6 }), fc.constantFrom(ROOT, IDEAS, 'Ab12'), (parts, inside) => {
    const query = parts.join('');
    fc.pre(query.trim() !== '');
    const to = searchLink(query, inside);
    expect(new URLSearchParams(to.split('?')[1]).get('q')).toBe(query);
    // As it was typed: a name is one line, and has no brackets.
    const text = link(query.replace(/\s+/g, ' '), to);
    expect(searchOf(text)).toBe(to);
    expect(linkedId(to)).toBeNull();
  }), { numRuns: 3000 });
  expect(['[a](#/) b', '[a](#/Ab12)', 'see [a](#/?q=x)', '[a](#/?q=x) [b](#/?q=y)', '[a](https://x.y/?q=x)', '[a](#/today?q=)'].map(searchOf)).toEqual(Array(6).fill(undefined));
  expect(searchOf('**[a *b*](#/?q=x)**')).toBe('#/?q=x');
  expect(relink('[a](#/Ab12?q=x) [b](#/Ab12)', new Map([['Ab12', 'new-1']]))).toBe('[a](#/new-1?q=x) [b](#/new-1)');
});

it('marks the words that another text does not have', () => {
  const marked = (text: string, other: string) => compareTexts(text, other).map((p) => (p.gone ? `[${p.text}]` : p.text)).join('');
  expect(marked('call Ana on Monday about Rome', 'call Ben on Monday')).toBe('call [Ana] on Monday[ about Rome]');
  expect(marked('same', 'same and more')).toBe('same');
  expect(marked('gone', '')).toBe('[gone]');
  expect(marked('', 'new')).toBe('');
});

describe('dates', () => {
  const now = new Date(2026, 11, 23, 14, 30); // a Wednesday
  it.each([
    ['today', '2026-12-23'], ['tomorrow 5pm', '2026-12-24 17:00'], ['fri', '2026-12-25'], ['next fri', '2027-01-01'],
    ['mon', '2026-12-28'], ['next mon', '2026-12-28'], ['wed', '2026-12-30'], ['in 3 days', '2026-12-26'], ['2w', '2027-01-06'],
    ['dec 25', '2026-12-25'], ['25 dec at 9:30', '2026-12-25 09:30'], ['jan 2', '2027-01-02'], ['1/15', '2027-01-15'],
    ['2027-03-01 14:00', '2027-03-01 14:00'], ['5pm', '2026-12-23 17:00'], ['9am', '2026-12-24 09:00'], ['12am tomorrow', '2026-12-24 00:00'],
    ['next week', '2026-12-28'], ['noon', '2026-12-24 12:00'],
    ['day after tomorrow', '2026-12-25'], ['the day after tomorrow at 9:15', '2026-12-25 09:15'], ['in two days at 10:00', '2026-12-25 10:00'],
    ['in three weeks', '2027-01-13'], ['in a year', '2027-12-23'], ['2 years', '2028-12-23'], ['this weekend', '2026-12-26'],
    ['end of month', '2026-12-31'], ['at the end of the year', '2026-12-31'], ['on 27 jan', '2027-01-27'], ['by 27 jan 5pm', '2027-01-27 17:00'],
    ['27/1', '2027-01-27'], ['25/12/2027', '2027-12-25'], ['9/11 @ 15:00', '2027-09-11 15:00'], ['today @ 3pm', '2026-12-23 15:00'],
    ['2026-12-31T09:00', '2026-12-31 09:00'], ['2026-12-31 09:00:30', '2026-12-31 09:00'],
    ['2026-12-31T09:00:00.000Z', formatDate(new Date(Date.UTC(2026, 11, 31, 9)), true)], ['2026-12-31t09:00+0100', formatDate(new Date(Date.UTC(2026, 11, 31, 8)), true)],
    ['mon, jan 4', '2027-01-04'], ['saturday 16 january', '2027-01-16'], ['sat 2027-01-16 at 9', '2027-01-16 09:00'], ['monday the 4th', '2027-01-04'], ['jan 4, 9am', '2027-01-04 09:00'],
    ['the 5th of june', '2027-06-05'], ['1st of may 2028', '2028-05-01'], ['feb 29', '2028-02-29'], ['the 5th', '2027-01-05'], ['31st', '2026-12-31'],
  ])('%s', (input, want) => expect(parseWhen(input, now)).toBe(want));
  it.each(['', 'someone', 'feb 30', '25:00', 'ma', '13/45', 'maybe', '2027-13-05', '2027-02-29', '13/13', 'in two minds', 'mon 2 weeks', 'monthly 1st', '2 of us', '2026-12-31 09:00-10:00', '2027-02-29T09:00Z', '2026-12-31T25:00Z'])('rejects %j', (input) => expect(parseWhen(input, now)).toBeNull());
  it('reads 5/1 in the order that is usual where somebody lives', () => {
    expect(['5/1', '5/1/27', '5/25', '25/5'].map((s) => parseWhen(s, now))).toEqual(['2027-05-01', '2027-05-01', '2027-05-25', '2027-05-25']);
    setDayFirst(true);
    try {
      expect(['5/1', '5/1/27', '5/25', '25/5'].map((s) => parseWhen(s, now))).toEqual(['2027-01-05', '2027-01-05', '2027-05-25', '2027-05-25']);
      expect(parseDue('5/1 every month', now)).toBe('2027-01-05 every month');
    } finally {
      setDayFirst(false);
    }
  });
  it('stays in the month it counts to, however short', () => {
    const jan = new Date(2027, 0, 31, 9);
    expect(parseWhen('in 1 month', jan)).toBe('2027-02-28');
    expect(parseWhen('the 30th', jan)).toBe('2027-03-30');
    expect(parseWhen('this weekend', jan)).toBe('2027-01-31');
  });
  it('has no time for "tonight" when that has passed', () => {
    expect(parseWhen('tonight', new Date(2026, 11, 23, 18, 59))).toBe('2026-12-23 19:00');
    expect(parseWhen('tonight', new Date(2026, 11, 23, 21, 50))).toBe('2026-12-23');
    expect(parseWhen('8pm tonight', new Date(2026, 11, 23, 9))).toBe('2026-12-23 20:00');
  });

  it('keeps a time that the clocks skip in spring', () => {
    const zone = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      expect(new Date(2027, 2, 14, 2, 30).getHours()).toBe(3);
      expect(datesIn('Pills @2027-03-14 02:30 every day')).toEqual(['2027-03-14 02:30']);
      expect(datesIn('@2027-02-30 @2027-03-14 24:00 @2027-03-14 09:60')).toEqual([]);
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it('takes a date apart, and puts it together again', () => {
    expect(splitDue('2026-12-25 09:00 every! 2 weeks')).toEqual({ date: '2026-12-25 09:00', day: '2026-12-25', time: '09:00', repeat: 'every! 2 weeks' });
    expect(splitDue('2026-12-25 every mon, fri')).toEqual({ date: '2026-12-25', day: '2026-12-25', time: '', repeat: 'every mon, fri' });
    expect(splitDue('2026-12-25')).toEqual({ date: '2026-12-25', day: '2026-12-25', time: '', repeat: null });
    for (const due of ['2026-12-25 09:00 every week', '2026-12-25 every week', '2026-12-25 09:00', '2026-12-25']) {
      const { day, time, repeat } = splitDue(due);
      expect(joinDue(day, time, repeat)).toBe(due);
    }
  });
  it('describes days near today by name', () => {
    expect(describeDate('2026-12-24', now, 'en-US')).toBe('Tomorrow');
    expect(describeDate('2027-01-05 09:00', now, 'en-US')).toMatch(/^Tue, Jan 5, 2027 9:00\sAM$/);
    expect(dateInside('2026-12-24 09:00', now, 'en-US')).toMatch(/^tomorrow 9:00\sAM$/);
    expect(dateInside('2027-01-05', now, 'en-US')).toBe('Tue, Jan 5, 2027');
  });
});

describe('ordering', () => {
  it('always finds room between neighbours', () => {
    const keys = [orderBetween(null, null)];
    for (let i = 0; i < 3000; i++) {
      const at = (i * 7919) % (keys.length + 1);
      const key = orderBetween(keys[at - 1] ?? null, keys[at] ?? null);
      if (at > 0) expect(key > keys[at - 1]!).toBe(true);
      if (at < keys.length) expect(key < keys[at]!).toBe(true);
      keys.splice(at, 0, key);
    }
    const many = ordersBetween(keys[4]!, keys[5]!, 500);
    expect([keys[4], ...many, keys[5]]).toEqual([keys[4], ...many, keys[5]].sort());
  });
});

const build = (trees: Tree[]) => {
  const o = new Outline();
  o.run(insertTrees(o, trees, ROOT, null).drafts);
  return o;
};
const lines = (o: Outline, q?: string, root = ROOT, showDone = true) => {
  const query = q === undefined ? null : parseQuery(q);
  return layout(o, root, { showDone, search: query && search(o, root, query, showDone) }).rows
    .map((r) => '  '.repeat(r.depth) + o.get(r.cid)!.text);
};

describe('rows and search', () => {
  const o = build(fromText(`- Home
  - fix sink #repair
    - buy washer
  - paint fence #repair:outside
- Work
  - [x] send résumé
  - meeting @2026-12-25 10:00
    > bring slides`));
  it('shows matches with the bullets above them', () => {
    expect(lines(o, 'washer')).toEqual(['Home', '  fix sink #repair', '    buy washer']);
    expect(lines(o, '#repair ')).toEqual(['Home', '  fix sink #repair', '  paint fence #repair:outside']);
    expect(lines(o, '#rep')).toHaveLength(3);
    expect(lines(o, '#repair -fence')).toEqual(['Home', '  fix sink #repair']);
    expect(lines(o, 'washer OR slides')).toHaveLength(5);
    expect(lines(o, '"buy wash"')).toHaveLength(3);
    expect(lines(o, 'resume')).toEqual(['Work', '  send résumé']);
    expect(lines(o, 'has:note')).toEqual(['Work', '  meeting @2026-12-25 10:00']);
    expect(lines(o, 'after:2026-12-24 before:2026-12-26')).toHaveLength(2);
    expect(lines(o, 'resume', ROOT, false)).toEqual([]);
    expect(lines(o, 'is:done', ROOT, false)).toHaveLength(2);
  });
  it('matches both kinds of apostrophe and quotation mark without changing the words', () => {
    const names = [`Don't say "red kite"`, 'Don’t say “red kite”'];
    const j = build(names.map((text) => ({ text, children: [] })));
    for (const name of names) {
      expect(lines(j, name)).toEqual(names);
      expect(findBullets(j, name).map((n) => n.text).sort()).toEqual(names);
    }
  });
  it('curly double quotes delimit a phrase, including after a minus and before OR', () => {
    const j = build(fromText('- red kite\n- red paper kite\n- ‘yes’'));
    expect(lines(j, `“red kite” OR 'yes'`)).toEqual(['red kite', '‘yes’']);
    expect(lines(j, 'red -“red kite”')).toEqual(['red paper kite']);
  });
  it('counts what matches, without the bullets above', () => {
    const hits = (q: string) => search(o, ROOT, parseQuery(q)!, true).hits;
    expect(['washer', '#repair ', 'home', 'nothing'].map(hits)).toEqual([1, 2, 1, 0]);
  });
  it('reuses the same bullets between letters, but never an incomplete or outdated list', () => {
    const j = build(Array.from({ length: 250 }, (_, i) => ({ text: `Item ${i}`, children: [] })));
    const id = j.children(ROOT)[0]!;
    const partial = searching(j, ROOT, parseQuery('ite')!, true);
    expect(partial.next().done).toBe(false);
    expect(search(j, ROOT, parseQuery('item')!, true).hits).toBe(250);
    const read = vi.spyOn(j, 'content');
    expect(lines(j, 'item 249')).toEqual(['Item 249']);
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
    const underway = searching(j, ROOT, parseQuery('train')!, true);
    expect(underway.next().done).toBe(false);
    // This bullet was already visited before the pause.
    j.run([{ t: 'text', id, f: 'text', base: 'Item 0', v: 'Train' }]);
    expect(finish(underway).hits).toBe(1);
    expect(lines(j, 'train')).toEqual(['Train']);
    j.run(remove(j, [id]));
    expect(lines(j, 'train')).toEqual([]);
    j.undo();
    expect(lines(j, 'train')).toEqual(['Train']);
  });
  it('finishes an ongoing search once while the server confirms unchanged rows', () => {
    const m = build(Array.from({ length: 250 }, (_, i) => ({ text: 'Item ' + i, children: [] })));
    const q = parseQuery('item')!;
    const testInside = vi.fn(q.testInside);
    const underway = searching(m, ROOT, { ...q, testInside }, true);
    expect(underway.next().done).toBe(false);
    settle(m, new MemoryServer());
    expect(finish(underway).hits).toBe(250);
    expect(testInside).toHaveBeenCalledTimes(250);
  });
  it('finds words that are spread over a list and what is in it', () => {
    const t = build(fromText(`- Trip to Norway #travel
  - Book the cabin
    - Ask about the sauna
  - [ ] Pack boots
- Cabin in the garden
  - Paint it
- Norway in the news`));
    expect(lines(t, 'norway cabin')).toEqual(['Trip to Norway #travel', '  Book the cabin']);
    expect(lines(t, 'sauna norway cabin')).toEqual(['Trip to Norway #travel', '  Book the cabin', '    Ask about the sauna']);
    expect(lines(t, '#travel is:todo')).toEqual(['Trip to Norway #travel', '  Pack boots']);
    // What is asked about the bullet itself is not true for what is in it, and leaving something out is no reason to show the rest.
    expect(lines(t, 'is:todo travel boots')).toHaveLength(2);
    expect(lines(t, 'norway -cabin')).toEqual(['Trip to Norway #travel', 'Norway in the news']);
    expect(lines(t, 'norway')).toEqual(['Trip to Norway #travel', 'Norway in the news']);
    const trip = t.children(ROOT)[0]!;
    expect(lines(t, 'norway cabin', trip)).toEqual(['Book the cabin']);
    // Its original is first, in a list that has nothing to do with Norway.
    const m = build(fromText('- To do\n  - Book the cabin\n- Norway\n  - Packing'));
    const [todo, norway] = m.children(ROOT) as [string, string];
    m.run(mirror(m, m.children(todo)[0]!, norway, null).drafts);
    expect(lines(m, 'norway cabin')).toEqual(['Norway', '  Book the cabin']);
    expect(lines(m, 'cabin')).toEqual(['To do', '  Book the cabin']);
  });
  it('checks which words each path to a mirror supplies, even when the first supplies as many or more', () => {
    for (const first of ['Hotel', 'Hotel France']) {
      const m = build(fromText(`- ${first}\n  - Hotel France booking\n- Paris`));
      const [list, paris] = m.children(ROOT) as [string, string];
      m.run(mirror(m, m.children(list)[0]!, paris, null).drafts);
      const query = `paris ${first}`;
      expect(lines(m, query)).toEqual(['Paris', '  Hotel France booking']);
      expect(lines(m, query, paris)).toEqual(['Hotel France booking']);
      expect(search(m, ROOT, parseQuery('hotel booking')!, true).hits).toBe(1);
    }
  });
  it('can find a child through a different mirror even if the list itself already matched', () => {
    const m = build(fromText('- Hotel\n  - [ ] Hotel booking\n    - Hotel address\n- Paris'));
    const [list, paris] = m.children(ROOT) as [string, string];
    const booking = m.children(list)[0]!;
    m.run(mirror(m, booking, paris, null).drafts);
    const query = 'paris OR is:todo hotel';
    expect(search(m, ROOT, parseQuery(query)!, true).hits).toBe(2);
    expect(lines(m, query)).toEqual(['Hotel', '  Hotel booking', 'Paris', '  Hotel booking', '    Hotel address']);
    m.run(mirror(m, booking, m.children(booking)[0]!, null).drafts);
    expect(search(m, ROOT, parseQuery(query)!, true).hits).toBe(2);
  });
  it('checks alternatives with exclusions even when another path already supplied the positive word', () => {
    const m = build(fromText('- Paris\n  - Tickets\n    - Train\n- Rome'));
    const [paris, rome] = m.children(ROOT) as [string, string];
    m.run(mirror(m, m.children(paris)[0]!, rome, null).drafts);
    // Inside Paris, Train would need to say Paris itself. Inside Rome, it satisfies -hotel.
    expect(lines(m, 'paris OR -hotel')).toEqual(['Paris', 'Rome', '  Tickets', '    Train']);
  });
  it('visits a mirror skipped as a loop when reached from a different list', () => {
    const m = build(fromText('- Hotel\n  - Booking\n  - Hotel address\n- Hotel Europe'));
    const [hotel, europe] = m.children(ROOT) as [string, string];
    const booking = m.children(hotel)[0]!;
    m.run(mirror(m, hotel, booking, null).drafts);
    m.run(mirror(m, booking, europe, null).drafts);
    expect(lines(m, 'hotel booking')).toEqual(['Hotel', '  Booking', 'Hotel Europe', '  Booking', '    Hotel', '      Hotel address']);
    expect(search(m, ROOT, parseQuery('hotel booking')!, true).hits).toBe(3);
  });
  it('shows a mirrored list in both places and stops at loops', () => {
    const m = build(fromText('- a\n  - x\n- b'));
    const [a, b] = m.children(ROOT) as [string, string];
    const made = mirror(m, a, b, null);
    m.run([...made.drafts, { t: 'set', id: made.id, f: 'collapsed', v: false }]);
    expect(lines(m)).toEqual(['a', '  x', 'b', '  a', '    x']);
    expect(new Set(layout(m, ROOT, { showDone: true }).rows.map((r) => r.key)).size).toBe(5);
    const x = m.children(a)[0]!;
    m.run([create(x, 'a0', { mirrorOf: a }).draft]);
    expect(lines(m)).toEqual(['a', '  x', '    a', 'b', '  a', '    x', '      a']);
  });
  it('ranks better names first when jumping', () => {
    const j = build(fromText('- the workshop notes\n- Work\n- work in progress\n- homework'));
    expect(findBullets(j, 'work').map((n) => n.text)[0]).toBe('Work');
    expect(findBullets(j, 'work').at(-1)!.text).toBe('homework');
  });
  it('a jump or spelling correction sees changes made during and after indexing', () => {
    const j = build(Array.from({ length: 250 }, (_, i) => ({ text: i ? `Item ${i}` : 'Norway', children: [] })));
    const id = j.children(ROOT)[0]!;
    const steps = indexing(j);
    expect(steps.next().done).toBe(false);
    j.run([{ t: 'text', id, f: 'text', base: 'Norway', v: 'Scotland' }]);
    finish(steps);
    expect(findBullets(j, 'norway')).toEqual([]);
    expect(finish(respelling(j, 'scotladn'))).toBe('scotland');
    j.run(remove(j, [id]));
    expect(finish(respelling(j, 'scotladn'))).toBeNull();
    j.undo();
    expect(findBullets(j, 'scotland')).toEqual([j.get(id)]);
  });
  it('jumps to words with any sign in them', () => {
    const titles = ['Read #book', 'The co-op', 'Please don’t', "Why don't we", 'At 9:00', 'Salt & pepper', 'What is 1+1?', 'See (a.b)', 'C:\\temp [x] {y} a|b ^ $5 *'];
    const j = build(titles.map((text) => ({ text, children: [] })));
    for (const text of titles) for (const word of text.split(' ')) expect(findBullets(j, word).map((n) => n.text), word).toContain(text);
  });
});

describe('a search with a typo', () => {
  const o = new Outline();
  o.run(insertTrees(o, fromText('Trip to Norway\n  Cabin in Lofoten\n  Reykjavík, on the way back\nCall the plumber\nPlumber was here\nPlumbing tape'), ROOT, null).drafts);
  const instead = (input: string) => finish(respelling(o, input));
  it('finds the word that was meant', () => {
    expect(instead('norwey')).toBe('norway');
    expect(instead('norwey cabin')).toBe('norway cabin');
    expect(instead('Lofotne is:open')).toBe('lofoten is:open'); // swapped
    expect(instead('plumer')).toBe('plumber'); // missing
    expect(instead('reykjavick')).toBe('reykjavik'); // too many, and no accent
    expect(instead('reikyavik')).toBe('reykjavik'); // two in a long one
    expect(instead('norwe')).toBe('norway'); // still being typed
  });
  it('leaves alone what is right, short, or nothing like it', () => {
    for (const input of ['norway', 'cabin plumber', 'plumb', 'cal', 'tpir', 'dentist', 'norwey dentist', '#norwey', '"norwey"', '-norwey', '']) expect(instead(input)).toBe(null);
  });
});

describe('import and export', () => {
  it('reads what WorkFlowy exports', () => {
    const [t, u] = fromOpml(`<?xml version="1.0"?><opml version="2.0"><head></head><body>
      <outline text="Trip &lt;b&gt;soon&lt;/b&gt; &lt;time startYear=&quot;2026&quot; startMonth=&quot;5&quot; startDay=&quot;3&quot;&gt;Sun, May 3&lt;/time&gt;" _note="line 1&#10;line 2">
        <outline _complete="true" text="a &amp;amp; b &gt; c" /></outline>
      <outline text="&lt;a href=&quot;https://x.y&quot;&gt;site&lt;/a&gt;"/></body></opml>`);
    expect(t!.text).toBe('Trip **soon** @2026-05-03');
    expect(t!.note).toBe('line 1\nline 2');
    expect(t!.children[0]).toMatchObject({ text: 'a & b > c' });
    expect(t!.children[0]!.done).toBeTruthy();
    expect(u!.text).toBe('[site](https://x.y)');
  });
  it('gets everything back from its own OPML', () => {
    const src = build([
      { text: 'a <b> & "c"', note: 'n1\nn2', kind: 'h1', ref: 'one', starred: 5, children: [{ text: 'kid', done: 4, collapsed: true, children: [{ text: 'deep', children: [] }] }] },
      { text: 'see [a](#/one)', view: 'board', children: [{ mirrorRef: 'one', children: [] }], files: [{ id: 'f', hash: 'a1'.repeat(32), name: 'p.png', type: 'image/png', size: 1 }] },
      { text: 'if x:\n\treturn 1', kind: 'code', children: [] },
    ]);
    const opml = toOpml(src, src.children(ROOT));
    const back = build(fromOpml(opml));
    const strip = (o: Outline) => {
      const index = new Map([...o.walk()].map((n, i) => [n.id, i]));
      return [...o.walk()].map((n) => ({
        text: n.text.replace(/#\/(\w+)/, (_, id) => `#/${index.get(id)}`), note: n.note, kind: n.kind, view: n.view, files: n.files,
        collapsed: n.collapsed, done: n.done !== null, starred: n.starred !== null, parent: index.get(n.parent), mirrorOf: n.mirrorOf && index.get(n.mirrorOf),
      }));
    };
    expect(strip(back)).toEqual(strip(src));
  });
  it('is quick with long lines of unfinished marks', () => {
    const start = performance.now();
    for (const bad of ['**a ', '~~a ', '==a ', 'x** **a ', '*', '**a ~~a ==a ', '[a](b(', '`a ', '@2026-12-25 every mon,']) {
      const line = bad.repeat(Math.ceil(100_000 / bad.length));
      expect(parseInline(line).map((s) => s.text).join('')).toBe(line);
    }
    // It takes well under a second. When the work grew with the square of the length, it took minutes.
    expect(performance.now() - start).toBeLessThan(5000);
    // An unfinished mark on one line says nothing about the next.
    expect(styled('**a\n**b** ==c').filter(([, s]) => s)).toEqual([['b', 'b']]);
  });
  it('is quick with OPML in which nothing is ever closed', () => {
    const start = performance.now();
    for (const bad of ['<a href="', '<a href="" ', '<a ', '<time ', '<time>', '<b>', '<b', '<br ']) {
      const text = bad.repeat(Math.ceil(100_000 / bad.length)).replace(/</g, '&lt;').replace(/"/g, '&quot;');
      expect(fromOpml(`<outline text="${text} the end"/>`)[0]!.text).toMatch(/the end$/);
    }
    for (const bad of ['<!--', '<outline ', '<outline text="" ']) expect(fromOpml(`${bad.repeat(10_000)}<outline text="the end"/>`).at(-1)!.text).toBe('the end');
    // It takes less than a second. A file of 45 KB took 17.
    expect(performance.now() - start).toBeLessThan(5000);
  });
  it('reads pasted lists of many styles', () => {
    const shape = (ts: Tree[]): unknown => ts.map((t) => (t.children.length ? [t.text, shape(t.children)] : t.text));
    expect(shape(fromText('one\n\ttwo\n\t\tthree\nfour'))).toEqual([['one', [['two', ['three']]]], 'four']);
    expect(shape(fromText('* a\n    * b\n  * c\n• d'))).toEqual([['a', ['b', 'c']], 'd']);
    // One with nothing behind it is empty, and one that is the text itself stays.
    expect(shape(fromText('-\n◦ \n- -\n- a'))).toEqual(['', '', '-', 'a']);
    // A title above a list with dashes, when that is asked for.
    expect(shape(fromText('Packing\n- Boots\n  - Laces\n- Hat\nLater', true))).toEqual([['Packing', [['Boots', ['Laces']], 'Hat']], 'Later']);
    expect(shape(fromText('Packing\n- Boots'))).toEqual(['Packing', 'Boots']);
    expect(shape(fromText('-5 degrees\n#tag stays'))).toEqual(['-5 degrees', '#tag stays']);
  });
  it('writes text that reads back the same', () => {
    const text = '- [ ] a\n  > note\n  - ## b\n- [x] c\n- > said\n  > by whom\n  - > more';
    const trees = fromText(text, true);
    const o = build(trees);
    expect(toText(o, o.children(ROOT))).toBe(text);
    expect([trees[2]!.kind, trees[2]!.text, trees[2]!.note]).toEqual(['quote', 'said', 'by whom']);
    expect(fromText('- > said')[0]).toMatchObject({ text: '> said' });
  });
  it('takes a copied list back: quotes, also empty ones, but not what only begins like one, or a link like a box', () => {
    const others = fromText('- [x] > 90% coverage\n- # > 90% coverage\n- [x](https://a.example)\n- [COMPLETE](https://a.example)', false, true);
    expect(others.map((t) => [t.kind, t.text, !!t.done])).toEqual([
      ['todo', '> 90% coverage', true], ['h1', '> 90% coverage', false], [undefined, '[x](https://a.example)', false], [undefined, '[COMPLETE](https://a.example)', false],
    ]);
    const trees = fromText('- > To be\n- >\n  > only a note\n- [ ] > 90% coverage\n- code\nof two lines\n- after', false, true);
    expect(trees.map((t) => [t.kind, t.text, t.note])).toEqual([
      ['quote', 'To be', undefined], ['quote', '', 'only a note'], ['todo', '> 90% coverage', undefined],
      [undefined, 'code', undefined], [undefined, 'of two lines', undefined], [undefined, 'after', undefined],
    ]);
  });
});
