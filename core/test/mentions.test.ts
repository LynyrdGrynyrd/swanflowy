import { describe, expect, it, vi } from 'vitest';
import { addTo, finish, fromText, INBOX, insertTrees, linkMention, mentioning, mirror, MOMENTS, moveTo, nodeLink, NOTES, Outline, PRIVATE, remove, ROOT } from '../src/index.ts';

const outline = (text: string) => {
  const o = new Outline();
  o.run(insertTrees(o, fromText(text), ROOT, null).drafts);
  return o;
};
const idOf = (o: Outline, text: string) => [...o.walk()].find((n) => n.text.startsWith(text))!.id;
/** What is found, with the words that would become the link in brackets. */
const found = (o: Outline, id: string) => finish(mentioning(o, id)).map((node) => {
  const [draft] = linkMention(o, node, id);
  return draft?.t === 'text' && draft.v.replace(`](${nodeLink(id)})`, '}').replace(/\[(?=[^[]*\})/, '{');
});

it('checks the parents of actual links, leaving unrelated tags alone', () => {
  const o = outline('- Train\n- Timetable\n- Archive\n  - Tickets\n- Packing #trip\n- Platform');
  const train = idOf(o, 'Train');
  const packing = idOf(o, 'Packing');
  const link = `[Train](${nodeLink(train)})`;
  // Introduce the links out of order. One is in a note, one points to itself and one is in the trash.
  for (const name of ['Platform', 'Train', 'Tickets', 'Timetable']) {
    const f = name === 'Timetable' ? 'note' : 'text';
    const node = o.get(idOf(o, name))!;
    o.run([{ t: 'text', id: node.id, f, base: node[f], v: `${node[f]} ${link}` }]);
  }
  o.run(remove(o, [idOf(o, 'Archive')]));
  const checked = vi.spyOn(o, 'isDeleted');
  expect(o.linkedFrom(train).map((n) => n.text)).toEqual(['Timetable', `Platform ${link}`]);
  expect(checked).not.toHaveBeenCalledWith(packing);
});

describe('what mentions a bullet without a link', () => {
  it('is found by its whole name, whatever its accents and capitals', () => {
    const o = outline('- Zoë Lund\n- Call zoe lund about the deck\n- Zoé  Lund\n- ZOË LUND\n- Zoe Lundgren\n- Ask Lund\n- Trip\n  > with friends\n  > and Zoë Lund, by train');
    expect(found(o, idOf(o, 'Zoë'))).toEqual(['Call {zoe lund} about the deck', '{ZOË LUND}', 'with friends\nand {Zoë Lund}, by train']);
  });

  it('is only what is a word there, and can become a link', () => {
    const o = outline('- Ana\n- Banana, Anabel, Ana2\n- #ana @ana\n- `Ana` https://example.com/ana [Ana](https://example.com)\n- Ana-Maria\n- Ask **Ana** or Bo\n- Anabel, then Ana');
    expect(found(o, idOf(o, 'Ana'))).toEqual(['{Ana}-Maria', 'Ask **{Ana}** or Bo', 'Anabel, then {Ana}']);
  });

  it('also finds the whole @tag of a person, even with a short name, and leaves the tag alone', () => {
    const o = outline('- Ask @ZoE_Lund and @Li\n- Ask @Zoe and @Li_Na\n- Trip\n  > with @Zoë_Lund\n- `@Li` [@Li](https://example.com)\n- Book @Li_Wei\n- Li');
    const { drafts, ids: [zoe, li] } = addTo(o, MOMENTS, fromText('- Zoë Lund\n- Li\n  - Inside @Li'));
    o.run(drafts);
    const about = (id: string) => finish(mentioning(o, id)).map((n) => n.text);
    expect(about(zoe!)).toEqual(['Ask @ZoE_Lund and @Li', 'Trip']);
    expect(about(li!)).toEqual(['Ask @ZoE_Lund and @Li']);
    expect(linkMention(o, o.get(idOf(o, 'Ask'))!, li!)).toEqual([]);
  });

  it('omits existing links, mirrors, code and deleted bullets when looking for @tags', () => {
    const o = outline('- Ask @Ana\n- Call @Ana\n- Invite @Ana\n- Shelf');
    const { drafts, ids } = addTo(o, MOMENTS, fromText('Ana'));
    o.run(drafts);
    const ana = ids[0]!;
    o.run([{ t: 'text', id: idOf(o, 'Call'), f: 'text', base: 'Call @Ana', v: `Call @Ana, see [her](${nodeLink(ana)})` }]);
    o.run(mirror(o, idOf(o, 'Ask'), idOf(o, 'Shelf'), null).drafts);
    o.run(remove(o, [idOf(o, 'Invite')]));
    o.run(insertTrees(o, [{ text: '@Ana', kind: 'code', children: [] }], ROOT, null).drafts);
    expect(finish(mentioning(o, ana)).map((n) => n.text)).toEqual(['Ask @Ana']);
  });

  it('is not what is in it, what has a link already, a mirror, or the trash', () => {
    const o = outline('- Ana\n  - Ana likes tea\n- Ana one\n- Ana two\n- Ana three\n- Shelf');
    const ana = idOf(o, 'Ana');
    o.run([{ t: 'text', id: idOf(o, 'Ana one'), f: 'text', base: 'Ana one', v: `Ana one, see [her](${nodeLink(ana)})` }]);
    o.run(mirror(o, idOf(o, 'Ana two'), idOf(o, 'Shelf'), null).drafts);
    o.run(remove(o, [idOf(o, 'Ana three')]));
    expect(found(o, ana)).toEqual(['{Ana} two']);
  });

  it('is not code, and not what the app calls a day', () => {
    const o = outline('- March\n- In March');
    o.run(addTo(o, '2026-03-02', fromText('It is march')).drafts);
    o.run(insertTrees(o, [{ text: 'march = 3', kind: 'code', note: 'for march', children: [] }], ROOT, null).drafts);
    expect(found(o, idOf(o, 'March'))).toEqual(['for {march}', 'In {March}', 'It is {march}']);
  });

  it('is not looked for when the name is no name', () => {
    const o = outline('- to\n- 5 @2026-12-25\n- go to 5\n- \n- y [x]\n- a y [x]');
    for (const name of ['to', '5', '', 'y [x]']) expect(found(o, idOf(o, name))).toEqual([]);
    for (const list of [INBOX, NOTES, '2026-12-25']) {
      o.run(addTo(o, list, fromText('The inbox, notes and Friday, December 25, 2026')).drafts);
      expect(found(o, list)).toEqual([]);
    }
  });

  it('becomes a link with the same words', () => {
    const o = outline('- Zoë\n- Ask **zoe** (soon)\n- Trip\n  > With Zoë.');
    const zoe = idOf(o, 'Zoë');
    for (const node of finish(mentioning(o, zoe))) o.run(linkMention(o, node, zoe));
    expect(o.get(idOf(o, 'Ask'))!.text).toBe(`Ask **[zoe](${nodeLink(zoe)})** (soon)`);
    expect(o.get(idOf(o, 'Trip'))!.note).toBe(`With [Zoë](${nodeLink(zoe)}).`);
    expect(found(o, zoe)).toEqual([]);
    expect(o.linkedFrom(zoe)).toHaveLength(2);
    // One that says something else by now, or is gone, stays as it is.
    const ask = o.get(idOf(o, 'Ask'))!;
    o.run([{ t: 'text', id: ask.id, f: 'text', base: ask.text, v: 'Ask Bo' }]);
    expect(linkMention(o, ask, zoe)).toEqual([]);
  });
});

describe('link labels that follow a rename', () => {
  it('changes just matching local links after writing, together with one Undo, including links in notes', () => {
    const o = outline('- Boat\n- Plans\n- Tickets\n- Old');
    const boat = idOf(o, 'Boat');
    const plans = idOf(o, 'Plans');
    const tickets = idOf(o, 'Tickets');
    const old = idOf(o, 'Old');
    const link = (name: string) => `[${name}](${nodeLink(boat)})`;
    const see = (name: string) => `${link(name)} and ${link('Port')} and ${link(name)} with \`${link('Boat')}\``;
    o.run([
      { t: 'text', id: plans, f: 'text', base: 'Plans', v: see('Boat') },
      { t: 'text', id: plans, f: 'note', base: '', v: 'Note ' + link('Boat') },
      { t: 'text', id: tickets, f: 'text', base: 'Tickets', v: link('Boat') },
      { t: 'set', id: tickets, f: 'kind', v: 'code' },
      { t: 'text', id: old, f: 'text', base: 'Old', v: link('Boat') },
      ...remove(o, [old]),
    ]);
    const looked = vi.spyOn(o, 'linkedFrom');
    const rename = (v: string) => o.run([{ t: 'text', id: boat, f: 'text', base: o.get(boat)!.text, v }], { typing: true });
    for (const name of ['', 'P', 'Po', 'Port', '**Port** map @2030-04-04']) rename(name);
    expect(looked).not.toHaveBeenCalled();
    o.finishRename();
    expect(looked).toHaveBeenCalledTimes(1);
    expect(o.get(plans)).toMatchObject({ text: see('Port map'), note: 'Note ' + link('Port map') });
    expect(o.get(tickets)!.text).toBe(link('Boat'));
    expect(o.get(old)!.text).toBe(link('Boat'));
    expect(o.undo()?.change?.id).toBe(boat);
    expect(o.get(boat)!.text).toBe('Boat');
    expect(o.get(plans)).toMatchObject({ text: see('Boat'), note: 'Note ' + link('Boat') });
    expect(o.redo()?.change?.id).toBe(boat);
    expect(o.get(plans)!.text).toBe(see('Port map'));
  });

  it('cannot send a new private label along with a link moved elsewhere during Undo', () => {
    const o = outline('- Public');
    const privateRows = addTo(o, PRIVATE, fromText('Old\nSee'));
    o.run(privateRows.drafts);
    const [title, source] = privateRows.ids as [string, string];
    const text = '[Old](' + nodeLink(title) + ')';
    o.run([{ t: 'text', id: source, f: 'text', base: 'See', v: text }]);
    o.run([{ t: 'text', id: title, f: 'text', base: 'Old', v: 'Private name' }]);
    expect(o.get(source)?.text).toBe(text);
    o.undo();
    // Another device can file the link outside Private, even before the rename syncs.
    o.run(moveTo(o, [source], idOf(o, 'Public'), null), { undo: false });
    o.redo();
    expect(o.get(title)?.text).toBe('Private name');
    expect(o.get(source)?.text).toBe(text);
  });

  it('never writes a hidden name into a more visible list', () => {
    for (const parent of [PRIVATE, MOMENTS, '2030-03-24']) {
      const o = outline('- Public');
      const source = idOf(o, 'Public');
      const first = addTo(o, parent, fromText('Old'));
      o.run(first.drafts);
      const id = first.ids[0]!;
      const text = '[Old](' + nodeLink(id) + ')';
      o.run([{ t: 'text', id: source, f: 'text', base: 'Public', v: text }]);
      o.run([{ t: 'text', id, f: 'text', base: 'Old', v: 'Hidden' }], { typing: true });
      o.finishRename();
      expect(o.get(source)!.text).toBe(text);
    }
  });
});
