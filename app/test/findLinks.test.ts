import { expect, it, vi } from 'vitest';
import {
  addTo, finish, fromText, link, mirror, MOMENTS, moveTo, nodeLink, NOTES, openList, Outline, plainText, PRIVATE, restore, searchLink,
} from '@swanflowy/core';
import { findingLinks, type WrittenLink } from '../src/panels/findLinks.ts';
import { inPieces } from '../src/pieces.ts';

const source = (o: Outline) => (id: string) => [...o.ancestors(id), o.get(id)!].map((n) => plainText(n.text)).join(' › ');
const site = 'https://rail.example/times?from=A&to=B#departures';

it('finds written links in titles and notes, counting repeats per original and ignoring code and other schemes', () => {
  const o = new Outline();
  const label = link('**Tímés**', site);
  const made = addTo(o, NOTES, [
    { text: `Trip ${label}`, note: `See ${label} or https://bus.example/. \`${site}\` [Call](tel:123)`, children: [] },
    { text: `Other ${site}, [wrong](https://%)`, children: [] },
    { kind: 'code', text: 'https://code.example', note: 'See http://more.example', children: [] },
  ]);
  o.run(made.drafts);
  o.run(mirror(o, made.ids[0]!, NOTES, null).drafts);
  const web = (query = '') => finish(findingLinks(o, 'web', query, source(o)));
  const before = o.snapshot();
  expect(web()).toMatchObject([
    { id: made.ids[0], label: 'Tímés', host: 'rail.example', href: site, count: 2 },
    { id: made.ids[0], label: 'bus.example', href: 'https://bus.example/' },
    { id: made.ids[1], label: 'rail.example', href: site, count: 1 },
    { id: made.ids[2], label: 'more.example', href: 'http://more.example' },
  ]);
  expect(web('RAIL.EXAMPLE').map((r) => r.id)).toEqual(made.ids.slice(0, 2));
  expect(web('other')).toHaveLength(1);
  expect(o.snapshot()).toEqual(before);
});

it('excludes hidden and deleted trees, including mirrors left in visible places, and sees restored links', () => {
  const o = new Outline();
  for (const place of [PRIVATE, MOMENTS, '2030-01-01']) {
    const hidden = addTo(o, place, fromText('Secret ' + site));
    o.run(hidden.drafts);
  }
  const { ids, drafts } = addTo(o, NOTES, [{ text: 'Café', children: [{ text: 'Trip', note: link('Rail pass', site), children: [] }] }]);
  o.run(drafts);
  const id = ids[0]!;
  o.run(mirror(o, o.children(id)[0]!, NOTES, null).drafts);
  const web = (query = '') => finish(findingLinks(o, 'web', query, source(o)));
  expect(web('CAFE')).toMatchObject([{ label: 'Rail pass' }]);
  // A second device deleted it before learning of the mirror.
  o.run([{ t: 'set', id, f: 'deleted', v: Date.now() }]);
  expect(web()).toEqual([]);
  o.run(restore(o, id));
  expect(web('pass')).toEqual(web());
  expect(web()).toHaveLength(1);
  o.run(moveTo(o, [id], PRIVATE, null));
  expect(web()).toEqual([]);
});

it('keeps the written source when the target, its original or its search scope is unavailable', () => {
  const o = new Outline();
  const target = addTo(o, NOTES, fromText('Unwritten name'));
  o.run(target.drafts);
  const id = target.ids[0]!;
  const copy = mirror(o, id, NOTES, null);
  o.run(copy.drafts);
  const links = [nodeLink(id), nodeLink(copy.id), searchLink('train & rail', id), searchLink('#trip'), '#/missing'];
  const from = addTo(o, NOTES, [{ text: 'Plan', note: links.map((to, i) => link('See ' + i, to)).join(', ') + ' `[Skip](#/code)`', children: [] }]);
  o.run(from.drafts);
  const inside = (query = '') => finish(findingLinks(o, 'outline', query, source(o)));
  expect(inside('see 1')).toMatchObject([{ label: 'See 1', href: links[1] }]);
  expect(inside().map((r) => r.href)).toEqual([...links.slice(0, 4), undefined]);
  // A second device deleted it before learning of the mirror.
  o.run([{ t: 'set', id, f: 'deleted', v: Date.now() }]);
  expect(inside().map((r) => r.href)).toEqual([undefined, undefined, undefined, links[3], undefined]);
  o.run([...restore(o, id), ...openList(o, PRIVATE)]);
  o.run(moveTo(o, [id], PRIVATE, null));
  expect(inside().map((r) => r.href)).toEqual([undefined, undefined, undefined, links[3], undefined]);
  expect(inside().every((r) => r.id === from.ids[0])).toBe(true);
  expect(inside('Unwritten name')).toEqual([]);
});

it('can stop a scan before reaching the end and report only the new query', async () => {
  const o = new Outline();
  o.run(addTo(o, NOTES, Array.from({ length: 250 }, (_, i) => ({ text: 'Bullet ' + i, note: site, children: [] }))).drafts);
  const read = vi.fn(source(o));
  const old = vi.fn();
  let time = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => time++);
  try {
    const stop = inPieces(findingLinks(o, 'web', '', read), old);
    expect(read.mock.calls.length).toBeGreaterThan(0);
    stop();
    const current = findingLinks(o, 'web', 'Bullet 249', source(o));
    const results = await new Promise<WrittenLink[]>((resolve) => inPieces(current, resolve));
    expect(read.mock.calls.length).toBeLessThan(250);
    expect(old).not.toHaveBeenCalled();
    expect(results).toMatchObject([{ source: 'Notes › Bullet 249' }]);
  } finally {
    clock.mockRestore();
  }
});
