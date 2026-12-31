import { describe, expect, it } from 'vitest';
import { addTo, IDEAS, INBOX, isShared, LIST_FOR, LISTS, nameOfList, NOTES, Outline, OWN } from '../src/index.ts';

const one = (text: string) => [{ text, children: [] }];

describe('the lists of the app itself', () => {
  it.each(Object.keys(OWN))('%s is the same one on every device', (id) => expect(isShared(id)).toBe(true));

  it.each(Object.keys(LISTS))('%s is made with its name, and stays when its first entry is taken back', (id) => {
    const o = new Outline();
    o.run(addTo(o, id, one('first')).drafts);
    expect(o.get(id)!.text).toBe(nameOfList(id));
    o.undo();
    expect([o.isDeleted(id), o.children(id)]).toEqual([false, []]);
  });

  it('Inbox and Ideas have the newest on top, Notes keeps the order of the writer', () => {
    expect(LIST_FOR).toEqual({ todo: INBOX, note: NOTES, idea: IDEAS });
    const o = new Outline();
    const firstIn = (id: string) => {
      for (const text of ['old', 'new']) o.run(addTo(o, id, one(text)).drafts);
      return o.get(o.children(id)[0]!)!.text;
    };
    expect(Object.keys(LISTS).filter((id) => firstIn(id) === 'new')).toEqual(Object.values(LIST_FOR).filter((id) => id !== NOTES));
  });
});
