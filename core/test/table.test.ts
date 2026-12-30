import { describe, expect, it } from 'vitest';
import {
  addColumn, cellAt, fromCopy, fromOpml, fromText, insertTrees, layout, mirror, moveTo, outdent, Outline, remove, removeColumn, restore, ROOT, setDone, swapColumns, toCopy, toList, toOpml, toPage, toText, type Draft,
} from '../src/index.ts';
import { MemoryServer, settle } from './memory-server.ts';

/** A table called Food, with a row that is one cell short. */
function food() {
  const o = new Outline({ now: () => 1000 });
  o.run(insertTrees(o, fromText(`
- Food
  - What
    - Price
    - Where
  - Bread
    - 3
    - Bakery
  - Milk
    - 2
- Later`), ROOT, null).drafts);
  const id = (text: string) => [...o.walk()].find((n) => n.text === text)!.id;
  o.run([{ t: 'set', id: id('Food'), f: 'view', v: 'table' }]);
  const cells = (rows = layout(o, ROOT, { showDone: false }).tables.get(id('Food'))!) =>
    rows.map(({ row, cells }) => [row, ...cells].map((r) => o.get(r.cid)!.text));
  return { o, id, cells };
}
const run = (o: Outline, drafts: Draft[]) => o.run(drafts);

describe('tables', () => {
  it('have a row for each bullet, and its own text is the first cell', () => {
    const { o, id, cells } = food();
    expect(cells()).toEqual([['What', 'Price', 'Where'], ['Bread', '3', 'Bakery'], ['Milk', '2']]);
    const all = layout(o, ROOT, { showDone: false });
    expect(all.rows.map((r) => [o.get(r.id)!.text, r.view])).toEqual([['Food', 'table'], ['Later', 'list']]);
    // On its own page, and as a list when it is folded.
    expect(cells(layout(o, id('Food'), { showDone: false }).tables.get('')).length).toBe(3);
    o.run([{ t: 'set', id: id('Food'), f: 'collapsed', v: true }]);
    expect(layout(o, ROOT, { showDone: false }).tables.size).toBe(0);
  });

  it('keep each cell in its column when one is completed, and the header', () => {
    const { o, id, cells } = food();
    run(o, setDone(o, [id('3'), id('What'), id('Milk')], true));
    expect(cells()).toEqual([['What', 'Price', 'Where'], ['Bread', '3', 'Bakery']]);
  });

  it('put a blank cell where one is deleted or moved away, but not at the end of a row', () => {
    const { o, id, cells } = food();
    run(o, remove(o, [id('3')]));
    expect(cells()[1]).toEqual(['Bread', '', 'Bakery']);
    run(o, moveTo(o, [id('Price')], ROOT, null));
    expect(cells()[0]).toEqual(['What', '', 'Where']);
    run(o, remove(o, [id('Bakery')]));
    expect(cells()[1]).toEqual(['Bread', '']);
    // Two at once, and a whole row.
    run(o, insertTrees(o, fromText('- a\n- b\n- c'), id('Milk'), id('2')).drafts);
    run(o, remove(o, [id('2'), id('a'), id('c')]));
    expect(cells()[2]).toEqual(['Milk', '', '', 'b']);
    run(o, remove(o, [id('Milk'), id('b')]));
    expect(cells()).toHaveLength(2);
    o.undo();
    expect(cells()[2]).toEqual(['Milk', '', '', 'b']);
  });

  it.each([false, true])('keeps one place when two devices clear the same price (reverse: %s)', (reverse) => {
    const { o: a, id } = food();
    const b = new Outline(), reader = new Outline(), server = new MemoryServer();
    const row = id('Bread'), price = id('3');
    const cells = (o: Outline) => o.children(row).map((c) => o.get(c)!.text);
    settle(a, server);
    settle(b, server);
    for (const o of [a, b]) o.run(remove(o, [price]));
    const order = reverse ? [b, a] : [a, b];
    for (const o of [...order, order[0]!, reader]) settle(o, server);
    for (const o of [a, b, reader]) expect(cells(o)).toEqual(['', 'Bakery']);
  });

  it.each([false, true])('keeps writing in the replacement if another device moves the same cell (reverse: %s)', (reverse) => {
    const { o: a, id } = food();
    const b = new Outline(), reader = new Outline(), server = new MemoryServer();
    const row = id('Bread'), price = id('3');
    settle(a, server);
    settle(b, server);
    a.run(moveTo(a, [price], ROOT, null));
    b.run(remove(b, [price]));
    b.run([{ t: 'text', id: b.children(row)[0]!, f: 'text', base: '', v: '4' }]);
    for (const o of reverse ? [b, a, b, reader] : [a, b, a, reader]) settle(o, server);
    for (const o of [a, b, reader]) expect(o.children(row).map((c) => o.get(c)!.text)).toEqual(['4', 'Bakery']);
  });

  it('keeps what the other device wrote when undoing the deletion that made the blank', () => {
    const { o: a, id } = food();
    const b = new Outline(), reader = new Outline(), server = new MemoryServer();
    const row = id('Bread'), price = id('3');
    settle(a, server);
    settle(b, server);
    for (const o of [a, b]) o.run(remove(o, [price]));
    b.run([{ t: 'text', id: b.children(row)[0]!, f: 'text', base: '', v: '4' }]);
    for (const o of [a, b, a]) settle(o, server);
    a.undo();
    for (const o of [a, reader]) settle(o, server);
    expect(reader.children(row).map((c) => reader.get(c)!.text)).toEqual(['3', '4', 'Bakery']);
  });

  it('leaves separate blanks after undo, restoring from Trash and clearing an adjacent cell', () => {
    const { o, id, cells } = food();
    const row = id('Bread'), price = id('3');
    o.run(remove(o, [price]));
    o.undo();
    expect(cells()[1]).toEqual(['Bread', '3', 'Bakery']);
    o.run(remove(o, [price]));
    expect(cells()[1]).toEqual(['Bread', '', 'Bakery']);
    o.run(restore(o, price));
    expect(cells()[1]).toEqual(['Bread', '3', '', 'Bakery']);
    o.run(remove(o, [price, o.children(row)[1]!]));
    expect(cells()[1]).toEqual(['Bread', '', '', 'Bakery']);
  });

  it('do the same for a row that is mirrored into one', () => {
    const { o, id } = food();
    run(o, insertTrees(o, fromText('- Eggs\n  - 4\n  - Farm'), ROOT, null).drafts);
    run(o, mirror(o, id('Eggs'), id('Food'), null).drafts);
    run(o, remove(o, [id('4')]));
    expect(o.children(id('Eggs')).map((c) => o.get(c)!.text)).toEqual(['', 'Farm']);
  });

  it('leave lists and boards alone', () => {
    const { o, id } = food();
    o.run([{ t: 'set', id: id('Food'), f: 'view', v: 'board' }]);
    expect(remove(o, [id('3')])).toHaveLength(1);
    expect(moveTo(o, [id('Price')], ROOT, null)).toHaveLength(1);
  });

  it('make a cell, with the blank ones before it', () => {
    const { o, id, cells } = food();
    expect(cellAt(o, id('Bread'), 0)).toEqual({ drafts: [], id: id('Bread') });
    expect(cellAt(o, id('Bread'), 2)).toEqual({ drafts: [], id: id('Bakery') });
    const made = cellAt(o, id('Milk'), 4);
    run(o, [...made.drafts, { t: 'text', id: made.id, f: 'text', base: '', v: 'here' }]);
    expect(cells()[2]).toEqual(['Milk', '2', '', '', 'here']);
  });

  it('get a column anywhere, and lose one', () => {
    const { o, id, cells } = food();
    run(o, addColumn(o, id('Food'), 1));
    expect(cells()).toEqual([['What', '', 'Price', 'Where'], ['Bread', '', '3', 'Bakery'], ['Milk', '', '2']]);
    run(o, removeColumn(o, id('Food'), 1));
    // At the end only the header gets a cell.
    run(o, addColumn(o, id('Food'), 3));
    expect(cells()).toEqual([['What', 'Price', 'Where', ''], ['Bread', '3', 'Bakery'], ['Milk', '2']]);
    run(o, removeColumn(o, id('Food'), 2));
    expect(cells()).toEqual([['What', 'Price', ''], ['Bread', '3'], ['Milk', '2']]);
  });

  it('get two columns in the other order, also where a row has only one of them', () => {
    const { o, id, cells } = food();
    run(o, [...insertTrees(o, fromText('- Salt'), id('Food'), id('Milk')).drafts, ...setDone(o, [id('Bread')], true)]);
    run(o, swapColumns(o, id('Food'), 1));
    run(o, setDone(o, [id('Bread')], false));
    expect(cells()).toEqual([['What', 'Where', 'Price'], ['Bread', 'Bakery', '3'], ['Milk', '', '2'], ['Salt']]);
    o.undo();
    o.undo();
    expect(cells()).toEqual([['What', 'Price', 'Where'], ['Milk', '2'], ['Salt']]);
  });

  it('end where a row shows the table itself', () => {
    const { o, id, cells } = food();
    run(o, mirror(o, id('Food'), id('Food'), id('Bread')).drafts);
    expect(cells()[2]).toEqual(['Food']);
    expect(addColumn(o, id('Food'), 1)).toHaveLength(3);
    expect(toList(o, [id('Food')])).toContain('<td>Food</td>');
  });

  it('are still tables in a file and in a copy, which an older app then refuses as a whole', () => {
    const { o, id } = food();
    const again = new Outline();
    again.run(insertTrees(again, fromOpml(toOpml(o, [id('Food')])), ROOT, null).drafts);
    expect([...again.walk()][0]!.view).toBe('table');
    expect(JSON.parse(toCopy(o)).copy).toBe(2);
    const back = new Outline();
    expect(fromCopy(back, toCopy(o))).toMatchObject({ damaged: 0 });
    // Without a table, older ones can read it as before.
    o.run([{ t: 'set', id: id('Food'), f: 'view', v: 'list' }]);
    expect(JSON.parse(toCopy(o)).copy).toBe(1);
  });

  it('are copied as a table, as a whole or some of the rows', () => {
    const { o, id } = food();
    const mark = (ids: string[]) => `data-swanflowy="${toText(o, ids).length}"`;
    expect(toList(o, [id('Food')])).toBe(`<p>Food</p><table ${mark([id('Food')])}><tr><th>What</th><th>Price</th><th>Where</th></tr>`
      + '<tr><td>Bread</td><td>3</td><td>Bakery</td></tr><tr><td>Milk</td><td>2</td><td></td></tr></table>');
    expect(toList(o, [id('Bread'), id('Milk')])).toBe(`<table ${mark([id('Bread'), id('Milk')])}><tr><th>Bread</th><th>3</th><th>Bakery</th></tr><tr><td>Milk</td><td>2</td><td></td></tr></table>`);
    // Cells, and a table among other bullets, are in a list.
    expect(toList(o, [id('3'), id('Bakery')])).toBe(`<ul ${mark([id('3'), id('Bakery')])}><li>3</li><li>Bakery</li></ul>`);
    expect(toList(o, [id('Food'), id('Later')])).toMatch(/^<ul [^>]+><li>Food<table><tr>.*<\/table><\/li><li>Later<\/li><\/ul>$/);
  });

  it('are a table on a page to give away, with what is in a cell', () => {
    const { o, id } = food();
    run(o, insertTrees(o, fromText('- open <late>'), id('Bakery'), null).drafts);
    run(o, setDone(o, [id('3')], true));
    const page = toPage(o, id('Food'), { showDone: false, contents: () => undefined });
    expect(page).toContain('<table><tr><th><div');
    expect(page).toMatch(/<td><div id="[^"]+" class="bullet done">3<\/div><\/td><td><div id="[^"]+" class="bullet">Bakery<ul><li[^>]*>open &lt;late&gt;<\/li><\/ul><\/div><\/td>/);
    expect(page).toMatch(/2<\/div><\/td><td><\/td><\/tr><\/table>/);
  });

  it('need no blank cell in a row that goes away itself, also as part of its table', () => {
    const { o, id } = food();
    expect(remove(o, [id('Food'), id('3')]).filter((d) => d.t === 'create')).toEqual([]);
  });

  it('keep the other cells and rows in their places when one is moved out, as in a search', () => {
    const { o, id, cells } = food();
    run(o, outdent(o, [id('3')], id('Bread')));
    expect(cells()).toEqual([['What', 'Price', 'Where'], ['Bread', '', 'Bakery'], ['3'], ['Milk', '2']]);
    run(o, outdent(o, [id('Bread')], id('Food')));
    expect(cells()).toEqual([['What', 'Price', 'Where'], ['3'], ['Milk', '2']]);
    expect(o.children(id('Bread'))).toHaveLength(2);
  });

  it('are copied with their note, also without a title', () => {
    const { o, id } = food();
    run(o, [{ t: 'text', id: id('Food'), f: 'note', base: '', v: 'Without tax' }, { t: 'text', id: id('Food'), f: 'text', base: 'Food', v: '' }]);
    expect(toList(o, [o.children(ROOT)[0]!])).toContain('Without tax');
  });

  it('get a blank cell also when a cell is moved together with its table, or out of a row that is a list elsewhere', () => {
    const { o, id } = food();
    run(o, moveTo(o, [id('Food'), id('3')], id('Later'), null));
    expect(o.children(id('Bread')).map((c) => o.get(c)!.text)).toEqual(['', 'Bakery']);
    const other = food();
    const [bread, table] = [other.id('Bread'), other.id('Food')];
    run(other.o, moveTo(other.o, [bread], ROOT, null));
    run(other.o, mirror(other.o, bread, table, null).drafts);
    run(other.o, outdent(other.o, [other.id('3')], bread));
    expect(other.o.children(bread).map((c) => other.o.get(c)!.text)).toEqual(['', 'Bakery']);
  });
});
