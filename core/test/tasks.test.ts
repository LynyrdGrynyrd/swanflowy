import { describe, expect, it, vi } from 'vitest';
import {
  addTo, agenda, agendaOfDates, withJournal, captured, datesIn, deadlineIn, describeDue, describeRepeat, dueIn, finishedToday, fromText, ideas, ideaToRevisit, INBOX, insertTrees, isPages, keepDeadline, layout, mirror, moveDue, nearDeadlines, nextDue, nextStep, NOTES, Outline, postpone, readTodo, setDone, splitDue, parseDue, parseInline, parseQuery,
  isFirst, letGo, purge, readTask, remindersIn, remove, ROOT, schedule, spoken, toClose, toggleDone, toOpml, fromOpml, toText, withDeadline, withDue, withNote, withoutSaved, withWords, workDate, type Tree,
} from '../src/index.ts';

const NOW = new Date(2026, 11, 23, 10, 0); // a Wednesday
const build = (trees: Tree[]) => {
  const o = new Outline({ now: () => NOW.getTime() });
  o.run(insertTrees(o, trees, ROOT, null).drafts);
  return o;
};
const find = (o: Outline, text: string) => [...o.walk()].find((n) => n.text.startsWith(text))!;
/** The bullets that match a search by themselves, wherever they are. */
const itself = (o: Outline, text: string) => {
  const query = parseQuery(text, NOW)!;
  return [...o.walk()].filter((n) => query.testInside(n, query.parts));
};

describe('a deadline from Todoist', () => {
  it('is the day to show the task until work is scheduled, and stays when that date is taken away', () => {
    const note = 'Ask Ana\nDeadline @2026-12-24\nTakes 30 minutes';
    const o = build([{ text: 'Call', kind: 'todo', priority: 1, note, children: [] }]);
    const call = () => find(o, 'Call');
    expect(toClose(o, NOW).tomorrow).toEqual([call()]);
    o.run([schedule(call(), '2026-12-23')]);
    expect(call()).toMatchObject({ text: 'Call @2026-12-23', note });
    expect(agenda(o, NOW).later).toEqual([]);
    expect(isFirst(call(), NOW)).toBe(false);
    o.run([schedule(call(), '2026-12-25')]);
    expect(agenda(o, NOW).later.map((d) => d.day)).toEqual(['2026-12-25']);
    o.run(letGo(call(), NOW));
    expect(call()).toMatchObject({ text: 'Call', note });
    expect(toClose(o, NOW).tomorrow).toEqual([call()]);
    o.run(letGo(call(), NOW));
    expect(call().note).toBe(note);
  });

  it('is work for another day when postponed, without changing the deadline', () => {
    const note = 'Deadline @2026-12-23';
    const o = build([{ text: 'Pay', kind: 'todo', note, children: [] }]);
    o.run([postpone(find(o, 'Pay'), NOW)]);
    expect(agenda(o, NOW).today).toEqual([]);
    expect(find(o, 'Pay')).toMatchObject({ text: 'Pay @2026-12-24', note });
    o.undo();
    expect(agenda(o, NOW).today).toHaveLength(1);
  });

  it('keeps ordinary dates in a note, even beside the word Deadline', () => {
    const note = 'Deadline @2026-12-23 15:00 every week\nDeadline @2026-12-24 for Ana\nDeadline @2026-12-25';
    const o = build([{ text: 'Pay', kind: 'todo', note, children: [] }]);
    o.run([schedule(find(o, 'Pay'), '2026-12-26')]);
    expect(find(o, 'Pay').note).toContain('Deadline @2026-12-26 15:00 every week');
    expect(agenda(o, NOW).later.map((d) => d.day)).toEqual(['2026-12-24', '2026-12-26']);
  });
});

describe('a deadline next to the day to work on it', () => {
  const todo = (text: string, note = '', more: Partial<Tree> = {}): Tree => ({ text, kind: 'todo', note, children: [], ...more });
  const near = (o: Outline, now = NOW) => nearDeadlines(o, agenda(o, now), now).map(({ node, due, deadline }) => [node.text.split(' ')[0], due?.date, deadline]);

  it('is typed in one line, and goes into the note', () => {
    const read = (text: string, keep: string[] = []) => {
      const { text: words, deadline, found } = readTodo(text, NOW, keep);
      return [words, deadline, found.map((f) => f.phrase)];
    };
    expect(read('Pay the taxes friday deadline apr 15')).toEqual(['Pay the taxes @2026-12-25', '2027-04-15', ['friday', 'deadline apr 15']]);
    expect(read('Pay p1, deadline: by next week')).toEqual(['Pay', '2026-12-28', ['p1', 'deadline: by next week']]);
    expect(read('Pay, deadline friday, and file')).toEqual(['Pay, and file', '2026-12-25', ['deadline friday']]);
    expect(read('Deadline 1/15: call Ana')).toEqual(['Call Ana', '2027-01-15', ['Deadline 1/15']]);
    expect(read('Pay the taxes. Deadline friday.')[0]).toBe('Pay the taxes.');
    expect(read('Send it (deadline tomorrow).')).toEqual(['Send it.', '2026-12-24', ['deadline tomorrow']]);
    expect(read('Pay (deadline friday, urgent)')[0]).toBe('Pay (urgent)');
    expect(read('Pay (urgent, deadline friday)')[0]).toBe('Pay (urgent)');
    expect(read('Call Ana - deadline apr 15 - about the car')[0]).toBe('Call Ana - about the car');
    // These belong to the words.
    expect(read('Deadline friday: -5°C freezer test')[0]).toBe('-5°C freezer test');
    expect(read('Check grade A- deadline friday')[0]).toBe('Check grade A-');
    expect(read('Deadline friday: .5 mm drill bits')[0]).toBe('.5 mm drill bits');
    // Left as text, its day is not the day to work on it either.
    expect(read('Pay deadline friday', ['deadline friday'])).toEqual(['Pay deadline friday', null, []]);
    expect(read('Pay friday deadline next friday', ['deadline next friday'])).toEqual(['Pay @2026-12-25 deadline next friday', null, ['friday']]);
    expect(read('Discuss deadline may 15, deadline may 1', ['deadline may 15'])).toEqual(['Discuss deadline may 15', '2027-05-01', ['deadline may 1']]);
    expect(read('Deadline apr 15, friday call Ana', ['Friday', 'Deadline apr 15'])).toEqual(['Deadline apr 15, friday call Ana', null, []]);
    expect(read('Pay friday deadline apr 15', ['friday'])).toEqual(['Pay friday', '2027-04-15', ['deadline apr 15']]);
    expect(captured('Pay friday deadline apr 15\nCall Ana', 'todo', { now: NOW })).toMatchObject([
      { text: 'Pay @2026-12-25', note: 'Deadline @2027-04-15' }, { text: 'Call Ana' },
    ]);
    expect(captured('Pay friday deadline apr 15', 'note', { now: NOW })[0]).toMatchObject({ text: 'Pay friday deadline apr 15' });
  });

  it.each([
    ['Ask about the deadline friday', 'Ask about the deadline @2026-12-25'],
    ['Extend our deadline', 'Extend our deadline'],
    ['The deadline may move', 'The deadline may move'],
    ['deadline friday', 'deadline @2026-12-25'],
    // A deadline is a day. With a time it is a reminder, as before.
    ['Pay deadline friday 5pm', 'Pay deadline @2026-12-25 17:00'],
    ['Pay deadline every friday', 'Pay deadline @2026-12-25 every fri'],
    ['Read `deadline friday`', 'Read `deadline friday`'],
  ])('is not in "%s"', (typed, text) => {
    expect(readTodo(typed, NOW)).toMatchObject({ text, deadline: null });
  });

  it('is set, changed and removed without touching the other lines', () => {
    const set = withDeadline('Ask Ana\nTakes 30 minutes', '2027-01-15');
    expect(set).toBe('Ask Ana\nTakes 30 minutes\nDeadline @2027-01-15');
    expect(deadlineIn({ note: set })?.date).toBe('2027-01-15');
    expect(withDeadline(set, '2027-01-16')).toBe('Ask Ana\nTakes 30 minutes\nDeadline @2027-01-16');
    expect(withDeadline(set, null)).toBe('Ask Ana\nTakes 30 minutes');
    expect(withDeadline('Deadline @2027-01-15\nAsk Ana', null)).toBe('Ask Ana');
    expect(withDeadline('', '2027-01-15')).toBe('Deadline @2027-01-15');
    expect(withDeadline('Deadline @2027-01-15', null)).toBe('');
    expect(withDeadline('Party @2027-01-15', null)).toBe('Party @2027-01-15');
  });

  it('shows on Today from three days before, whatever day the work is planned for', () => {
    const o = build([
      todo('Later @2027-01-20', 'Deadline @2026-12-26'), todo('Free', 'Deadline @2026-12-25'), todo('Far', 'Deadline @2026-12-27'),
      todo('Now @2026-12-23', 'Deadline @2026-12-24'), todo('Passed @2026-12-30', 'Deadline @2026-12-22'), todo('Late', 'Deadline @2026-12-22'),
      todo('Done', 'Deadline @2026-12-24', { done: 1 }), { text: 'Words', note: 'Deadline @2026-12-24', children: [] },
    ]);
    expect(near(o)).toEqual([['Passed', '2026-12-30', '2026-12-22'], ['Free', undefined, '2026-12-25'], ['Later', '2027-01-20', '2026-12-26']]);
    // It does not count as overdue, and is on the day that it was planned for.
    const { overdue, today, later } = agenda(o, NOW);
    expect([overdue, today].map((l) => l.map((t) => t.node.text.split(' ')[0]))).toEqual([['Late'], ['Now']]);
    expect(later.map((d) => d.day)).toEqual(['2026-12-24', '2026-12-25', '2026-12-27', '2026-12-30', '2027-01-20']);
    o.run([schedule(find(o, 'Later'), '2026-12-23')]);
    expect(near(o).map(([name]) => name)).toEqual(['Passed', 'Free']);
    expect(find(o, 'Later').note).toBe('Deadline @2026-12-26');
  });

  /** What it says after it was done, some days after it was made. */
  const next = (text: string, deadline: string, now: string, change: (o: Outline, id: string, now: Date) => void = (o, id, at) => { o.run(setDone(o, [id], true, at)); }) => {
    const o = build([todo(text, `Ask Ana\nDeadline @${deadline}`)]);
    change(o, find(o, 'Pay').id, new Date(`${now}T10:00`));
    expect(find(o, 'Pay').note).toMatch(/^Ask Ana\nDeadline @/);
    return [dueIn(find(o, 'Pay'))!.date, deadlineIn(find(o, 'Pay'))!.date];
  };

  it.each([
    ['2027-01-04 every month', '2027-01-15', '2027-01-04', ['2027-02-04', '2027-02-15']],
    ['2027-01-25 every 25th', '2027-02-05', '2027-01-25', ['2027-02-25', '2027-03-05']],
    ['2027-01-31 every month', '2027-01-31', '2027-01-31', ['2027-02-28', '2027-02-28']],
    ['2027-01-15 every 3rd fri', '2027-01-17', '2027-01-15', ['2027-02-19', '2027-02-21']],
    ['2027-01-04 09:00 every mon', '2027-01-06', '2027-01-05', ['2027-01-11 09:00', '2027-01-13']],
    // Weeks late, some times were skipped.
    ['2027-01-04 every week', '2027-01-06', '2027-01-27', ['2027-02-01', '2027-02-03']],
    ['2027-01-04 every! 2 weeks', '2027-01-06', '2027-01-08', ['2027-01-22', '2027-01-24']],
    // Moved to another day once: the deadline is still the one of its own time.
    ['2027-01-10 every month from 2027-01-15', '2027-01-20', '2027-01-16', ['2027-02-15', '2027-02-20']],
    ['2027-01-09 every mon', '2027-01-12', '2027-01-11', ['2027-01-18', '2027-01-19']],
    ['2027-01-12 every week from 2027-01-04', '2027-01-06', '2027-01-12', ['2027-01-18', '2027-01-20']],
    ['2027-02-05 every month from 2027-01-04', '2027-01-06', '2027-02-05', ['2027-03-04', '2027-03-06']],
    ['2027-01-04 every 3 weekdays', '2027-01-06', '2027-01-04', ['2027-01-07', '2027-01-09']],
    // Done early.
    ['2027-01-15 every! week', '2027-01-15', '2027-01-04', ['2027-01-11', '2027-01-15']],
    // Every day until then.
    ['2027-01-04 every day', '2027-01-06', '2027-01-04', ['2027-01-05', '2027-01-06']],
  ])('goes along when "%s" is done', (due, deadline, now, after) => {
    expect(next(`Pay @${due}`, deadline, now)).toEqual(after);
  });

  it('is changed and removed without touching anything else in the note', () => {
    // The list of dates leaves a space behind the one that it writes.
    expect(deadlineIn({ note: 'Deadline @2026-12-25 \nAsk Ana' })?.date).toBe('2026-12-25');
    expect(withDeadline('Ask Ana\nDeadline @2026-12-25 ', null)).toBe('Ask Ana');
    const note = '`Template\nDeadline @2026-12-24\n`\nDeadline @2026-02-30\nDeadline @2026-12-25\nAsk Ana';
    expect(withDeadline(note, '2026-12-27')).toBe(note.replace('12-25', '12-27'));
    expect(withDeadline(note, null)).toBe(note.replace('Deadline @2026-12-25\n', ''));
    for (const other of ['', 'Ask Ana', 'Ask Ana\n\nDue @2026-12-24']) expect(withDeadline(withDeadline(other, '2026-12-25'), null)).toBe(other);
    expect(withDeadline('Deadline @2026-12-25\nAsk Ana', null)).toBe('Ask Ana');
    expect(withDeadline('Bring\nDeadline @2026-12-25\n\n  milk', null)).toBe('Bring\n\n  milk');
    // An empty line at the end is where something is being written.
    expect(withDeadline('Ask Ana\n', '2026-12-25')).toBe('Ask Ana\n\nDeadline @2026-12-25');
  });

  it('keeps its distance when one time was put off, skipped or taken back', () => {
    const putOff = (o: Outline, id: string, now: Date) => {
      o.run([postpone(o.get(id)!, now)]);
      expect(deadlineIn(o.get(id)!)!.date).toBe('2027-01-06');
      o.run(setDone(o, [id], true, now));
    };
    expect(next('Pay @2027-01-04 every month', '2027-01-06', '2027-01-05', putOff)).toEqual(['2027-02-04', '2027-02-06']);
    expect(next('Pay @2027-01-04 every mon', '2027-01-06', '2027-01-05', putOff)).toEqual(['2027-01-11', '2027-01-13']);
    // Done before its day: the next time is still that day.
    expect(next('Pay @2027-01-09 every mon', '2027-01-12', '2027-01-09')).toEqual(['2027-01-11', '2027-01-12']);
    expect(next('Pay @2027-01-04 every month', '2027-01-15', '2027-01-05', (o, id, now) => { o.run(letGo(o.get(id)!, now)); })).toEqual(['2027-02-04', '2027-02-15']);
    expect(next('Pay @2027-01-04 every month', '2027-01-15', '2027-01-05', (o, id, now) => {
      o.run(setDone(o, [id], true, now, now.getTime()));
      o.run(setDone(o, [id], false, now));
    })).toEqual(['2027-01-05', '2027-01-15']);
    const andBack = (o: Outline, id: string, now: Date) => { for (const done of [true, false]) o.run(setDone(o, [id], done, now)); };
    // Also when it was done early.
    expect(next('Pay @2027-01-04 every month', '2027-01-15', '2027-01-01', andBack)).toEqual(['2027-01-01', '2027-01-15']);
    expect(next('Pay @2027-01-04 every mon', '2027-01-06', '2027-01-03', andBack)).toEqual(['2027-01-03', '2027-01-06']);
    expect(next('Pay @2027-01-04 every 3 weekdays', '2027-01-06', '2027-01-04', andBack)).toEqual(['2027-01-04', '2027-01-06']);
    // It can't be known that the deadline was the next time itself. Too early is better than too late.
    expect(next('Pay @2027-01-04 every week', '2027-01-11', '2027-01-04', andBack)).toEqual(['2027-01-04', '2027-01-04']);
    // One that stayed, because it was still ahead, also stays when that is taken back.
    expect(next('Pay @2027-01-04 every day', '2027-01-08', '2027-01-04', (o, id, now) => {
      o.run(setDone(o, [id], true, now, now.getTime()));
      expect(deadlineIn(o.get(id)!)!.date).toBe('2027-01-08');
      o.run(setDone(o, [id], false, now));
    })).toEqual(['2027-01-04', '2027-01-08']);
  });
});

describe('a note that is shown without its dates', () => {
  it('keeps a hidden reminder across edits after a date was added to the title', () => {
    const text = 'Call Ana @2027-04-10';
    const reminder = '@2027-04-12 09:00 every week';
    const note = 'Follow up ' + reminder;
    const changed = withNote({ text, note }, 'Follow up', 'Follow up!');
    expect(changed).toBe('Follow up! ' + reminder);
    expect(withNote({ text, note: changed }, 'Follow up!', 'Please follow up')).toBe('Please follow up ' + reminder);
    const more = withNote({ text, note: note + '\nLater' }, 'Follow up\nLater', 'Follow up\n\nLater');
    expect(withNote({ text, note: more }, 'Follow up\n\nLater', 'Follow up\n\nLater!')).toBe(note + '\n\nLater!');
    // Reopening the sheet shows the reminder. Removing it on purpose still works.
    expect(withNote({ text, note }, note, 'Follow up')).toBe('Follow up');
  });

  it('does not put a visible date back after the words around it changed elsewhere', () => {
    const node = { text: 'Pay @2027-04-02', note: 'Email Ana @2027-04-01' };
    expect(withNote(node, 'Call Ana @2027-04-01', 'Call Ana')).toBe('Call Ana');
  });

  it('keeps the separate deadline while a time on the same day is erased letter by letter', () => {
    const day = 'Deadline @2027-04-15';
    const timed = day + ' 09:00';
    expect(withNote({ text: 'Pay', note: day }, '', day)).toBe(day);
    for (const note of [day + '\n' + timed, timed + '\n' + day]) {
      const node = { text: 'Pay @2027-04-10', note };
      for (let shown = timed; shown; shown = shown.slice(0, -1)) {
        node.note = withNote(node, shown, shown.slice(0, -1));
        expect(deadlineIn(node)?.date).toBe('2027-04-15');
      }
      expect(node.note).toBe(day);
    }
  });

  it('clears the visible copy of a repeated date without losing the hidden one or the deadline', () => {
    const day = '@2027-04-12';
    const note = day + '\nDeadline @2027-04-15';
    expect(withNote({ text: 'Pay', note: note + '\n' + day }, day, '')).toBe(note);
  });

  it('keeps exactly the deadline line that was left in the sheet', () => {
    const a = 'Deadline @2027-04-15';
    const b = 'Deadline @2027-04-20';
    const note = a + '\nCall Ana\n' + b;
    for (const typed of [a + '\nCall Ana', 'Call Ana\n' + b, 'Call Ana', '']) {
      expect(withNote({ text: 'Pay', note }, note, typed)).toBe(typed);
    }
    const when = 'Prep @2027-04-12 09:00 every week\n';
    const shown = 'Prep\n' + a + '\n' + b;
    const node = { text: 'Pay', note: when + a + '\n' + b };
    for (const left of [a, b]) expect(withNote(node, shown, 'Prep\n' + left)).toBe(when + left);
  });

  /** Letter by letter, as in the sheet of a to-do. */
  const type = (note: string, shown: string, typed: string, at = shown.length) => {
    for (const letter of typed) {
      const next = shown.slice(0, at) + letter + shown.slice(at++);
      [note, shown] = [withNote({ text: 'Pay', note }, shown, next), next];
    }
    return { note, shown };
  };

  it('keeps the deadline and the day to work on it, whatever is typed', () => {
    for (const [note, shown, at, typed, result] of [
      ['Ask Ana @2027-04-12\nDeadline @2027-04-15', 'Ask Ana', 7, '\nDeadline moved', 'Ask Ana @2027-04-12\nDeadline moved\nDeadline @2027-04-15'],
      // Not a time behind it, which would make a reminder of it.
      ['@2027-04-12\nDeadline @2027-04-15', '', 0, '09:00 train @2027-04-18', '@2027-04-12\n09:00 train @2027-04-18\nDeadline @2027-04-15'],
      ['Deadline @2027-04-15\nAsked @2027-04-0', 'Asked @2027-04-0', 16, '9', 'Deadline @2027-04-15\nAsked @2027-04-09'],
      ['Deadline @2027-04-15\nAsk Ana', 'Ask Ana', 0, 'Do ', 'Deadline @2027-04-15\nDo Ask Ana'],
      // One that is typed, below, above and on the day to work on it.
      ['Ask Ana @2027-04-12', 'Ask Ana', 7, '\nDeadline @2027-04-20', 'Ask Ana @2027-04-12\nDeadline @2027-04-20'],
      ['Ask Ana @2027-04-12 every month', 'Ask Ana', 7, '\nDeadline @2027-04-12', 'Ask Ana @2027-04-12 every month\nDeadline @2027-04-12'],
      ['@2027-04-12', '', 0, 'Deadline @2027-04-20', '@2027-04-12\nDeadline @2027-04-20'],
      ['Ask Ana\nDeadline @2027-04-15', 'Ask Ana', 7, '\nDeadline @2027-04-20', 'Ask Ana\nDeadline @2027-04-20'],
    ] as const) expect(type(note, shown, typed, at).note).toBe(result);
    // Above a line that is taken out, and below a line with a date of its own.
    expect(keepDeadline('Ask Ana\nCall Bob', 'Ask Ana\nCall Bob\nDeadline @2027-04-15\nSent @2027-04-08')).toBe('Ask Ana\nCall Bob\nDeadline @2027-04-15');
    expect(type('Ask Ana @2027-04-12\nDeadline @2027-04-15', 'Ask Ana', '\nSent @2027-04-08\nDeadline @2027-04-16').note).toBe('Ask Ana @2027-04-12\nSent @2027-04-08\nDeadline @2027-04-16');
    expect(type('Deadline @2027-04-15\nAsked @2027-04-08', 'Asked @2027-04-08', '\nDeadline @2027-04-20').note).toBe('Deadline @2027-04-20\nAsked @2027-04-08');
    // A date that is shown below a deadline is no day to work on it, also when another device changed the line meanwhile.
    expect(withNote({ text: 'Pay', note: 'Deadline @2027-04-15\nCall Ana @2027-04-10' }, 'Ask Ana @2027-04-10', 'Ask Ana @2027-04-10\nBob')).toBe('Deadline @2027-04-15\nAsk Ana @2027-04-10\nBob');
    // In a line that begins with it, it stays there. On the same day as one that is shown, it is still another one.
    const quote = 'Quote received\n@2027-04-12 09:00 every week Call Ana';
    expect(type(quote, 'Quote received\nCall Ana', '!').note).toBe(`${quote}!`);
    const sent = type('Call Ana @2027-04-12\nDeadline @2027-04-15', 'Call Ana', '\n\nSent @2027-04-12');
    const louder = type(sent.note, sent.shown, '!', 8);
    expect(withNote({ text: 'Pay', note: louder.note }, louder.shown, 'Call Ana!\n\nSent @2027-04-10')).toBe('Call Ana! @2027-04-12\n\nSent @2027-04-10\nDeadline @2027-04-15');
    // The word "Deadline" within a line makes none.
    const client = type('Client @2027-04-12\nDeadline @2027-04-15', 'Client', '\nDeadline');
    const joined = withNote({ text: 'Pay', note: client.note }, client.shown, 'Client Deadline');
    expect(type(joined, 'Client Deadline', ' @2027-04-20').note).toBe('@2027-04-12\nClient Deadline @2027-04-20\nDeadline @2027-04-15');
    // In brackets, next to what is typed there.
    expect(type('x (@2027-04-12), call', 'x ( ), call', 'Ana', 3).note).toBe('x (Ana @2027-04-12), call');
    // Several stay in the text, as words like any others.
    const two = 'Ask Ana @2027-04-12\nDeadline @2027-04-15\nDeadline @2027-04-20';
    expect(type(two, 'Ask Ana\nDeadline @2027-04-15\nDeadline @2027-04-20', '!', 7).note).toBe(two.replace('Ana', 'Ana!').replace('!', '! ').replace('!  ', '! '));
    const above = 'Prep @2027-04-12\nDeadline @2027-04-15\nDeadline @2027-05-01';
    expect(withNote({ text: 'Pay', note: above }, 'Prep\nDeadline @2027-04-15\nDeadline @2027-05-01', 'Deadline\nDeadline @2027-04-15\nDeadline @2027-05-01')).toBe('@2027-04-12\nDeadline\nDeadline @2027-04-15\nDeadline @2027-05-01');
    // Where nothing is hidden, what is typed is all there is, also when another device changed it just then.
    expect(withNote({ text: 'Pay', note: 'Deadline @2027-04-15\nEmail Ana @2027-04-01' }, 'Call Ana @2027-04-01', 'Call Ana')).toBe('Deadline @2027-04-15\nCall Ana');
    // A slip in one that was typed, put right again, leaves the day to work on it with its time and repeat.
    const weekly = type('Ask Ana @2027-04-12 09:00 every week', '\nAsk Ana', 'Deadline @2027-04-20', 0);
    for (const slip of [' Deadline @2027-04-20\nAsk Ana', 'Deadlin @2027-04-20\nAsk Ana', 'Deadline @2027-04-2\nAsk Ana']) {
      const between = withNote({ text: 'Pay', note: weekly.note }, weekly.shown, slip);
      const node = { text: 'Pay', note: withNote({ text: 'Pay', note: between }, slip, weekly.shown) };
      expect([workDate(node)?.date, workDate(node)?.repeat, deadlineIn(node)?.date]).toEqual(['2027-04-12 09:00', 'every week', '2027-04-20']);
    }
    // It goes when it is taken out again, and another date in the note can still be put right.
    const { note, shown } = type('Asked @2027-04-08', 'Asked @2027-04-08', '\nDeadline @2027-04-20');
    expect(withNote({ text: 'Pay @2027-04-01', note }, shown, 'Asked @2027-04-0\nDeadline @2027-04-20')).toBe('Asked @2027-04-0\nDeadline @2027-04-20');
    expect(withNote({ text: 'Pay', note }, shown, 'Asked @2027-04-08')).toBe('Asked @2027-04-08');
  });
});

describe('repeating dates', () => {
  it.each([
    ['every day', '2026-12-23 every day'],
    ['every day 9am', '2026-12-24 09:00 every day'],
    ['daily at 5pm', '2026-12-23 17:00 every day'],
    ['every morning', '2026-12-24 09:00 every day'],
    ['every mon, wed and fri', '2026-12-23 every mon, wed, fri'],
    ['every monday 8:30', '2026-12-28 08:30 every mon'],
    ['every weekday', '2026-12-23 every weekday'],
    ['every other friday', '2026-12-25 every 2 weeks'],
    ['every 3 months from jan 5', '2027-01-05 every 3 months'],
    ['every quarter', '2026-12-23 every 3 months'],
    ['every 15th', '2027-01-15 every 15th'],
    ['the first of every month', '2027-01-01 every 1st'],
    ['every month on the last day', '2026-12-31 every last day'],
    ['every 1st of the month', '2027-01-01 every 1st'],
    ['every first day of the month at 9am', '2027-01-01 09:00 every 1st'],
    ['every last day of the month', '2026-12-31 every last day'],
    ['every second friday of the month', '2027-01-08 every 2nd fri'],
    ['biweekly on friday', '2026-12-25 every 2 weeks'],
    ['2026-12-31T09:00:00 every week', '2026-12-31 09:00 every week'],
    ['every month starting dec 31', '2026-12-31 every 31st'],
    ['every third friday', '2027-01-15 every 3rd fri'],
    ['every last friday of every month', '2026-12-25 every last fri'],
    ['every jan 15', '2027-01-15 every year'],
    ['every! 2 weeks', '2026-12-23 every! 2 weeks'],
    ['2026-12-30 14:00 every week', '2026-12-30 14:00 every week'],
    ['tomorrow 5pm', '2026-12-24 17:00'],
  ])('reads %s', (typed, stored) => expect(parseDue(typed, NOW)).toBe(stored));

  it.each(['every', 'every blue moon', 'every 0 days', 'every 45th', 'everything', 'hello'])('does not make a date of "%s"', (s) => {
    expect(parseDue(s, NOW)).toBeNull();
  });

  it.each([
    ['2026-12-23', 'every day', '2026-12-24'],
    ['2026-12-20 09:00', 'every day', '2026-12-24 09:00'], // what was missed is skipped
    ['2026-12-25', 'every week', '2027-01-01'], // done early
    ['2026-12-01', 'every 2 weeks', '2026-12-29'],
    ['2026-12-01', 'every! 2 weeks', '2027-01-06'], // counted from today
    ['2027-01-31', 'every 31st', '2027-02-28'],
    ['2027-02-28', 'every 31st', '2027-03-31'],
    ['2027-01-31', 'every last day', '2027-02-28'],
    ['2026-12-25', 'every weekday', '2026-12-28'],
    ['2026-12-23', 'every mon, wed, fri', '2026-12-25'],
    ['2026-12-18', 'every 3rd fri', '2027-01-15'],
    ['2026-12-25', 'every last fri', '2027-01-29'],
  ])('after %s %s comes %s', (date, repeat, next) => expect(nextDue(date, repeat, NOW)).toBe(`${next} ${repeat}`));

  it('comes back to its own day after a month that is too short, or after it was moved once', () => {
    const chain = (due: string, times: number) => Array.from({ length: times }, () => {
      const { day, repeat } = splitDue(due);
      return (due = nextDue(day, repeat!, new Date(`${day}T12:00`))!);
    });
    expect(chain('2027-01-31 every 3 months', 4)).toEqual([
      '2027-04-30 every 3 months from 2027-01-31', '2027-07-31 every 3 months', '2027-10-31 every 3 months', '2028-01-31 every 3 months',
    ]);
    expect(chain('2027-01-31 every month', 3)).toEqual(['2027-02-28 every month from 2027-01-31', '2027-03-31 every month', '2027-04-30 every month from 2027-03-31']);
    expect(chain('2028-02-29 every year', 4).at(-1)).toBe('2032-02-29 every year');
    const late = moveDue('2027-02-01 every month', '2027-02-04');
    expect(late).toBe('2027-02-04 every month from 2027-02-01');
    expect(chain(late, 1)).toEqual(['2027-03-01 every month']);
    expect(chain(moveDue(late, '2027-02-20'), 1)).toEqual(['2027-03-01 every month']);
    expect(chain(moveDue('2027-01-04 09:00 every 2 weeks', '2027-01-06 09:00'), 1)).toEqual(['2027-01-18 every 2 weeks']);
    expect(moveDue(late, '2027-02-01')).toBe('2027-02-01 every month');
  });
  it('puts off by a day: after today, or after the day it is for when that is later', () => {
    const later = (text: string) => {
      const o = build([{ text, children: [] }]);
      o.run([postpone(find(o, ''), NOW)]);
      return find(o, '').text;
    };
    expect(later('Call Ana')).toBe('Call Ana @2026-12-24');
    expect(later('Call Ana @2026-12-01 09:00')).toBe('Call Ana @2026-12-24 09:00');
    expect(later('Call Ana @2026-12-23')).toBe('Call Ana @2026-12-24');
    expect(later('Call Ana @2026-12-31 09:00')).toBe('Call Ana @2027-01-01 09:00');
    expect(later('Pay rent @2026-12-01 every month')).toBe('Pay rent @2026-12-24 every month from 2026-12-01');
  });
  it('moves without a word when the day does not matter', () => {
    expect(moveDue('2027-02-01 every day', '2027-02-04')).toBe('2027-02-04 every day');
    expect(moveDue('2027-02-01 09:00 every mon', '2027-02-04 09:00')).toBe('2027-02-04 09:00 every mon');
    expect(moveDue('2027-02-01 every! 2 weeks', '2027-02-04')).toBe('2027-02-04 every! 2 weeks');
    expect(moveDue('2027-02-01', '2027-02-04')).toBe('2027-02-04');
  });
  it('says which day it counts from, and reads that back', () => {
    const stored = '2027-04-30 09:00 every 3 months from 2027-01-31';
    expect(parseDue(stored, NOW)).toBe(stored);
    expect(parseInline(`Pay @${stored}, all of it`).find((s) => s.date)).toMatchObject({ date: '2027-04-30 09:00', repeat: 'every 3 months from 2027-01-31' });
    expect(parseDue('every 3 months from 2027-01-05 at 9am', NOW)).toBe('2027-01-05 09:00 every 3 months');
    expect(parseDue('2027-02-28 every month from 2027-01-31', NOW)).toBe('2027-02-28 every 31st');
    expect(['every 3 months', 'every 2 weeks', 'every year', 'every 3 days'].map((r) => describeRepeat(`${r} from 2027-02-01`)))
      .toEqual(['every 3 months on the 1st', 'every 2 weeks on Monday', 'every year on February 1', 'every 3 days']);
  });

  it('is one piece of the text, and stays a plain date for reminders and search', () => {
    const text = 'Pay rent @2027-01-01 09:00 every month, then breathe';
    expect(parseInline(text).map((s) => s.text).join('')).toBe(text);
    expect(parseInline(text).find((s) => s.date)).toMatchObject({ date: '2027-01-01 09:00', repeat: 'every month' });
    expect(datesIn(text)).toEqual(['2027-01-01 09:00']);
    expect(remindersIn({ id: 'x', text, note: '' })).toEqual([{ id: 'x', at: '2027-01-01 09:00', title: 'Pay rent , then breathe' }]);
    expect(dueIn({ text: 'a @2027-01-01 everyone', note: '' })).toMatchObject({ repeat: null, end: 13 });
  });

  it('completing moves to the next date and opens the steps again; undo puts it all back', () => {
    const o = build(fromText('- [ ] Water plants @2026-12-22 every 3 days\n  - [x] kitchen\n  - [ ] balcony\n- [ ] once @2026-12-22'));
    const before = toText(o, o.children(ROOT));
    o.run(toggleDone(o, [find(o, 'Water').id], NOW));
    expect(toText(o, o.children(ROOT))).toBe('- [ ] Water plants @2026-12-25 every 3 days\n  - [ ] kitchen\n  - [ ] balcony\n- [ ] once @2026-12-22');
    o.undo();
    expect(toText(o, o.children(ROOT))).toBe(before);
    o.run(toggleDone(o, [find(o, 'once').id], NOW));
    expect(find(o, 'once').done).toBe(NOW.getTime());
  });
  it('completed together with its steps, these are open for the next time', () => {
    const o = build(fromText('- [ ] Clean @2026-12-22 every week\n  - [ ] kitchen\n    - [ ] sink\n  - [ ] filter @2026-12-22 every month\n- [ ] once'));
    const ids = ['sink', 'once', 'kitchen', 'filter', 'Clean'].map((text) => find(o, text).id);
    for (const order of [ids, [...ids].reverse()]) {
      o.run(toggleDone(o, order, NOW));
      expect(toText(o, o.children(ROOT))).toBe('- [ ] Clean @2026-12-29 every week\n  - [ ] kitchen\n    - [ ] sink\n  - [ ] filter @2027-01-22 every month\n- [x] once');
      o.undo();
    }
  });
  it('is among what was finished today, and can be put back from there', () => {
    const o = build(fromText('- [ ] Rent @2026-12-20 09:00 every month'));
    const rent = () => find(o, 'Rent');
    expect(finishedToday(o, NOW)).toEqual([]);
    o.run(toggleDone(o, [rent().id], NOW));
    expect(rent()).toMatchObject({ text: 'Rent @2027-01-20 09:00 every month', done: null });
    expect(finishedToday(o, NOW)).toEqual([rent()]);
    expect(finishedToday(o, new Date(2026, 11, 24, 0, 1))).toEqual([]);
    o.run(setDone(o, [rent().id], false, NOW));
    expect(rent().text).toBe('Rent @2026-12-23 09:00 every month from 2027-01-20');
    expect(finishedToday(o, NOW)).toEqual([]);
    o.run(toggleDone(o, [rent().id], NOW));
    expect(rent().text).toBe('Rent @2027-01-20 09:00 every month');
    // It was not finished today, so there is nothing to put back.
    expect(setDone(o, [rent().id], false, new Date(2026, 11, 25))).toEqual([]);
  });

  describe('with a log', () => {
    const FILTER = '- [ ] Filter @2026-12-20 every month\n  - [x] Buy one\n  - Log\n    - [x] Oct 3, by hand';
    const inside = (o: Outline) => toText(o, o.children(find(o, 'Filter').id)).split('\n');
    const finish = (o: Outline, day = NOW) => o.run(toggleDone(o, [find(o, 'Filter').id], day));

    it('writes down each day it was done, the last one on top, and leaves the log alone otherwise', () => {
      const o = build(fromText(FILTER));
      finish(o);
      expect(inside(o)).toEqual(['- [ ] Buy one', '- Log', '  - Wed, Dec 23, 2026', '  - [x] Oct 3, by hand']);
      finish(o, new Date(2027, 0, 25, 9));
      expect(inside(o).slice(1)).toEqual(['- Log', '  - Mon, Jan 25, 2027', '  - Wed, Dec 23, 2026', '  - [x] Oct 3, by hand']);
      o.undo();
      o.undo();
      expect(toText(o, o.children(ROOT))).toBe(FILTER);
    });
    it('is not due on the days that are in it', () => {
      const o = build(fromText(FILTER));
      finish(o);
      const { overdue, today, later, undated } = agenda(o, NOW);
      expect([...overdue, ...today, ...undated].map((t) => t.node.text)).toEqual(['Buy one']);
      expect(later.flatMap((d) => d.tasks)).toHaveLength(1);
      expect(itself(o, 'date:today OR is:repeating').map((n) => n.text)).toEqual(['Filter @2027-01-20 every month']);
    });
    it('has one line for a day, also after it was opened again, and keeps what was written behind the date', () => {
      const o = build(fromText(FILTER));
      const reopen = () => o.run(setDone(o, [find(o, 'Filter').id], false, NOW));
      finish(o);
      reopen();
      expect(inside(o)).toHaveLength(3);
      finish(o);
      const line = find(o, 'Wed');
      o.run([{ t: 'text', id: line.id, f: 'text', base: line.text, v: `${line.text} $14` }]);
      reopen();
      finish(o);
      expect(inside(o)).toEqual(['- [ ] Buy one', '- Log', '  - Wed, Dec 23, 2026 $14', '  - [x] Oct 3, by hand']);
    });
    it('needs the log to be directly inside, and something that repeats', () => {
      const o = build(fromText('- [ ] a @2026-12-20 every day\n  - b\n    - Log\n- [ ] c\n  - Log\n- [ ] d @2026-12-20 every day\n  - **log:**'));
      for (const text of ['a', 'c', 'd']) o.run(toggleDone(o, [find(o, text).id], NOW));
      expect(toText(o, o.children(ROOT))).toBe('- [ ] a @2026-12-24 every day\n  - b\n    - Log\n- [x] c\n  - Log\n- [ ] d @2026-12-24 every day\n  - **log:**\n    - Wed, Dec 23, 2026');
    });
  });
});

describe('writing a task down', () => {
  const read = (s: string, keep: string[] = []) => {
    const { text, priority } = readTask(s, NOW, keep);
    return priority ? [text, priority] : text;
  };
  it.each([
    ['call the dentist tomorrow at 9', 'call the dentist @2026-12-24 09:00'],
    ['Call Ana on Friday at 3 p.m. about the lease', 'Call Ana @2026-12-25 15:00 about the lease'],
    ['pay rent every month starting jan 1 p1', ['pay rent @2027-01-01 every month', 1]],
    ['submit report by next tuesday!', 'submit report @2026-12-29!'],
    ['p2 water the plants every 3 days', ['@', 2]],
    ['take out the trash tonight', 'take out the trash @2026-12-23 19:00'],
    ['movie tonight 8pm', 'movie @2026-12-23 20:00'],
    ['stretch in 30 minutes', 'stretch @2026-12-23 10:30'],
    ['renew passport by the 5th', 'renew passport @2027-01-05'],
    ['book flights Dec 28 #travel', 'book flights @2026-12-28 #travel'],
    ['call Bo the day after tomorrow', 'call Bo @2026-12-25'],
    ['meeting 9/11 @ 15:00', 'meeting @2027-09-11 15:00'],
    ['change the filter every two weeks', 'change the filter @2026-12-23 every 2 weeks'],
    ['party on 27/1', 'party @2027-01-27'],
    ['pay the rent by 5/1 to Ana', 'pay the rent @2027-05-01 to Ana'], ['pay the rent by 1/2', 'pay the rent @2027-01-02'], ['call by 1/2 at noon', 'call @2027-01-02 12:00'],
  ] as [string, string | [string, number]][])('%s', (typed, expected) => {
    const got = read(typed);
    if (Array.isArray(expected) && expected[0] === '@') expect(got).toEqual(['water the plants @2026-12-23 every 3 days', 2]);
    else expect(got).toEqual(expected);
  });
  it.each([
    'call Tom about the sun roof', 'buy 1/2 lb of butter', 'read chapter 3 of the may issue', 'see https://x.com/today', 'try #tomorrow', 'pick size 5 a',
    'the 2nd floor light', 'watch day of the jackal', 'march in the parade', 'good morning message', 'buy 3 d batteries', 'second opinion',
    'cut the sugar by 1/2 cup', '1/2 cup of oats', 'read part 5/1',
  ])('leaves "%s" alone', (s) => expect(read(s)).toBe(s));
  it('respects what the user said is not a date, and a date that is already there', () => {
    expect(read('watch Friday Night Lights', ['Friday Night'])).toBe('watch Friday Night Lights');
    expect(read('call @2027-02-01 not tomorrow')).toBe('call @2027-02-01 not tomorrow');
  });

  it('files lines as to-dos, a note, or an idea', () => {
    const flat = (ts: Tree[]): unknown => ts.map((t) => [t.kind ?? 'bullet', t.text, ...(t.children.length ? [flat(t.children)] : [])]);
    expect(flat(captured('milk\neggs tomorrow', 'todo', { now: NOW }))).toEqual([['todo', 'milk'], ['todo', 'eggs @2026-12-24']]);
    expect(flat(captured('Paint colors\ngreen today\nblue', 'note', { now: NOW }))).toEqual([['bullet', 'Paint colors', [['bullet', 'green today'], ['bullet', 'blue']]]]);
    expect(flat(captured('a boat', 'idea'))).toEqual([['idea', 'a boat']]);
    expect(captured('  \n ', 'note')).toEqual([]);
  });

  it('makes an idea of every address, and a link of a page with its title', () => {
    const texts = (s: string, as: 'todo' | 'note' | 'idea' = 'idea') => captured(s, as, { now: NOW }).map((t) => [t.kind, t.text, ...t.children.map((k) => k.text)].join(' / '));
    // This is how Chrome shares several tabs at once.
    expect(texts('1. https://a.com/x\n2. https://b.org/?q=1\n3. https://a.com/x')).toEqual(['idea / https://a.com/x', 'idea / https://b.org/?q=1']);
    expect(texts('◦ https://a.com/x\n– https://b.org/?q=1')).toEqual(['idea / https://a.com/x', 'idea / https://b.org/?q=1']);
    expect(texts('https://a.com/tomorrow\n\n- https://b.org', 'todo')).toEqual(['todo / https://a.com/tomorrow', 'todo / https://b.org']);
    expect(texts('Heat pumps [2026]\nhttps://a.com/x_(y)\nThey are quiet.', 'note')).toEqual(['bullet / [Heat pumps 2026](https://a.com/x_(y)) / They are quiet.']);
    expect(texts('https://a.com\nis nice')).toEqual(['idea / https://a.com / is nice']);
    expect(texts('Call Kim tomorrow\nhttps://a.com', 'todo')).toEqual(['todo / [Call Kim tomorrow](https://a.com)']);
    expect(texts('The show @2024-02-29 18:00\nhttps://a.com', 'note')).toEqual(['bullet / [The show](https://a.com) @2024-02-29 18:00']);
    expect(texts('@2024-02-29 The show\nhttps://a.com', 'note')).toEqual(['bullet / @2024-02-29 The show / https://a.com']);
    for (const s of ['https://a.com', ' 1. https://a.com\n2. https://b.org\n', 'Heat pumps\nhttps://a.com', 'Look at this: https://a.com']) expect(isPages(s), s).toBe(true);
    for (const s of ['', 'milk', 'https://a.com is nice', 'one\ntwo\nhttps://a.com', 'mailto:kim@a.com', 'https://']) expect(isPages(s), s).toBe(false);
  });

  it('leaves out pages that are an open idea already', () => {
    const o = build(fromText('- [?] [Heat pumps](https://a.com/x)\n- [?] https://b.org\n- [?] https://c.net\n- https://d.io'));
    o.run(setDone(o, [find(o, 'https://b.org').id], true));
    o.run(remove(o, [find(o, 'https://c.net').id]));
    const { fresh, known } = withoutSaved(o, captured('https://a.com/x\nhttps://b.org\nhttps://c.net\nhttps://d.io', 'idea'));
    expect(fresh.map((t) => t.text)).toEqual(['https://b.org', 'https://c.net', 'https://d.io']);
    expect(known.map((id) => o.get(id)!.text)).toEqual(['[Heat pumps](https://a.com/x)']);
    // What it says about the page is new.
    expect(withoutSaved(o, captured('ask Kim about https://a.com/x', 'idea')).known).toEqual([]);
  });

  it('makes the inbox when needed, puts the newest on top, and brings it back from the trash', () => {
    const o = build(fromText('- existing'));
    const add = (s: string) => o.run(addTo(o, INBOX, captured(s, 'note')).drafts);
    add('one');
    add('two');
    expect(toText(o, o.children(ROOT))).toBe('- Inbox\n  - two\n  - one\n- existing');
    o.run(remove(o, [INBOX]));
    add('three');
    expect(toText(o, o.children(ROOT))).toBe('- Inbox\n  - three\n  - two\n  - one\n- existing');
    o.run(remove(o, [INBOX]));
    o.run(purge(o, INBOX));
    add('four');
    expect(toText(o, o.children(ROOT))).toBe('- Inbox\n  - four\n- existing');
  });

  it('appends notes in order and folds them into a list of titles', () => {
    const o = build(fromText('- existing'));
    o.run(addTo(o, NOTES, captured('Paint\ngreen\nblue', 'note')).drafts);
    o.run(addTo(o, NOTES, captured('short', 'note')).drafts);
    const shown = (root: string, apart?: (id: string) => boolean) => layout(o, root, { showDone: false, apart }).rows.map((r) => `${' '.repeat(r.depth)}${o.get(r.id)!.text}`);
    expect(shown(NOTES)).toEqual(['Paint', 'short']);
    // Somewhere else a note comes open.
    o.run(addTo(o, find(o, 'existing').id, captured('Paint\ngreen', 'note')).drafts);
    expect(shown(ROOT, (id) => id === NOTES)).toEqual(['existing', ' Paint', '  green']);
  });
});

describe('what is due', () => {
  const o = build(fromText(`- [ ] late @2026-12-20
- [ ] !1 later but urgent @2026-12-20
- a meeting that passed @2026-12-20
- [ ] no time @2026-12-23
- [ ] !2 urgent @2026-12-23
- lunch @2026-12-23 12:00
- [x] finished @2026-12-23
- [ ] far @2027-03-01
- [ ] tomorrow @2026-12-24 every week
- [ ] someday
- [?] an idea
- plain note`));
  const names = (ts: { node: { text: string } }[]) => ts.map((t) => t.node.text.replace(/ @.*/, ''));
  it('sorts by day, then time, then priority', () => {
    const a = agenda(o, NOW);
    expect(names(a.overdue)).toEqual(['later but urgent', 'late']);
    expect(names(a.today)).toEqual(['lunch', 'urgent', 'no time']);
    expect(a.later.map((d) => [d.day, names(d.tasks)])).toEqual([['2026-12-24', ['tomorrow']], ['2027-03-01', ['far']]]);
    expect(names(a.undated)).toEqual(['someday']);
  });
  it('lists undated to-dos with a note or attachment even without a title, skipping blank rows', () => {
    const file = { id: 'photo', name: 'Gate.png', hash: 'a'.repeat(64), type: 'image/png', size: 20 };
    const o = build([
      { kind: 'todo', note: 'Fix the gate', children: [] },
      { kind: 'todo', files: [file], children: [] },
      { kind: 'todo', children: [] },
    ]);
    expect(agenda(o, NOW).undated.map((t) => t.node.note || t.node.files[0]?.name)).toEqual(['Fix the gate', 'Gate.png']);
  });
  it('lists something with several dates on each of them', () => {
    const a = agenda(build(fromText('- trip @2026-12-20 to @2026-12-23, back @2026-12-26\n- [ ] report @2026-12-20 and @2026-12-21')), NOW);
    expect([a.overdue, a.today, ...a.later.map((d) => d.tasks)].map((l) => l.map((t) => `${t.node.text.slice(0, 4)} ${t.due!.date}`)))
      .toEqual([['repo 2026-12-20'], ['trip 2026-12-23'], ['trip 2026-12-26']]);
  });
  it('counts only open, undated journal to-dos for today, without changing their text', () => {
    const o = build(fromText('- [ ] Outside'));
    o.run(addTo(o, '2026-12-23', fromText('- [ ] Fix\n- Garden\n  - [ ] Plant @Ana\n- [ ] Read @2026-12-24')).drafts);
    for (const list of [agenda(o, NOW), agendaOfDates(o, NOW)]) {
      const current = withJournal(o, list, NOW);
      expect(names(current.today)).toEqual(['Fix', 'Plant']);
      expect(names(current.later[0]!.tasks)).toEqual(['Read']);
      expect(current.undated.every((t) => t.node.text === 'Outside')).toBe(true);
    }
    const next = new Date(2026, 11, 24);
    const later = withJournal(o, agenda(o, next), next);
    expect(later.overdue).toHaveLength(0);
    expect(names(later.undated)).toEqual(['Outside', 'Fix', 'Plant']);
    expect(find(o, 'Fix').text).toBe('Fix');
    o.run(remove(o, ['2026-12-23']));
    expect(withJournal(o, agenda(o, NOW), NOW).today).toHaveLength(0);
  });
  it('remembers what was finished today, the last one first', () => {
    let now = NOW.getTime() - 24 * 3600_000;
    const done = new Outline({ now: () => now });
    done.run(insertTrees(done, fromText('- [ ] yesterday\n- [ ] early\n- [ ] late\n- [ ] open'), ROOT, null).drafts);
    for (const [name, at] of [['yesterday', now], ['early', NOW.getTime()], ['late', NOW.getTime() + 1000]] as const) {
      now = at;
      done.run([{ t: 'set', id: find(done, name).id, f: 'done', v: at }]);
    }
    expect(finishedToday(done, NOW).map((n) => n.text)).toEqual(['late', 'early']);
    expect(finishedToday(done, new Date(2026, 11, 22)).map((n) => n.text)).toEqual(['yesterday']);
  });
  it('is described for people', () => {
    expect(describeDue('2026-12-24 09:00 every week', NOW, 'en-US')).toMatch(/^Tomorrow 9:00\sAM, every week$/);
    expect(describeDue('2026-12-23 every! 2 weeks', NOW)).toBe('Today, 2 weeks after it is done');
    expect(describeDue('2026-12-23 every! month', NOW)).toBe('Today, a month after it is done');
  });
  it('is found by searching', () => {
    const hits = (q: string) => itself(o, q).map((n) => n.text.replace(/ @.*/, ''));
    expect(hits('priority:1')).toEqual(['later but urgent']);
    expect(hits('p:any is:todo')).toEqual(['later but urgent', 'urgent']);
    expect(hits('is:idea')).toEqual(['an idea']);
    expect(hits('is:repeating')).toEqual(['tomorrow']);
    expect(hits('Is:Repeating')).toEqual(['tomorrow']);
    expect(['is:todo kitchen', 'is:foo -date:nextweek', 'status:open', 'https://x.y 9:30 "is:foo" #sleep:7'].map((q) => parseQuery(q, NOW)!.unread)).toEqual([[], ['is:foo', 'date:nextweek'], ['status:open'], []]);
    expect(['is:done', 'Is:Done', 'is:DONE or', 'is:completed', '-is:done', 'is:open'].map((q) => parseQuery(q, NOW)!.wantsDone)).toEqual([true, true, true, true, false, false]);
  });
  it('is overdue in a search by the same rule', () => {
    const o = build(fromText(`- [ ] Pay the bill @2026-12-20
- Dinner @2026-12-20 19:00
- Water the plants @2026-12-21 every week
- Trip @2026-12-20 to @2026-12-26
- [ ] Report @2026-12-20, then @2026-12-26
- [ ] Book @2026-12-26, asked on @2026-12-20
- [ ] Call Ana
  > by @2026-12-22
- [x] Shopping @2026-12-20
- [ ] today @2026-12-23`));
    const found = itself(o, 'date:overdue');
    expect(found.map((n) => n.text.split(' ')[0])).toEqual(['Pay', 'Water', 'Report', 'Call']);
    expect(new Set(found)).toEqual(new Set(agenda(o, NOW).overdue.map((t) => t.node)));
    // What just passed is still easy to find.
    expect(itself(o, 'before:today -is:todo -is:repeating').map((n) => n.text.split(' ')[0])).toEqual(['Dinner', 'Trip']);
  });
  it('changes a date in place', () => {
    expect(withDue({ text: 'a @2026-12-20 09:00 every week b', note: '' }, '2027-01-01')).toEqual({ field: 'text', v: 'a @2027-01-01 b' });
    expect(withDue({ text: 'a @2026-12-20 b', note: '' }, null).v).toBe('a b');
    expect(withDue({ text: 'a', note: '' }, '2027-01-01').v).toBe('a @2027-01-01');
    expect(withDue({ text: 'a', note: 'by @2027-01-01' }, '2027-02-01')).toEqual({ field: 'note', v: 'by @2027-02-01' });
  });
  it('stays where it is while the words around it are typed', () => {
    /** Types like in a field that shows the text without its date, one step after the other. */
    const type = (text: string, ...steps: string[]) => {
      let shown = withDue({ text, note: '' }, null).v;
      for (const typed of steps) [text, shown] = [withWords(text, shown, typed), typed];
      return text;
    };
    expect(type('Call @2026-12-25', 'Call ', 'Call m', 'Call mom')).toBe('Call mom @2026-12-25');
    expect(type('Call @2026-12-25 09:00 every week the bank', 'Call the bank!', 'Calls the bank!', 'Calls the bank')).toBe('Calls @2026-12-25 09:00 every week the bank');
    expect(type('Call @2026-12-25 the bank', 'Call the bank!')).toBe('Call @2026-12-25 the bank!');
    expect(type('Call @2026-12-25 the bank', 'Calls the bank')).toBe('Calls @2026-12-25 the bank');
    expect(type('Party @2026-12-25 and again @2026-12-31', 'Party and again @2026-12-31!', 'Party and again @2026-12-31!?')).toBe('Party @2026-12-25 and again @2026-12-31!?');
    expect(type('@2026-12-25', 'C', 'Call')).toBe('Call @2026-12-25');
    expect(type('@2026-12-25 call', 'my call', '')).toBe('@2026-12-25');
    expect(type('Flight (@2026-12-25) home', 'Flight ( ) home now')).toBe('Flight (@2026-12-25) home now');
    expect(type('one\nby @2026-12-25\ntwo', 'one\nby\ntwo!')).toBe('one\nby @2026-12-25\ntwo!');
    // A date that is typed is another one, and can be taken out again.
    expect(type('Call', 'Call @2026-12-25', 'Call @2026-12-25 mom', 'Call @2026-12-2')).toBe('Call @2026-12-2');
    expect(type('Call @2026-12-31', 'Call @2026-12-25', 'Call @2026-12-25 mom')).toBe('Call @2026-12-25 mom @2026-12-31');
  });
});

describe('what comes next in a project', () => {
  const next = (text: string) => {
    const o = build(fromText(text));
    return nextStep(o, o.children(ROOT)[0]!)?.text;
  };
  it('is the first open to-do in it, in the order of its owner, however deep', () => {
    expect(next('- Kitchen\n  - Colors\n    - green\n  - [ ] Call the plumber\n  - [ ] !1 Pay @2026-12-01')).toBe('Call the plumber');
    expect(next('- Kitchen\n  - Walls\n    - North\n      - [ ] Paint\n  - [ ] Call the plumber')).toBe('Paint');
    expect(next('- Kitchen\n  - [ ] Order tiles\n    - [ ] Measure')).toBe('Order tiles');
  });
  it('is nothing that is done, or in something that is done', () => {
    expect(next('- Kitchen\n  - [x] Measure\n  - [x] First try\n    - [ ] Buy a saw\n  - [ ] Order tiles')).toBe('Order tiles');
    expect(next('- Kitchen\n  - [x] Measure')).toBeUndefined();
  });
  it('is nothing without a to-do: not a date, an idea, or an empty box', () => {
    for (const text of ['- Kitchen', '- [ ] Kitchen', '- Kitchen\n  - Dinner @2026-12-24\n  - [?] Skylight\n  - [ ] ']) expect(next(text)).toBeUndefined();
  });
  it('can be a mirror of a to-do from elsewhere, for as long as that is not in the trash', () => {
    const o = build(fromText('- Kitchen\n- [ ] Call Ana\n- Kitchen again'));
    const [card, ana] = o.children(ROOT) as [string, string];
    o.run(mirror(o, ana, card, null).drafts);
    expect(nextStep(o, card)?.id).toBe(ana);
    // Deleted with the mirror still there, it would live on in its place. Another device may not know the mirror.
    o.run([{ t: 'set', id: ana, f: 'deleted', v: 5 }]);
    expect(nextStep(o, card)).toBeUndefined();
  });
});

describe('dictated to-dos', () => {
  it.each([
    ['Buy milk.', 'Buy milk'],
    ['Remind me to call the plumber on Friday at 3 p.m.', 'Call the plumber @2026-12-25 15:00'],
    ['Tomorrow at nine, call Bob.', 'Call Bob @2026-12-24 09:00'],
    ['Water the plants every three days.', 'Water the plants @2026-12-23 every 3 days'],
    ['Pick up the kids at 3:30 this afternoon.', 'Pick up the kids @2026-12-23 15:30'],
    ['In two weeks, check the filter.', 'Check the filter @2027-01-06'],
    ['Call the bank. The number is 555.', 'Call the bank. The number is 555.'],
    ['Look at one of the bikes', 'Look at one of the bikes'],
  ])('%s', (said, text) => expect(readTask(spoken(said, 'todo'), NOW).text).toBe(text));
  it('hears priorities, and leaves notes alone', () => {
    expect(readTask(spoken('Take out the trash every Monday, high priority.', 'todo'), NOW)).toMatchObject({ text: 'Take out the trash @2026-12-28 every mon', priority: 1 });
    expect(spoken('Remind me to look at three boats.', 'note')).toBe('Remind me to look at three boats');
  });
});

describe('ideas and formats', () => {
  it('brings back one that was left alone for weeks', () => {
    const o = build([{ text: 'old', kind: 'idea', updated: NOW.getTime() - 30 * 86_400_000, children: [] }, { text: 'new', kind: 'idea', updated: NOW.getTime(), children: [] }]);
    expect(ideas(o).map((n) => n.text)).toEqual(['new', 'old']);
    expect(ideaToRevisit(o, NOW)!.text).toBe('old');
    expect(ideaToRevisit(build(fromText('- x')), NOW)).toBeNull();
  });
  it('keeps the order of what is added at once, also when the clock ticks in between', () => {
    let time = NOW.getTime();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => time++);
    const o = build(captured('https://a.com\nhttps://b.com\nhttps://c.com', 'idea'));
    clock.mockRestore();
    expect(ideas(o).map((n) => n.text)).toEqual(['https://a.com', 'https://b.com', 'https://c.com']);
  });
  it('writes ideas and priorities so that they read back the same', () => {
    const text = '- [?] a boat\n- [ ] !1 now\n- !3 plain\n  > note\n- [x] !2 done';
    const o = build(fromText(text));
    expect(toText(o, o.children(ROOT))).toBe(text);
    const back = build(fromOpml(toOpml(o, o.children(ROOT))));
    expect(toText(back, back.children(ROOT)).replace('[x]', '[ ]')).toBe(text.replace('[x]', '[ ]'));
  });
});
