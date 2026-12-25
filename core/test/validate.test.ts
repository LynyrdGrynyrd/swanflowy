import { describe, expect, it } from 'vitest';
import { blankNode, fromOpml, newId, readNode, readOp, ROOT, type Node, type ScalarField, type ScalarFields } from '../src/index.ts';

describe('what comes from outside', () => {
  it('has all fields of a bullet, on their own and with a new one', () => {
    // A new field is missing here first of all: the types ask for it.
    const all: Required<ScalarFields> = { done: 1, collapsed: true, starred: 2, kind: 'todo', view: 'board', deleted: 3, priority: 1, lastDone: 4 };
    const node: Node = { ...blankNode(newId(), ROOT, 'a0', { text: 'x', by: 'Helper' }), ...all };
    expect(readNode(node, node.id)).toEqual(node);
    for (const f of Object.keys(all) as ScalarField[]) expect(readOp({ op: newId(), t: 'set', id: node.id, ts: 1, f, v: all[f] })).toMatchObject({ f, v: all[f] });
    // Older apps don't know the last two, and what says nothing is left out.
    const old = { ...blankNode(node.id, ROOT, 'a0'), priority: null, lastDone: undefined };
    expect(readNode(old, old.id)).toEqual(blankNode(node.id, ROOT, 'a0', { created: old.created, updated: old.updated }));
  });

  it('gets no attachment from another file that the server would refuse', () => {
    const file = { id: 'f', hash: 'a1'.repeat(32), name: 'p.png', type: 'image/png', size: 1 };
    const opml = (files: unknown) => `<opml><body><outline text="x" _id="one" _files="${JSON.stringify(files).replaceAll('"', '&quot;')}"/></body></opml>`;
    expect(fromOpml(opml([file, { ...file, id: 'with a space' }, { id: 'g', hash: file.hash }, null]))).toMatchObject([{ files: [file] }]);
    expect(fromOpml(opml({}))).toMatchObject([{ text: 'x' }]);
  });
});
