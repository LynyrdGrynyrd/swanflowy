import { expect, it } from 'vitest';
import {
  addTo, agenda, insertTrees, link, nodeLink, NOTES, Outline, parseDate, readOp, remindersIn, ringsOf,
} from '@swanflowy/core';
import { MemoryServer, settle } from '../../core/test/memory-server.ts';
import { insertTemplate, readTemplate } from '../src/panels/template.ts';

const leapDay = '2028-02-29';

function meeting() {
  const server = new MemoryServer();
  const writer = new Outline();
  const phone = new Outline();
  const made = addTo(writer, NOTES, [
    { text: 'Meeting {{date}}', kind: 'h2', children: [
      { text: 'Agenda', children: [{ text: 'Review', children: [] }] },
    ] },
    { text: 'Call @2028-02-29 09:00', children: [] },
  ]);
  writer.run(made.drafts);
  const [source, call] = made.ids as [string, string];
  const review = [...writer.walk(source)].at(-1)!.id;
  const note = (day: string) => `Start ${day} 09:00\n${link('Call {{date}}', nodeLink(call))}`;
  writer.run([{ t: 'text', id: review, f: 'note', base: '', v: note('{{date}}') }]);
  settle(writer, server);
  settle(phone, server);
  return { server, writer, phone, source, call, review, note };
}

it('syncs a linked copy, Undo and Redo without adding a task or a ring', () => {
  const { server, writer, phone, source, call, review, note } = meeting();
  const originals = [...writer.walk(NOTES)];
  const tasks = agenda(writer, parseDate(leapDay));
  const rings = (o: Outline) => ringsOf([...o.walk()].flatMap(remindersIn), 15);
  const alarms = rings(writer);
  expect(alarms.map((r) => r.at)).toEqual(['2028-02-29 08:45', '2028-02-29 09:00']);

  const copy = insertTemplate(writer, readTemplate(writer, source, leapDay))!;
  const [agendaId, reviewId] = [...writer.walk(copy)].map((row) => row.id);
  expect(writer.pendingReminders(parseDate(leapDay))).toEqual([]);
  const check = (present: boolean) => {
    settle(writer, server);
    settle(phone, server);
    for (const o of [writer, phone]) {
      expect(originals.map((row) => o.get(row.id))).toEqual(originals);
      expect(o.children(NOTES)).toEqual(present ? [source, copy, call] : [source, call]);
      expect(o.linkedFrom(call).map((row) => row.id)).toEqual(present ? [review, reviewId] : [review]);
      expect(agenda(o, parseDate(leapDay))).toEqual(tasks);
      expect(rings(o)).toEqual(alarms);
      if (!present) {
        expect([...o.walk(NOTES)]).toEqual(originals);
        continue;
      }
      expect(o.get(copy)).toMatchObject({ kind: 'h2', text: 'Meeting 2028-02-29', mirrorOf: null });
      expect([...o.walk(copy)]).toMatchObject([
        { id: agendaId, parent: copy, text: 'Agenda', mirrorOf: null },
        { id: reviewId, parent: agendaId, text: 'Review', note: note(leapDay), mirrorOf: null },
      ]);
    }
  };
  check(true);
  writer.undo();
  check(false);
  writer.redo();
  check(true);
});

it.each(['2028-03-12', '2028-11-05'])('keeps %s through an offline restart while another device edits the source', (day) => {
  const { server, writer, phone, source, call, review, note } = meeting();
  const copy = insertTemplate(writer, readTemplate(writer, source, day))!;
  const restarted = new Outline();
  restarted.load(structuredClone(writer.snapshot()));
  restarted.adopt(() => true);
  expect(restarted.get(copy)?.text).toBe('Meeting ' + day);
  const request = restarted.nextRequest();
  expect(request.ops.map((op) => readOp(op)?.t)).toEqual(['create', 'create', 'create']);

  phone.run([{ t: 'text', id: review, f: 'note', base: note('{{date}}'), v: 'New agenda' }]);
  settle(phone, server);
  server.sync(structuredClone(request)); // The first reply was lost.
  settle(restarted, server);
  settle(phone, server);
  for (const o of [restarted, phone]) {
    expect(o.children(NOTES)).toEqual([source, copy, call]);
    expect(o.get(review)?.note).toBe('New agenda');
    expect(o.get(source)?.text).toBe('Meeting {{date}}');
    expect(o.get(copy)?.text).toBe('Meeting ' + day);
    expect([...o.walk(copy)].map((row) => row.note)).toEqual(['', note(day)]);
  }
});

it.each(['nested note', 'next sibling'])('writes nothing after a synced change to the %s during preview', (change) => {
  const { server, writer, phone, source, review, note } = meeting();
  const preview = readTemplate(writer, source, leapDay);
  expect(preview.blocked).toBeUndefined();
  if (change === 'nested note') {
    phone.run([{ t: 'text', id: review, f: 'note', base: note('{{date}}'), v: 'New agenda' }]);
  } else {
    phone.run(insertTrees(phone, [{ text: 'Minutes', children: [] }], NOTES, source).drafts);
  }
  settle(phone, server);
  settle(writer, server);
  expect(insertTemplate(writer, preview)).toBeUndefined();
  expect(writer.pendingCount).toBe(0);
  expect([...writer.walk(NOTES)]).toEqual([...phone.walk(NOTES)]);
});
