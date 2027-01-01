import { describe, expect, it } from 'vitest';
import {
  addTo, agenda, checkIn, checkIns, CHECK_INS, finishedToday, fromText, INBOX, isEvening, isFirst, letGo, mirror, newFirst, Outline, postpone, putFirst, remove, ROOT, setDone, takeBack, toClose,
  type Draft, type Node, type Tree,
} from '../src/index.ts';

/** A Thursday, after work. */
const NOW = new Date('2026-06-11T17:30:00');
const MORNING = new Date('2026-06-12T07:00:00');

function outline(text = '', now = NOW) {
  const o = new Outline({ now: () => now.getTime() });
  const dated = (trees: Tree[], at: Date): Tree[] => trees.map((t) => ({ ...t, created: at.getTime(), children: dated(t.children, at) }));
  const write = (to: string, text: string, day = '2026-06-11') => o.run(addTo(o, to, dated(fromText(text), new Date(`${day}T09:00:00`)), 'last').drafts);
  const find = (words: string) => [...o.walk()].find((n) => n.text.startsWith(words))!;
  const run = (change: (node: Node) => Draft | Draft[], words: string) => o.run([change(find(words))].flat());
  const important = (words: string, v: 1 | 2 | 3 = 1) => run((n) => ({ t: 'set', id: n.id, f: 'priority', v }), words);
  const closing = (at = now, gone?: Set<string>) => {
    const { left, inbox, tomorrow, journal } = toClose(o, at, gone);
    const texts = (nodes: Node[]) => nodes.map((n) => n.text);
    return { left: texts(left), inbox: texts(inbox), tomorrow: texts(tomorrow), journal };
  };
  if (text) write(ROOT, text);
  return { o, write, find, run, important, closing };
}

describe('closing the day', () => {
  it('begins with what would be late tomorrow, the oldest first', () => {
    const { closing, important } = outline(`
- [ ] Call Ana @2026-06-11
- [ ] Old one @2026-06-02
- [ ] Trash out @2026-06-11 20:00
- [ ] Not yet @2026-06-12
- [x] Done @2026-06-11
- Concert @2026-06-11 16:00
- Water the plants @2026-06-10 every week
- [ ] No day`);
    important('Call Ana');
    // The concert is over, and not something to do. What repeats is, also without a box.
    expect(closing().left).toEqual(['Old one @2026-06-02', 'Water the plants @2026-06-10 every week', 'Call Ana @2026-06-11', 'Trash out @2026-06-11 20:00']);
  });

  it('puts off to tomorrow without breaking the rhythm of what repeats, and lets go without losing it', () => {
    const { o, run, find } = outline(`
- [ ] Rent @2026-06-10 09:00 every month
- [ ] Plants @2026-06-11 every week
- [ ] Gym @2026-06-08 every mon, thu
- [ ] Tap @2026-06-09 08:00 with the new washer`);
    run((n) => postpone(n, NOW), 'Rent');
    expect(find('Rent').text).toBe('Rent @2026-06-12 09:00 every month from 2026-06-10');
    // Only this time is skipped, and nothing says that it was done.
    for (const words of ['Rent', 'Plants', 'Gym', 'Tap']) run((n) => letGo(n, NOW), words);
    expect(['Rent', 'Plants', 'Gym', 'Tap'].map((w) => find(w).text)).toEqual([
      'Rent @2026-07-10 09:00 every month', 'Plants @2026-06-18 every week', 'Gym @2026-06-15 every mon, thu', 'Tap with the new washer',
    ]);
    expect(finishedToday(o, NOW)).toEqual([]);
    o.undo();
    expect(find('Tap').text).toBe('Tap @2026-06-09 08:00 with the new washer');
  });

  it('looks at what is in the inbox without a day, and not at what was let go just now', () => {
    const { o, write, closing, find, run } = outline();
    write(INBOX, '- [ ] New lamp\n- A number: 12\n- [ ] Dentist @2026-06-20\n- [x] Bread\n- [ ] Library @2026-06-11');
    expect(closing().inbox).toEqual(['New lamp', 'A number: 12']);
    run((n) => letGo(n, NOW), 'Library');
    expect(closing().inbox).toContain('Library');
    const later = closing(NOW, new Set([find('Library').id]));
    expect([later.inbox, later.tomorrow]).toEqual([['New lamp', 'A number: 12'], ['New lamp']]);
    o.run(remove(o, [INBOX]));
    expect(closing().inbox).toEqual([]);
  });

  it('keeps the Inbox occurrence of a mirror for moving and considers its contents for scheduling', () => {
    const { o, write, find, run } = outline('A recipe');
    write(INBOX, 'Bread');
    const recipe = find('A recipe');
    const copy = mirror(o, recipe.id, INBOX, null);
    o.run(copy.drafts);
    expect(toClose(o, NOW).inbox.map((n) => n.id)).toEqual([copy.id, find('Bread').id]);
    expect(toClose(o, NOW, new Set([recipe.id])).inbox).toEqual([find('Bread')]);
    // Another device can have deleted the original without knowing the mirror.
    o.run([{ t: 'set', id: recipe.id, f: 'deleted', v: NOW.getTime() }]);
    expect(toClose(o, NOW).inbox).toEqual([find('Bread')]);
    o.undo();
    run((n) => postpone(n, NOW), 'A recipe');
    expect(toClose(o, NOW).inbox).toEqual([find('Bread')]);
  });

  it('offers all of tomorrow to begin with, and then what is important or recent, only as long as the list is short', () => {
    const { write, closing, important } = outline(`
- [ ] Contract @2026-06-12
- Meeting @2026-06-12 09:00
- [ ] Slides
- [ ] Taxes
- [ ] In a week @2026-06-19`);
    write(ROOT, '- [ ] From last year', '2025-06-01');
    important('Taxes', 3);
    expect(closing().tomorrow).toEqual(['Meeting @2026-06-12 09:00', 'Contract @2026-06-12', 'Taxes', 'Slides']);
    important('From last year', 2);
    important('Contract');
    expect(closing().tomorrow).toEqual(['Contract @2026-06-12', 'Meeting @2026-06-12 09:00', 'From last year', 'Taxes', 'Slides']);
    write(ROOT, Array.from({ length: 9 }, (_, i) => `- [ ] More ${i}`).join('\n'));
    expect(closing().tomorrow).toHaveLength(8);
    write(ROOT, Array.from({ length: 9 }, (_, i) => `- [ ] Also ${i} @2026-06-12`).join('\n'));
    // What is for that day is never left out.
    expect(closing().tomorrow).toHaveLength(11);
    expect(closing().tomorrow.every((t) => t.includes('@2026-06-12'))).toBe(true);
  });

  it('knows whether something is open in the journal', () => {
    const { o, write, closing } = outline();
    expect(closing().journal).toBe(false);
    write(CHECK_INS, '- Walk\n  > #walk yes or no\n- Thanks\n  > #thanks words: What was good today?');
    expect(closing().journal).toBe(true);
    o.run(checkIn(o, '2026-06-11', checkIns(o)[0]!, 1));
    expect(closing().journal).toBe(true);
    write('2026-06-11', '- The rain stopped\n  > #thanks');
    expect(closing().journal).toBe(false);
    expect(closing(MORNING).journal).toBe(true);
  });
});

describe('the three for tomorrow', () => {
  const first = (o: Outline) => toClose(o, NOW).tomorrow.filter((n) => isFirst(n, NOW)).map((n) => n.text);

  it('are what has priority 1 on that day, so they are on top in the morning', () => {
    const { o, run, important } = outline(`
- [ ] Bread @2026-06-12
- [ ] Contract @2026-06-12
- [ ] Slides
- [ ] Taxes @2026-06-20`);
    important('Taxes');
    expect(first(o)).toEqual([]);
    for (const words of ['Slides', 'Contract']) run((n) => putFirst(n, NOW), words);
    expect(first(o)).toEqual(['Contract @2026-06-12', 'Slides @2026-06-12']);
    expect(agenda(o, MORNING).today.map((t) => t.node.text)).toEqual(['Contract @2026-06-12', 'Slides @2026-06-12', 'Bread @2026-06-12']);
    // Both what it is for and how much it matters are one step.
    o.undo();
    o.undo();
    expect(first(o)).toEqual([]);
    expect([...o.walk()].map((n) => [n.text, n.priority])).toContainEqual(['Slides', null]);
  });

  it('count what was not done and is put off, until something else matters more', () => {
    const { o, run, find, important } = outline('- [ ] Contract @2026-06-11\n- [ ] Slides @2026-06-12');
    important('Contract');
    important('Slides');
    expect(first(o)).toEqual(['Slides @2026-06-12']);
    run((n) => postpone(n, NOW), 'Contract');
    expect(first(o)).toHaveLength(2);
    // It stays for tomorrow, right after the others.
    run((n) => takeBack(n), 'Contract');
    expect(find('Contract')).toMatchObject({ text: 'Contract @2026-06-12', priority: 2 });
    expect(first(o)).toEqual(['Slides @2026-06-12']);
    // One that was done is not among them.
    o.run(setDone(o, [find('Slides').id], true, NOW));
    expect(first(o)).toEqual([]);
  });

  it('are as they were when a tap is taken back', () => {
    const { run, find, important } = outline('- [ ] Slides\n- [ ] Contract @2026-06-12 09:00\n- [ ] Taxes');
    important('Contract', 3);
    important('Taxes');
    for (const words of ['Slides', 'Contract', 'Taxes']) {
      const before = find(words);
      run((n) => putFirst(n, NOW), words);
      expect(isFirst(find(words), NOW)).toBe(true);
      run((n) => takeBack(n, before), words);
      expect(find(words)).toMatchObject({ text: before.text, priority: before.priority });
    }
  });

  it('are as they were with a deadline too', () => {
    const { run, find } = outline('- [ ] Taxes\n  > Deadline @2026-06-20');
    const before = find('Taxes');
    run((n) => putFirst(n, NOW), 'Taxes');
    expect(find('Taxes')).toMatchObject({ text: 'Taxes @2026-06-12', note: before.note });
    run((n) => takeBack(n, before), 'Taxes');
    expect(find('Taxes')).toMatchObject({ text: 'Taxes', note: before.note });
  });

  it('keeps words that look like a day or a different priority', () => {
    const text = (typed: string) => newFirst(typed, NOW).text;
    expect(text('Send the numbers from today')).toBe('Send the numbers from today @2026-06-12');
    expect(text('Send the numbers from today 9am')).toBe('Send the numbers from today @2026-06-12 09:00');
    expect(text('Review yesterday at 7pm')).toBe('Review yesterday @2026-06-12 19:00');
    expect(text('Write about this morning')).toBe('Write about this morning @2026-06-12 09:00');
    expect(text('Paint room p3')).toBe('Paint room p3 @2026-06-12');
    expect(text('Paint room P2 at 7pm')).toBe('Paint room P2 @2026-06-12 19:00');
    expect(text('Check p3 every day')).toBe('Check p3 @2026-06-12 every day');
  });

  it('can be new, with a time, whatever other day the words are about', () => {
    const text = (typed: string) => newFirst(typed, NOW).text;
    expect(newFirst('Bake a cake', NOW)).toMatchObject({ kind: 'todo', priority: 1, text: 'Bake a cake @2026-06-12' });
    expect(text('Call Ana 9am')).toBe('Call Ana @2026-06-12 09:00');
    // In the evening, a time that is still to come today is meant for tomorrow too.
    expect(text('Call Ana at 7pm p1')).toBe('Call Ana @2026-06-12 19:00');
    expect(text('Stretch every day 8am')).toBe('Stretch @2026-06-12 08:00 every day');
    expect(text('Slides for monday')).toBe('Slides for monday @2026-06-12');
    expect(text('Slides @2026-06-15')).toBe('Slides @2026-06-12');
  });

  it('can be new and repeat, counted from tomorrow', () => {
    const { o, run, find } = outline();
    o.run(addTo(o, INBOX, ['Water the plants every 2 weeks', 'Pay the rent every month'].map((t) => newFirst(t, NOW))).drafts);
    expect([find('Water').text, find('Pay').text]).toEqual(['Water the plants @2026-06-12 every 2 weeks', 'Pay the rent @2026-06-12 every month']);
    for (const words of ['Water', 'Pay']) run((n) => setDone(o, [n.id], true, MORNING), words);
    expect([find('Water').text, find('Pay').text]).toEqual(['Water the plants @2026-06-26 every 2 weeks', 'Pay the rent @2026-07-12 every month']);
  });
});

describe('the evening', () => {
  const at = (time: string, day = '2026-06-11') => new Date(`${day}T${time}:00`);

  it('begins at 5pm on every day of the week', () => {
    const { o } = outline('- [ ] Call Ana @2026-06-11');
    expect(['16:59', '17:00', '23:59'].map((time) => isEvening(o, at(time)))).toEqual([false, true, true]);
    expect(['2026-06-13', '2026-06-14'].map((day) => isEvening(o, at('18:00', day)))).toEqual([true, true]);
    expect(isEvening(o, at('00:00', '2026-06-12'))).toBe(false);
  });

  it('is over when nothing is left and tomorrow has its first ones, whatever device that was on', () => {
    const { o, write, find, important } = outline('- [ ] Call Ana @2026-06-11\n- [ ] Slides @2026-06-12\n- [ ] Stretch @2026-06-12 every day');
    write(INBOX, '- A thought');
    important('Stretch');
    o.run(letGo(find('Call Ana'), NOW));
    expect(isEvening(o, NOW)).toBe(true);
    o.run(putFirst(find('Slides'), NOW));
    expect(isEvening(o, NOW)).toBe(false);
    write(ROOT, '- [ ] Late @2026-06-09');
    expect(isEvening(o, NOW)).toBe(true);
  });

  it('is only one when there is something to go through', () => {
    const { o, write, find } = outline();
    expect(isEvening(o, NOW)).toBe(false);
    write(ROOT, '- [x] Bread\n- Just a line\n- [ ] In a month @2026-07-11');
    write(ROOT, '- [ ] Long forgotten', '2025-06-01');
    expect(isEvening(o, NOW)).toBe(false);
    for (const [to, text] of [[ROOT, '- [ ] Late @2026-06-09'], [ROOT, '- [ ] Soon @2026-06-12'], [ROOT, '- [ ] Recent'], [INBOX, '- A thought'], [CHECK_INS, '- Walk']] as const) {
      write(to, text);
      expect(isEvening(o, NOW), text).toBe(true);
      o.run(remove(o, [find(text.replace(/^- (\[ \] )?/, '')).id]));
      expect(isEvening(o, NOW)).toBe(false);
    }
  });
});
