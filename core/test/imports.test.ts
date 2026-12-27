import { describe, expect, it } from 'vitest';
import {
  agenda, create, datesWritten, finish, formatDate, fromKeep, fromTodoist, insertTrees, isKeepNote, Outline, preparingOutline,
  ROOT, tagsIn, toText, type KeepNote, type TodoistData, type Tree,
} from '../src/index.ts';

const NOW = new Date(2026, 11, 23, 10, 0);
const show = (trees: Tree[]) => {
  const o = new Outline({ now: () => NOW.getTime() });
  o.run(insertTrees(o, trees, ROOT, null).drafts);
  return { o, text: toText(o, o.children(ROOT)).trimEnd() };
};
const item = (id: string, content: string, more: Partial<TodoistData['items'][number]> = {}) => ({ id, content, project_id: 'p', ...more });
const todoist = (more: Partial<TodoistData>): TodoistData => ({ inbox: 'in', projects: [{ id: 'p', name: 'Work', child_order: 1 }], sections: [], items: [], notes: [], ...more });

describe('importing an outline in pieces', () => {
  it.each([
    ['OPML', `<opml>${'<!-- empty -->'.repeat(1000)}</opml>`],
    ['text', '\n'.repeat(1000)],
  ])('can stop while reading %s, even without any bullets', (_, file) => {
    const o = new Outline();
    const steps = preparingOutline(o, 'Import', file);
    expect(steps.next().done).toBe(false);
    steps.return([]);
    expect(finish(preparingOutline(o, 'Import', file))).toEqual([]);
    expect(o.pendingCount).toBe(0);
    expect(o.size).toBe(0);
  });

  it.each([
    ['OPML', (n: number) => '<opml>' + '<outline text="For later">'.repeat(n) + '</outline>'.repeat(n) + '</opml>'],
    ['text', (n: number) => Array.from({ length: n }, (_, i) => ' '.repeat(i) + 'For later').join('\n')],
  ] as const)('stops an excessively nested %s file before it can break Home', (_, file) => {
    const o = new Outline();
    expect(finish(preparingOutline(o, 'Imported', file(200)))).toHaveLength(201);
    expect(() => finish(preparingOutline(o, 'Imported', file(201)))).toThrow('200 levels');
    expect(o.pendingCount).toBe(0);
  });

  it('keeps both bullets when the file repeats an id, with links to the first', async () => {
    const o = new Outline();
    const file = `<opml><body>
      <outline text="First" _id="same"><outline text="Second" _id="same"/></outline>
      <outline text="[See](#/same)" _id="third"/>
    </body></opml>`;
    const drafts = finish(preparingOutline(o, 'Imported', file));
    await o.runImport(drafts, async (entries) => {
      expect([...entries]).toHaveLength(4);
      return 'alone';
    });
    expect(o.pendingCount).toBe(4);
    expect([...o.walk()].map((node) => node.text)).toEqual(['Imported', 'First', 'Second', `[See](#/${drafts[1]!.id})`]);
    o.undo();
    expect(o.children(ROOT)).toEqual([]);
  });

  it('keeps titles, notes and mixed line endings and can stop after making drafts', () => {
    const o = new Outline();
    const text = 'Trip\r- Camp\r\n  > Bring tent\n- Home';
    const small = preparingOutline(o, 'Import', text).next();
    expect(small.done).toBe(true);
    if (small.done) o.run(small.value);
    expect(toText(o, o.children(ROOT))).toBe('- Import\n  - Trip\n    - Camp\n      > Bring tent\n    - Home');

    const before = o.pendingCount;
    let prepared = 0;
    const steps = preparingOutline(o, 'Another', '- row\n'.repeat(1000), (n) => { prepared = n; });
    while (!prepared && !steps.next().done) { /* wait for some drafts */ }
    expect(prepared).toBeGreaterThan(0);
    expect(prepared).toBeLessThan(1000);
    steps.return([]);
    expect(o.pendingCount).toBe(before);
    o.undo();
    expect(o.children(ROOT)).toEqual([]);
  });

  it('keeps forward links and mirrors across pauses, places the file first and undoes it all at once', () => {
    const o = new Outline();
    const file = `<opml version="2.0"><body>
      <outline text="[see](#/target)" _note="[note](#/target)" _id="first">
        <outline text="copy" _mirrorOf="target" />
      </outline>
      ${'<outline text="middle" />'.repeat(1000)}
      <outline text="last" _id="target" />
    </body></opml>`;
    const counts: number[] = [];
    const steps = preparingOutline(o, 'Imported', file, (n, total) => {
      expect(total).toBe(1003);
      counts.push(n);
    });
    while (!counts.length && !steps.next().done) { /* wait for some drafts */ }
    expect(o.size).toBe(0);
    // A new neighbour arrives during a pause, ahead of the default first key.
    const concurrent = create(ROOT, 'Zz', { text: 'Other tab' });
    o.run([concurrent.draft]);
    const drafts = finish(steps);
    expect(counts.length).toBeGreaterThan(2);
    expect(counts.length).toBeLessThan(100);
    expect(counts).toEqual([...new Set(counts)].sort((a, b) => a - b));
    expect(counts.at(-1)).toBe(1003);
    expect(o.pendingCount).toBe(1);
    o.run(drafts);
    const wrapper = drafts[0]!.id;
    expect(o.children(ROOT)).toEqual([wrapper, concurrent.id]);
    const kids = o.children(wrapper);
    expect(kids).toHaveLength(1002);
    const target = kids.at(-1)!;
    expect(target).not.toBe('target');
    expect(o.get(target)?.text).toBe('last');
    expect(o.get(kids[0]!)).toMatchObject({ text: `[see](#/${target})`, note: `[note](#/${target})` });
    expect(o.get(o.children(kids[0]!)[0]!)?.mirrorOf).toBe(target);
    o.undo();
    expect(o.children(ROOT)).toEqual([concurrent.id]);
    o.redo();
    expect(o.children(wrapper)).toHaveLength(1002);
  });
});

describe('from Todoist', () => {
  it('keeps projects, sections, subtasks, order and comments', () => {
    const { trees, tasks } = fromTodoist(todoist({
      projects: [{ id: 'p', name: 'Work', child_order: 1 }, { id: 'q', name: 'Client', parent_id: 'p' }, { id: 'in', name: 'Inbox', child_order: 5 }, { id: 'x', name: 'Gone', is_deleted: true }],
      sections: [{ id: 's2', name: 'Later', project_id: 'p', section_order: 2 }, { id: 's1', name: 'Now', project_id: 'p', section_order: 1 }],
      items: [
        item('2', 'Second', { child_order: 2 }), item('1', 'First', { child_order: 1, labels: ['deep work', 'desk'], description: 'All of it\nreally' }), item('3', 'Part', { parent_id: '1', priority: 4 }),
        item('4', 'In a section', { section_id: 's1' }), item('5', 'Done', { checked: true }), item('6', 'Of a done one', { parent_id: '5' }),
        item('7', 'Call', { project_id: 'in' }), item('8', '* Not a task', { project_id: 'q' }),
      ],
      notes: [{ item_id: '1', content: 'See this\nand that', posted_at: '2026-01-02T00:00:00Z', file_attachment: { file_name: 'a.pdf', file_url: 'https://example.org/a.pdf' } }, { item_id: '1', content: 'Before', posted_at: '2026-01-01T00:00:00Z' }],
    }));
    expect(tasks).toBe(7);
    expect(show(trees).text).toBe(show([]).text + `
- Inbox
  - [ ] Call
- Work
  - [ ] Of a done one
  - [ ] First #deep-work #desk
    > All of it
    > really
    - [ ] !1 Part
    - Before
    - See this [a.pdf](https://example.org/a.pdf)
      > and that
  - [ ] Second
  - ### Now
    - [ ] In a section
  - ### Later
  - Client
    - Not a task`.trim());
  });

  it('reads dates, times and repeats', () => {
    const due = (date: string, string = '', is_recurring = !!string) => ({ due: { date, string, is_recurring } });
    const moment = new Date(Date.UTC(2026, 11, 28, 13, 0));
    const { trees, unread } = fromTodoist(todoist({
      items: [
        item('1', 'day', due('2026-12-25')), item('2', 'time', due('2026-12-25T09:30:00')), item('3', 'zone', due('2026-12-28T13:00:00.000000Z')),
        item('4', 'week', due('2026-12-28', 'every mon')), item('5', 'daily', due('2026-12-25T14:00:00', 'ev day at 2pm')), item('6', 'after', due('2026-12-30', 'every! 3 days')),
        item('7', 'month', due('2027-01-31', 'every month')), item('8', 'third', due('2027-01-15', 'every 3rd friday')), item('9', 'odd', due('2026-12-28', 'every 3rd workday')),
        item('10', 'words', due('2026-12-25', 'tomorrow', false)), item('11', 'limit', { deadline: { date: '2026-12-31' }, duration: { amount: 1, unit: 'minute' } }),
      ].map((x, i) => ({ ...x, child_order: i })),
    }));
    // In the far east it is the next day.
    const local = `${formatDate(moment)} ${String(moment.getHours()).padStart(2, '0')}:00`;
    expect(trees[0]!.children.map((t) => t.text)).toEqual([
      'day @2026-12-25', 'time @2026-12-25 09:30', `zone @${local}`, 'week @2026-12-28 every mon', 'daily @2026-12-25 14:00 every day', 'after @2026-12-30 every! 3 days',
      'month @2027-01-31 every 31st', 'third @2027-01-15 every 3rd fri', 'odd @2026-12-28', 'words @2026-12-25', 'limit',
    ]);
    expect(unread).toBe(1);
    expect(trees[0]!.children.slice(-3).map((t) => t.note)).toEqual(['Repeats: every 3rd workday', '', 'Deadline @2026-12-31\nTakes 1 minute']);
    expect(agenda(show(trees).o, NOW).later[0]!.tasks).toHaveLength(4);
  });

  it('shows boards as boards', () => {
    const { trees } = fromTodoist(todoist({
      projects: [{ id: 'p', name: 'Launch', view_style: 'board' }], sections: [{ id: 's', name: 'Doing', project_id: 'p' }], items: [item('1', 'Loose'), item('2', 'Card', { section_id: 's' })],
    }));
    expect(trees[0]).toMatchObject({ view: 'board', children: [{ text: 'No section', children: [{ text: 'Loose' }] }, { text: 'Doing', children: [{ text: 'Card' }] }] });
  });
});

describe('from Google Keep', () => {
  const note = (n: KeepNote): { note: KeepNote } => ({ note: { isTrashed: false, ...n } });
  it('turns notes and checklists into bullets', () => {
    const { trees, tasks } = fromKeep([
      note({ title: 'Old', textContent: 'one\n\ntwo', userEditedTimestampUsec: 1e15, createdTimestampUsec: 9e14, labels: [{ name: 'to buy' }] }),
      note({ textContent: 'No title here\nmore', userEditedTimestampUsec: 2e15, annotations: [{ url: 'https://example.org', title: 'A [site]' }] }),
      note({ title: 'Pinned', listContent: [{ text: 'milk', isChecked: true }, { text: 'bread', isChecked: false }, { text: ' ' }], isPinned: true, userEditedTimestampUsec: 5e14 }),
      note({ title: 'Put away', textContent: '', isArchived: true }), note({ title: 'Thrown away', isTrashed: true }), note({}), note({ attachments: [{ filePath: 'a.jpg' }] }),
    ]);
    expect(tasks).toBe(5);
    expect(show(trees).text).toBe(`
- Pinned
  - [x] milk
  - [ ] bread
- No title here
  - more
  - [A  site](https://example.org)
- Old #to-buy
  - one
  - two
- Picture
- Archive
  - Put away`.trim());
    expect(trees[0]).toMatchObject({ starred: 5e11, collapsed: true });
    expect(trees[2]).toMatchObject({ created: 9e11, updated: 1e12 });
  });
  it('keeps missing file names by their note without turning them into reminders or tags', () => {
    const { trees } = fromKeep([
      { ...note({ title: 'Tickets', isArchived: true }), missing: ['flight @2030-01-15 12:00.jpg', 'map` #home.png'] },
      note({ title: 'Pinned', isPinned: true }),
    ]);
    const ticket = trees[1]!.children[0]!;
    expect(ticket.text).toBe('Tickets');
    expect(ticket.note).toContain('flight @2030-01-15 12:00.jpg');
    expect(ticket.note).toContain('#home.png');
    expect(datesWritten(ticket.note!)).toEqual([]);
    expect(tagsIn(ticket.note!)).toEqual([]);
  });
  it('knows a note from the other files in the export', () => {
    expect(isKeepNote({ title: '', isTrashed: false })).toBe(true);
    for (const other of [null, [], 'x', { title: 'Album' }, { isTrashed: true }]) expect(isKeepNote(other)).toBe(false);
  });
});
