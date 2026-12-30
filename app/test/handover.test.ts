import { blankNode, Outline, ROOT, type Pending } from '@swanflowy/core';
import { expect, it } from 'vitest';
import { handover } from '../src/data/handover.ts';

const closed = new Set(['old']);
const edit = (text: string, ts: number, tab = 'old'): Pending => ({
  tab, n: 1, op: { t: 'create', id: tab, op: tab + '1', ts: 1, node: blankNode(tab, ROOT, 'a0', { text, created: 1, updated: ts }) },
});

it('leaves active writers alone and reuses the journal only while holding the previous lock', () => {
  const old = edit('Milk', 1);
  const live = edit('Tea', 2, 'live');
  const { entries, needsWrite } = handover(closed, closed, [live, old], [live]);
  expect(entries).toEqual([old]);
  const adopted = entries[0]!;
  adopted.tab = 'new';
  expect(needsWrite(adopted)).toBe(false);
  expect(needsWrite({ ...adopted, n: 2 })).toBe(true);
  expect(handover(closed, new Set(), [old], []).needsWrite(adopted)).toBe(true);
  expect(handover(closed, closed, [], [old]).needsWrite(adopted)).toBe(true);
});

it.each(['message', 'disk', 'closing'])('retains the newest typing from %s across an offline restart', (newest) => {
  const o = new Outline();
  const latest = (source: string) => source === newest ? edit('Milk and eggs', 2) : edit('Milk', 1);
  o.importPending([latest('message')]);
  const disk = latest('disk');
  const { entries, needsWrite } = handover(closed, closed, [disk], [latest('closing')]);
  o.importPending(entries);
  let journal = [disk];
  o.onChange = ({ putOps }) => {
    const changed = putOps.filter(needsWrite);
    if (changed.length) journal = changed;
  };
  o.adopt((tab) => closed.has(tab));
  const reader = new Outline();
  reader.importPending(journal);
  expect(reader.get('old')?.text).toBe('Milk and eggs');
  expect(reader.pendingCount).toBe(1);
  expect(journal[0]!.tab).toBe(newest === 'disk' ? 'old' : o.tab);
});
