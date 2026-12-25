import { describe, expect, it } from 'vitest';
import { addCard, addTo, cardColumn, fromText, insideNamed, linesFor, mirror, nextStep, Outline, PRIVATE, spendUntil, toggleDone, toText, type Card } from '../src/index.ts';

const NOW = new Date(2026, 11, 25, 12);
const card = (more: Partial<Card> = {}): Card => ({ name: 'Blue card', opened: '2026-12-25', spendBy: '2027-03-25', amount: 4000, hasFee: true, ...more });
const lines = (more?: Partial<Card>, now = NOW) => linesFor(card(more), now).slice(1).map((t) => (t.kind === 'todo' ? `[ ] ${t.text}` : t.text));

describe('what there is to do for a card', () => {
  it('is to meet the spending, to look for the bonus, and to decide before the fee', () => {
    expect(linesFor(card(), NOW)[0]).toEqual({ text: 'The bonus, its terms, and a link to the offer', children: [] });
    expect(lines()).toEqual([
      'Opened: Fri, Dec 25, 2026',
      '[ ] Meet the spending: $4,000 by Thu, Mar 25, 2027 @2027-02-23',
      '[ ] Is the bonus there? @2027-04-25',
      '[ ] Keep, downgrade or cancel @2027-11-25 every year',
    ]);
  });

  it('has no spending without a day, and then the bonus is asked about after four months', () => {
    expect(lines({ spendBy: '', amount: null })).toEqual(['Opened: Fri, Dec 25, 2026', '[ ] Is the bonus there? @2027-04-25', '[ ] Keep, downgrade or cancel @2027-11-25 every year']);
    expect(lines({ amount: null })[1]).toBe('[ ] Meet the spending by Thu, Mar 25, 2027 @2027-02-23');
  });

  it('has nothing to decide without a yearly fee', () => {
    expect(lines({ hasFee: false }).join()).not.toContain('Keep');
  });

  it('comes at once when there are less than 30 days left, and on the last day too', () => {
    expect(lines({ opened: '2026-10-10', spendBy: '2027-01-10' })[1]).toBe('[ ] Meet the spending: $4,000 by Sun, Jan 10, 2027 @2026-12-25');
    expect(lines({ opened: '2026-09-25', spendBy: '2026-12-25' })[1]).toBe('[ ] Meet the spending: $4,000 by Fri, Dec 25, 2026 @2026-12-25');
    expect(lines({ opened: '2026-09-24', spendBy: '2026-12-24' })).toEqual(['Opened: Thu, Sep 24, 2026', '[ ] Is the bonus there? @2027-01-24', '[ ] Keep, downgrade or cancel @2027-08-24 every year']);
  });

  it('is only the next yearly fee for an old one', () => {
    expect(lines({ opened: '2021-06-10', spendBy: '', amount: null })).toEqual(['Opened: Thu, Jun 10, 2021', '[ ] Keep, downgrade or cancel @2027-05-10 every year']);
    // Today is not over yet.
    expect(lines({ opened: '2021-01-25', spendBy: '', amount: null }).at(-1)).toBe('[ ] Keep, downgrade or cancel @2026-12-25 every year');
    expect(lines({ opened: '2021-01-24', spendBy: '', amount: null }).at(-1)).toBe('[ ] Keep, downgrade or cancel @2027-12-24 every year');
  });

  it('is on the last day of a month that is too short', () => {
    expect(lines({ opened: '2026-10-31', spendBy: '2027-01-31' }, new Date(2026, 9, 31))).toEqual([
      'Opened: Sat, Oct 31, 2026', '[ ] Meet the spending: $4,000 by Sun, Jan 31, 2027 @2027-01-01', '[ ] Is the bonus there? @2027-02-28', '[ ] Keep, downgrade or cancel @2027-09-30 every year',
    ]);
    // Eleven months after March 31 it is February.
    expect(lines({ opened: '2022-03-31', spendBy: '' }).at(-1)).toBe('[ ] Keep, downgrade or cancel @2027-02-28 every year');
  });

  it('is offered three months for the spending, but not when they are over', () => {
    expect(spendUntil('2026-12-25', NOW)).toBe('2027-03-25');
    expect(spendUntil('2026-11-30', NOW)).toBe('2027-02-28');
    expect(spendUntil('2026-09-25', NOW)).toBe('2026-12-25');
    expect(spendUntil('2026-09-24', NOW)).toBe('');
    // While a day is being typed.
    for (const day of ['', '0002-12-25', '2026-02-31']) expect(spendUntil(day, NOW)).toBe('');
  });
});

describe('a page for cards', () => {
  const page = (text = '- Interested\n- Working on it\n- Bonus received\n- Closed') => {
    const o = new Outline();
    const { drafts, ids } = addTo(o, PRIVATE, fromText(`- Cards\n${text.replace(/^/gm, '  ')}`));
    o.run(drafts);
    const add = (more?: Partial<Card>) => { const { drafts, ...at } = addCard(o, ids[0]!, card(more), NOW); o.run(drafts); return at; };
    return { o, id: ids[0]!, add, text: () => toText(o, o.children(ids[0]!)).replaceAll('\t', '  ') };
  };

  it('gets a card where it is worked on, in one step', () => {
    const { o, id, add } = page();
    const { column, card: made } = add();
    expect(column).toBe(insideNamed(o, id, 'Working on it'));
    expect(o.children(column)).toEqual([made]);
    expect(o.get(made)!.text).toBe('Blue card');
    expect(nextStep(o, made)?.text).toContain('Meet the spending');
    o.undo();
    expect(o.children(column)).toEqual([]);
  });

  it('is a page for cards by what is in it, whatever the others are called', () => {
    const { o, id, add } = page('- Maybe\n- Now\n- Bonus received');
    expect(o.get(add().column)!.text).toBe('Now');
    expect(cardColumn(o, insideNamed(o, id, 'Now')!)).toBeUndefined();
    expect(cardColumn(page('- Interested\n- Working on it').o, id)).toBeUndefined();
    const alone = page('- Bonus received');
    expect(alone.o.get(alone.add().column)!.text).toBe('Bonus received');
  });

  it('moves the one that you were interested in, with what is in it, and takes it back in one step', () => {
    const { o, add, text } = page('- Interested\n  - blue CARD\n    - Offer from the mail\n  - Green card\n- Working on it\n  - Red card\n- Bonus received');
    const before = text();
    const { card: moved } = add();
    expect(o.children(o.get(moved)!.parent).map((id) => o.get(id)!.text)).toEqual(['Red card', 'blue CARD']);
    expect(o.children(moved).map((id) => o.get(id)!.text)).toEqual(['Offer from the mail', ...linesFor(card(), NOW).map((t) => t.text)]);
    expect(text().match(/blue card/gi)).toHaveLength(1);
    o.undo();
    expect(text()).toBe(before);
  });

  it('makes another one when that is finished, or stands further on', () => {
    const { o, id, add, text } = page('- Interested\n  - Blue card\n- Working on it\n  - Blue card\n- Bonus received\n  - Blue card');
    o.run(toggleDone(o, [o.children(insideNamed(o, id, 'Interested')!)[0]!]));
    add();
    expect(text().match(/Blue card/g)).toHaveLength(4);
  });

  it('moves a mirror, and the lines go to its original', () => {
    const { o, id, add } = page();
    const { drafts, ids: [original] } = addTo(o, PRIVATE, fromText('- Blue card'));
    o.run(drafts);
    const [first] = o.children(id);
    const { drafts: made, id: row } = mirror(o, original!, first!, null);
    o.run(made);
    const { card: moved, column } = add();
    expect(moved).toBe(row);
    expect(o.children(first!)).toEqual([]);
    expect(o.children(column)).toEqual([row]);
    expect(o.children(original!)).toHaveLength(5);
    expect(o.children(row)).toEqual([]);
  });
});
