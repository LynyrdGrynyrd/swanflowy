import { describe, expect, it } from 'vitest';
import {
  addTo, appointmentsOn, blockLink, blocksOn, blockText, fromText, insertTrees, insideNamed, JOURNAL, link, makePlan, mirror, moveTo, nodeLink, openList, PRIVATE, remindersIn, nextWeek, Outline, planOf, planOfWeek, purge, readBlock, remove, ROOT, setDone, toText, type Shown,
} from '../src/index.ts';

const NOW = new Date(2026, 11, 27, 19); // a Sunday
const build = (text: string) => {
  const o = new Outline({ now: () => NOW.getTime() });
  o.run(insertTrees(o, fromText(text), ROOT, null).drafts);
  return o;
};
const find = (o: Outline, text: string) => [...o.walk()].find((n) => n.text.startsWith(text))!;
/** What is on the first page, as text. A bullet with nothing in it is "-". */
const page = (o: Outline) => toText(o, o.children(o.children(ROOT)[0]!)).replace(/ +$/gm, '');
const begin = (o: Outline) => o.run(nextWeek(o, o.children(ROOT)[0]!, NOW));

describe('the plan of a week', () => {
  it('finds the bullet with a name, whatever it looks like', () => {
    const o = build('- Plans\n  - Notes\n    - This week\n  - ## **this Week:**\n  - This week, later');
    expect(insideNamed(o, find(o, 'Plans').id, 'This week')).toBe(find(o, '**this').id);
    expect(insideNamed(o, find(o, 'Notes').id, 'Earlier')).toBeUndefined();
  });

  it('goes to Earlier when the next week begins, folded and above the older ones, in one undo', () => {
    const o = build('- Plans\n  - [ ] Plan the week @2026-12-27 every sun\n  - ## This week\n    - Slides\n      - two are enough\n    - [x] Call Ana\n  - ## Earlier\n    - Until Sun, Dec 20, 2026');
    const before = page(o);
    begin(o);
    expect(page(o)).toBe('- [ ] Plan the week @2026-12-27 every sun\n- ## This week\n  -\n- ## Earlier\n  - Until Sun, Dec 27, 2026\n    - Slides\n      - two are enough\n    - [x] Call Ana\n  - Until Sun, Dec 20, 2026');
    expect(find(o, 'Until').collapsed).toBe(true);
    o.undo();
    expect(page(o)).toBe(before);
  });

  it('keeps the to-dos that are still open, with what is in them and under the name they were under', () => {
    const o = build('- Plans\n  - This week\n    - Work\n      - [x] Slides\n      - [ ] Report\n        - [x] Numbers\n    - [ ] Call Ana\n    - Rest on Friday\n    - [x] Garden\n      - [ ] Seeds\n  - Earlier');
    begin(o);
    expect(page(o)).toBe('- This week\n  - Work\n    - [ ] Report\n      - [x] Numbers\n  - [ ] Call Ana\n- Earlier\n  - Until Sun, Dec 27, 2026\n    - Work\n      - [x] Slides\n    - Rest on Friday\n    - [x] Garden\n      - [ ] Seeds');
  });

  it('has nothing to put away when nothing is over', () => {
    for (const week of ['', '\n    -', '\n    - [ ] Call Ana\n    - Work\n      - [ ] Report']) {
      const o = build(`- Plans\n  - This week${week}\n  - Earlier`);
      expect(nextWeek(o, find(o, 'Plans').id, NOW)).toEqual([]);
    }
    const o = build('- Plans\n  - Weeks\n    - Slides');
    expect(nextWeek(o, find(o, 'Plans').id, NOW)).toEqual([]);
  });

  it('makes a place for it on a page without one', () => {
    const o = build('- Plans\n  - This week\n    - Slides\n  - Before');
    begin(o);
    expect(page(o)).toBe('- This week\n  -\n- Before\n- ## Earlier\n  - Until Sun, Dec 27, 2026\n    - Slides');
  });

  it('leaves alone what a mirror shows: it lives somewhere else', () => {
    const o = build('- Plans\n  - This week\n  - Earlier\n- House\n  - Paint\n- [ ] Taxes');
    const week = find(o, 'This week').id;
    o.run([find(o, 'House'), find(o, 'Taxes')].flatMap((n) => mirror(o, n.id, week, null).drafts));
    begin(o);
    expect(o.children(week).map((id) => o.content(id)!.text)).toEqual(['Taxes']);
    expect(o.children(find(o, 'Until').id).map((id) => o.content(id)!.text)).toEqual(['House']);
    expect(o.children(ROOT).map((id) => o.get(id)!.text)).toEqual(['Plans', 'House', 'Taxes']);
    // Once that is done, it goes too.
    o.run(setDone(o, [find(o, 'Taxes').id], true));
    begin(o);
    expect(o.children(find(o, 'Until').id).map((id) => o.content(id)!.text)).toEqual(['Taxes']);
  });

  it('never puts the week into itself', () => {
    const o = build('- Plans\n  - This week\n    - Slides\n      - Earlier');
    o.run(mirror(o, find(o, 'Earlier').id, find(o, 'Plans').id, null).drafts);
    expect(nextWeek(o, find(o, 'Plans').id, NOW)).toEqual([]);
  });

  it('does not use an Earlier from the trash', () => {
    const o = build('- Plans\n  - This week\n    - Slides\n  - Earlier');
    o.run(remove(o, [find(o, 'Earlier').id]));
    begin(o);
    expect(page(o)).toBe('- This week\n  -\n- ## Earlier\n  - Until Sun, Dec 27, 2026\n    - Slides');
  });
});

describe('a block of time', () => {
  it.each([
    ['9-10:30 Report', '09:00', '10:30', 'Report'],
    ['11-12 Mail', '11:00', '12:00', 'Mail'],
    ['11 – 12: Mail', '11:00', '12:00', 'Mail'],
    ['9 to 10 Mail', '09:00', '10:00', 'Mail'],
    // From 1 to 6 is in the afternoon, and what comes after something is later than it.
    ['1-2:30 Slides', '13:00', '14:30', 'Slides'],
    ['11-1 Lunch with Kim', '11:00', '13:00', 'Lunch with Kim'],
    ['12:30-1:15 Lunch', '12:30', '13:15', 'Lunch'],
    ['6-7 Run', '18:00', '19:00', 'Run'],
    ['9-5 Work', '09:00', '17:00', 'Work'],
    // Unless it says something else.
    ['6am-7 Run', '06:00', '07:00', 'Run'],
    ['5-6am Run', '05:00', '06:00', 'Run'],
    ['8-9pm Read', '20:00', '21:00', 'Read'],
    ['9pm-10 Read', '21:00', '22:00', 'Read'],
    ['11-1pm Mail', '11:00', '13:00', 'Mail'],
    ['12 pm - 1 p.m. Lunch', '12:00', '13:00', 'Lunch'],
    ['06:00-07:00 Run', '06:00', '07:00', 'Run'],
    ['13:30-15:00 Slides', '13:30', '15:00', 'Slides'],
    ['22-24 Read', '22:00', '24:00', 'Read'],
    ['6-14 Shift', '06:00', '14:00', 'Shift'],
    ['8am-10pm Trip', '08:00', '22:00', 'Trip'],
    ['11-1am Party', '23:00', '25:00', 'Party'],
    ['10pm-6 Sleep', '22:00', '30:00', 'Sleep'],
    ['9-10 a walk', '09:00', '10:00', 'a walk'],
    ['9-10 **Report** #work', '09:00', '10:00', 'Report #work'],
  ])('is read from “%s”', (text, start, end, title) => {
    const clock = (n: number) => [Math.floor(n / 60), n % 60].map((x) => String(x).padStart(2, '0')).join(':');
    const { from, to, ...rest } = readBlock(text)!;
    expect([clock(from), clock(to), rest]).toEqual([start, end, { title }]);
  });

  it.each(['', 'Report', '9 Report', '9-10', '9-10ish', '3pm-2pm Backwards', '9am-8am Backwards', '25-26 Report', '9:75-10 Report', '2026-12-26 Report', '1-2-3 go', 'Call 9-10 people'])('is not in “%s”', (text) => {
    expect(readBlock(text)).toBeNull();
  });
});

describe('the plan of a day', () => {
  const DAY = '2026-12-28';
  const plan = (text: string, day = DAY) => {
    const o = build('');
    o.run(makePlan(o, day));
    o.run(insertTrees(o, fromText(text), planOf(day), null).drafts);
    return o;
  };
  const shown = (list: Shown[]) => list.map((a) => `${a.begins.getHours()}:${a.begins.getMinutes()}-${a.ends.getHours()}:${a.ends.getMinutes()} ${a.title}`);

  it('is a bullet of that day with a line to write on, and there is one', () => {
    const o = build('');
    o.run(makePlan(o, DAY));
    expect(o.children(DAY)).toEqual(['plan-2026-12-28']);
    expect(o.get(planOf(DAY))).toMatchObject({ text: 'Plan', kind: 'bullet', parent: DAY });
    expect(o.children(planOf(DAY))).toHaveLength(1);
    expect(makePlan(o, DAY)).toEqual([]);
    // It is above what was written there already.
    o.run(addTo(o, '2026-12-29', fromText('Rain')).drafts);
    o.run(makePlan(o, '2026-12-29'));
    expect(o.children('2026-12-29').map((id) => o.get(id)!.text)).toEqual(['Plan', 'Rain']);
  });

  it('comes back from the trash with what is in it, also when the day or all of the journal is there, and after that was emptied', () => {
    for (const gone of [planOf(DAY), DAY, JOURNAL]) {
      const o = plan('9-10 Report');
      o.run(remove(o, [gone]));
      expect(blocksOn(o, DAY)).toEqual([]);
      o.run(makePlan(o, DAY));
      expect(o.get(planOf(DAY))!.parent).toBe(DAY);
      expect(o.isDeleted(planOf(DAY))).toBe(false);
      expect(blocksOn(o, DAY).map((b) => b.title)).toEqual(['Report']);
      o.run(remove(o, [gone]));
      o.run(purge(o, gone));
      o.run(makePlan(o, DAY));
      expect(toText(o, [planOf(DAY)]).trim()).toBe('- Plan\n  -');
    }
  });

  it('keeps a time block linked to an open to-do without copying its reminder', () => {
    const o = plan('');
    const made = addTo(o, ROOT, [{ text: 'Read @' + DAY + ' 17:00 every day', kind: 'todo', children: [] }]);
    o.run(made.drafts);
    const id = made.ids[0]!;
    const label = link('→ Read', nodeLink(id));
    expect(blockLink('9-10 ' + link('Read', nodeLink(id)))).toBeNull();
    const line = addTo(o, planOf(DAY), [{ text: blockText('9-10:30', o.get(id)!), children: [] }]);
    o.run(line.drafts);
    expect(remindersIn(o.get(line.ids[0]!)!)).toEqual([]);
    expect(remindersIn(o.get(id)!)).toHaveLength(1);
    expect(blockLink('9-10:30 Prepare ' + label)).toBeNull();
    expect(blockLink('9-10:30 ' + label + ' later')).toBeNull();
    expect(blockLink('9-10:30 @2026-12-10 07:00 ' + label)).toBeNull();
    o.run([{ t: 'text', id, f: 'text', base: o.get(id)!.text, v: 'Mail @' + DAY + ' 17:00 every day' }]);
    expect(blocksOn(o, DAY)).toMatchObject([{ title: 'Mail', task: id }]);
    o.run(setDone(o, [id], true, NOW));
    expect(blocksOn(o, DAY)).toEqual([]);
    o.undo();
    expect(blocksOn(o, DAY)).toHaveLength(1);
    o.run(openList(o, PRIVATE));
    o.run(moveTo(o, [id], PRIVATE, null));
    expect(blocksOn(o, DAY)).toEqual([]);
  });

  it('has the blocks of that day, on any level and without those that were crossed out', () => {
    const o = plan('- 11-12 Mail\n- Morning\n  - [ ] 9-10:30 Report\n- [x] 2-3 Old\n  - 3-4 Older\n- Something else');
    const blocks = appointmentsOn(blocksOn(o, DAY), DAY);
    expect(shown(blocks)).toEqual(['9:0-10:30 Report', '11:0-12:0 Mail']);
    // They stand between the appointments.
    const dentist = { calendar: 'c', title: 'Dentist', start: `${DAY} 10:30`, end: `${DAY} 11:00` };
    expect(appointmentsOn([dentist, ...blocksOn(o, DAY)], DAY).map((a) => a.title)).toEqual(['Report', 'Dentist', 'Mail']);
    expect(blocksOn(o, '2026-12-29')).toEqual([]);
  });

  it('can go on after midnight', () => {
    const blocks = appointmentsOn(blocksOn(plan('- 22-24 Read\n- 11pm-1am Party', '2026-12-31'), '2026-12-31'), '2026-12-31');
    expect(shown(blocks)).toEqual(['22:0-0:0 Read', '23:0-1:0 Party']);
  });
});

describe('what the week is for', () => {
  it('is what is open under This week, on the page with a star or a day for it', () => {
    const page = '- Plans\n  - Sub\n  - This week\n    - Finish the slides\n    - [x] Call Ana\n    -\n    - [ ] Paint';
    const words = (o: Outline) => planOfWeek(o).map((n) => n.text);
    const o = build(page);
    expect(words(o)).toEqual([]);
    o.run([{ t: 'set', id: find(o, 'Plans').id, f: 'starred', v: 5 }]);
    expect(words(o)).toEqual(['Finish the slides', 'Paint']);
    expect(words(build(page.replace('Sub', '[ ] Plan the week @2026-12-27 every sun')))).toEqual(['Finish the slides', 'Paint']);
    o.run(remove(o, [find(o, 'Plans').id]));
    expect(words(o)).toEqual([]);
  });
});
