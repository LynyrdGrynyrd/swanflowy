import { describe, expect, it } from 'vitest';
import { fromText, insertTrees, insideNamed, mirror, nextWeek, Outline, remove, ROOT, setDone, toText } from '../src/index.ts';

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
