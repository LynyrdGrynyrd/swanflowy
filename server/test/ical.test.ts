import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { appointmentsIn, readCalendar } from '../src/ical.ts';

const calendar = (...parts: string[]) => Buffer.from(['BEGIN:VCALENDAR', 'VERSION:2.0', ...parts, 'END:VCALENDAR', ''].join('\n').replaceAll('\n', '\r\n'));
const event = (...lines: string[]) => ['BEGIN:VEVENT', 'UID:1', 'SUMMARY:It', ...lines, 'END:VEVENT'].join('\n');
const on = (from: string, to: string, ...parts: string[]) => appointmentsIn(readCalendar(calendar(...parts)), from, to);
/** When it begins, with times in UTC. Without what is only there because the device could be in another time zone. */
const starts = (from: string, to: string, ...parts: string[]) =>
  on(from, to, ...parts).map((a) => (typeof a.start === 'number' ? new Date(a.start).toISOString().slice(0, 16) : a.start)).filter((s) => s.slice(0, 10) >= from && s.slice(0, 10) <= to).sort();

describe('when something repeats', () => {
  // Those of RFC 5545, 3.8.5.3, and some more. What is expected comes from python-dateutil.
  it.each([
    ['19970902', 'FREQ=DAILY;COUNT=10', '1997-09-02 1997-09-03 1997-09-04 1997-09-05'],
    ['19970902', 'FREQ=DAILY;INTERVAL=10;COUNT=5', '1997-09-02 1997-09-12 1997-09-22 1997-10-02 1997-10-12'],
    ['19970902', 'FREQ=WEEKLY;INTERVAL=2;WKST=SU', '1997-09-02 1997-09-16 1997-09-30 1997-10-14 1997-10-28'],
    ['19970902', 'FREQ=WEEKLY;UNTIL=19971007T000000;WKST=SU;BYDAY=TU,TH', '1997-09-02 1997-09-04 1997-09-09 1997-09-11 1997-09-16 1997-09-18 1997-09-23 1997-09-25 1997-09-30'],
    ['19970901', 'FREQ=WEEKLY;INTERVAL=2;UNTIL=19971224T000000;WKST=SU;BYDAY=MO,WE,FR', '1997-09-01 1997-09-03 1997-09-05 1997-09-15 1997-09-17 1997-09-19 1997-09-29'],
    ['19970805', 'FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=MO', '1997-08-05 1997-08-10 1997-08-19 1997-08-24'],
    ['19970805', 'FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=SU', '1997-08-05 1997-08-17 1997-08-19 1997-08-31'],
    ['19970905', 'FREQ=MONTHLY;COUNT=10;BYDAY=1FR', '1997-09-05 1997-10-03 1997-11-07 1997-12-05'],
    ['19970907', 'FREQ=MONTHLY;INTERVAL=2;COUNT=10;BYDAY=1SU,-1SU', '1997-09-07 1997-09-28 1997-11-02 1997-11-30 1998-01-04 1998-01-25'],
    ['19970922', 'FREQ=MONTHLY;COUNT=6;BYDAY=-2MO', '1997-09-22 1997-10-20 1997-11-17 1997-12-22 1998-01-19 1998-02-16'],
    ['19970928', 'FREQ=MONTHLY;BYMONTHDAY=-3', '1997-09-28 1997-10-29 1997-11-28 1997-12-29 1998-01-29'],
    ['19970902', 'FREQ=MONTHLY;COUNT=10;BYMONTHDAY=2,15', '1997-09-02 1997-09-15 1997-10-02 1997-10-15 1997-11-02'],
    ['19970930', 'FREQ=MONTHLY;COUNT=10;BYMONTHDAY=1,-1', '1997-09-30 1997-10-01 1997-10-31 1997-11-01 1997-11-30 1997-12-01'],
    ['19970910', 'FREQ=MONTHLY;INTERVAL=18;COUNT=10;BYMONTHDAY=10,11,12', '1997-09-10 1997-09-11 1997-09-12 1999-03-10 1999-03-11'],
    ['19970902', 'FREQ=MONTHLY;INTERVAL=2;BYDAY=TU', '1997-09-02 1997-09-09 1997-09-16 1997-09-23 1997-09-30 1997-11-04 1997-11-11'],
    ['19970610', 'FREQ=YEARLY;COUNT=10;BYMONTH=6,7', '1997-06-10 1997-07-10 1998-06-10 1998-07-10'],
    ['19970310', 'FREQ=YEARLY;INTERVAL=2;COUNT=10;BYMONTH=1,2,3', '1997-03-10 1999-01-10 1999-02-10 1999-03-10 2001-01-10'],
    ['19970519', 'FREQ=YEARLY;BYDAY=20MO', '1997-05-19 1998-05-18 1999-05-17'],
    ['19970313', 'FREQ=YEARLY;BYMONTH=3;BYDAY=TH', '1997-03-13 1997-03-20 1997-03-27 1998-03-05 1998-03-12'],
    ['19980213', 'FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13', '1998-02-13 1998-03-13 1998-11-13 1999-08-13 2000-10-13'],
    ['19970913', 'FREQ=MONTHLY;BYDAY=SA;BYMONTHDAY=7,8,9,10,11,12,13', '1997-09-13 1997-10-11 1997-11-08 1997-12-13'],
    ['19961105', 'FREQ=YEARLY;INTERVAL=4;BYMONTH=11;BYDAY=TU;BYMONTHDAY=2,3,4,5,6,7,8', '1996-11-05 2000-11-07 2004-11-02'],
    ['19970904', 'FREQ=MONTHLY;COUNT=3;BYDAY=TU,WE,TH;BYSETPOS=3', '1997-09-04 1997-10-07 1997-11-06'],
    ['19970929', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-2', '1997-09-29 1997-10-30 1997-11-27 1997-12-30 1998-01-29'],
    ['20070115', 'FREQ=MONTHLY;BYMONTHDAY=15,30;COUNT=5', '2007-01-15 2007-01-30 2007-02-15 2007-03-15 2007-03-30'],
    ['20240229', 'FREQ=YEARLY', '2024-02-29 2028-02-29 2032-02-29'],
    ['20260131', 'FREQ=MONTHLY', '2026-01-31 2026-03-31 2026-05-31 2026-07-31 2026-08-31'],
    ['20261225', 'FREQ=YEARLY;INTERVAL=2;COUNT=2', '2026-12-25 2028-12-25'],
  ])('from %s: %s', (first, rule, expected) => {
    const days = expected.split(' ');
    const all = starts(days[0]!, days.at(-1)!, event(`DTSTART:${first}T090000`, `RRULE:${rule}`));
    expect(all.map((s) => s.slice(0, 10))).toEqual(days);
    expect(new Set(all.map((s) => s.slice(11)))).toEqual(new Set(['09:00']));
  });

  it('ends after so many times, or with a day or a moment', () => {
    const count = (rule: string, start = 'DTSTART:20260101T090000') => starts('2026-01-01', '2027-01-20', event(start, `RRULE:FREQ=DAILY;${rule}`)).length;
    expect(count('COUNT=1')).toBe(1);
    expect(count('COUNT=100')).toBe(100);
    expect(count('UNTIL=20260110T090000')).toBe(10);
    expect(count('UNTIL=20260110T085959')).toBe(9);
    expect(count('UNTIL=20260110')).toBe(10);
    expect(count('UNTIL=20260110T140000Z', 'DTSTART;TZID=America/New_York:20260101T090000')).toBe(10);
    expect(count('UNTIL=20260110T135959Z', 'DTSTART;TZID=America/New_York:20260101T090000')).toBe(9);
    expect(count('UNTIL=20260110T000000Z', 'DTSTART;VALUE=DATE:20260101')).toBe(10);
  });

  it('takes place the first time too when the rule says otherwise, and only that time when the rule makes no sense', () => {
    expect(starts('2026-12-01', '2026-12-31', event('DTSTART:20261203T090000', 'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3'))).toEqual(['2026-12-03 09:00', '2026-12-07 09:00', '2026-12-14 09:00']);
    for (const rule of ['', 'FREQ=NEVER', 'FREQ=SECONDLY', 'FREQ=YEARLY;BYWEEKNO=20', 'nonsense']) expect(starts('2026-12-01', '2027-12-31', event('DTSTART:20261203T090000', `RRULE:${rule}`)), rule).toHaveLength(1);
  });

  it('is the same wherever one begins to look', async () => {
    const day = fc.integer({ min: 0, max: 1500 }).map((n) => new Date(Date.UTC(2023, 0, 1 + n)).toISOString().slice(0, 10));
    const some = <T>(of: T[]) => fc.subarray(of, { minLength: 1, maxLength: 3 }).map(String);
    const rule = fc.tuple(
      fc.constantFrom('DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'), fc.integer({ min: 1, max: 5 }),
      fc.array(fc.oneof(
        some(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU', '1MO', '-1FR', '3WE', '-2SU']).map((d) => `;BYDAY=${d}`), some([1, 2, 6, 11, 12]).map((m) => `;BYMONTH=${m}`),
        some([1, 13, 28, 29, 31, -1, -30]).map((d) => `;BYMONTHDAY=${d}`), some([1, 2, -1]).map((n) => `;BYSETPOS=${n}`), fc.constantFrom(';WKST=SU', ';WKST=WE'),
      ), { maxLength: 3 }),
    ).map(([unit, every, more]) => `FREQ=${unit};INTERVAL=${every}${more.join('')}`);
    await fc.assert(fc.property(rule, day, day, fc.integer({ min: 1, max: 200 }), (rule, first, from, count) => {
      const it = (more = '') => event(`DTSTART:${first.replaceAll('-', '')}T100000`, `RRULE:${rule}${more}`);
      const all = starts(first, '2028-12-31', it());
      const to = `${Number(from.slice(0, 4)) + 1}${from.slice(4).replace('02-29', '02-28')}`;
      expect(starts(from, to, it())).toEqual(all.filter((s) => s.slice(0, 10) >= from && s.slice(0, 10) <= to));
      expect(starts(first, '2028-12-31', it(`;COUNT=${count}`))).toEqual(all.slice(0, count));
    }), { numRuns: 150 });
  });
});

describe('single times of something that repeats', () => {
  const weekly = event('DTSTART;TZID=Europe/Paris:20261201T090000', 'DTEND;TZID=Europe/Paris:20261201T100000', 'RRULE:FREQ=WEEKLY', 'EXDATE;TZID=Europe/Paris:20261208T090000');
  const change = (from: string, ...lines: string[]) => event(`RECURRENCE-ID${from}`, ...lines);
  it('can be left out, moved, renamed, canceled and added', () => {
    const all = on('2026-12-02', '2027-01-20', change(';TZID=Europe/Paris:20261215T090000', 'SUMMARY:Moved', 'DTSTART;TZID=Europe/Paris:20261216T110000'), weekly,
      change(':20261222T080000Z', 'STATUS:CANCELLED', 'DTSTART:20261222T080000Z'), change(';VALUE=DATE:20270105', 'DTSTART;VALUE=DATE:20270105'));
    expect(all.map((a) => [typeof a.start === 'number' ? new Date(a.start).toISOString().slice(0, 16) : a.start, a.title])).toEqual([
      ['2026-12-16T10:00', 'It'], ['2026-12-01T08:00', 'It'], ['2026-12-29T08:00', 'It'], ['2027-01-12T08:00', 'It'], ['2027-01-19T08:00', 'It'], ['2027-01-05', 'It'],
    ]);
  });
  it('can be left out or added as days', () => {
    expect(starts('2026-12-01', '2026-12-31', event('DTSTART:20261201T090000', 'RRULE:FREQ=DAILY;COUNT=4', 'EXDATE;VALUE=DATE:20261202,20261203', 'RDATE:20261224T120000,20261204T090000', 'RDATE;VALUE=PERIOD:20261226T120000/PT1H')))
      .toEqual(['2026-12-01 09:00', '2026-12-04 09:00', '2026-12-24 12:00', '2026-12-26 12:00']);
    expect(starts('2026-12-01', '2026-12-31', event('DTSTART;VALUE=DATE:20261201', 'RRULE:FREQ=DAILY;COUNT=3', 'EXDATE:20261202T000000Z'))).toEqual(['2026-12-01', '2026-12-03']);
  });
  it('can change it from then on', () => {
    const later = ['RECURRENCE-ID;RANGE=THISANDFUTURE;TZID=Europe/Paris:20261222T090000'];
    expect(starts('2026-12-10', '2027-01-06', weekly, event(...later, 'DTSTART;TZID=Europe/Paris:20261223T100000'))).toEqual(['2026-12-15T08:00', '2026-12-23T09:00', '2026-12-30T09:00', '2027-01-06T09:00']);
    expect(starts('2026-12-10', '2027-01-06', weekly, event(...later, 'DTSTART;TZID=Europe/Paris:20261222T090000', 'STATUS:CANCELLED'))).toEqual(['2026-12-15T08:00']);
  });
  it('belong to their own event only', () => {
    expect(starts('2026-12-14', '2026-12-16', weekly, weekly.replace('UID:1', 'UID:2'), change(';TZID=Europe/Paris:20261215T090000', 'STATUS:CANCELLED', 'DTSTART:20261215T080000Z'))).toEqual(['2026-12-15T08:00']);
  });
});

describe('what the clocks say', () => {
  const daily = (zone: string) => event(`DTSTART;TZID=${zone}:20260101T090000`, 'RRULE:FREQ=DAILY');
  const SPRING = ['2026-03-28', '2026-03-30'] as const;
  it('stays the same when they are changed', () => {
    const paris = ['2026-03-28T08:00', '2026-03-29T07:00', '2026-03-30T07:00'];
    for (const zone of ['Europe/Paris', '"Europe/Paris"', 'W. Europe Standard Time', 'Romance Standard Time']) expect(starts(...SPRING, daily(zone)), zone).toEqual(paris);
    expect(starts('2026-10-31', '2026-11-02', daily('Eastern Standard Time'))).toEqual(['2026-10-31T13:00', '2026-11-01T14:00', '2026-11-02T14:00']);
  });
  it('is found out from the calendar itself when the zone has a name of its own', () => {
    // As Exchange writes it.
    const part = (kind: string, from: string, to: string, month: number, hour: string) =>
      [`BEGIN:${kind}`, `DTSTART:16010101T${hour}0000`, `TZOFFSETFROM:${from}`, `TZOFFSETTO:${to}`, `RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=${month}`, `END:${kind}`].join('\n');
    const own = (name: string, ...parts: string[]) => ['BEGIN:VTIMEZONE', `TZID:${name}`, ...parts, 'END:VTIMEZONE'].join('\n');
    const zone = own('Our office', part('STANDARD', '+0200', '+0100', 10, '03'), part('DAYLIGHT', '+0100', '+0200', 3, '02'));
    expect(starts(...SPRING, daily('Our office'), zone)).toEqual(['2026-03-28T08:00', '2026-03-29T07:00', '2026-03-30T07:00']);
    expect(starts('2026-10-24', '2026-10-26', zone, daily('Our office'))).toEqual(['2026-10-24T07:00', '2026-10-25T08:00', '2026-10-26T08:00']);
    expect(starts('2026-01-01', '2026-01-01', own('Ship', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:-0330', 'TZOFFSETTO:-0330', 'END:STANDARD'), daily('Ship'))).toEqual(['2026-01-01T12:30']);
    // Nobody knows where that is, so it is where the device is.
    expect(starts('2026-01-01', '2026-01-01', daily('Atlantis'))).toEqual(['2026-01-01 09:00']);
  });
  it('can be left out in spring, and come twice in fall', () => {
    const at = (time: string) => starts('2026-01-01', '2026-12-31', event(`DTSTART;TZID=America/New_York:${time}`))[0];
    expect(['20260308T013000', '20260308T023000', '20260308T033000'].map(at)).toEqual(['2026-03-08T06:30', '2026-03-08T07:30', '2026-03-08T07:30']);
    expect(['20261101T003000', '20261101T013000', '20261101T023000'].map(at)).toEqual(['2026-11-01T04:30', '2026-11-01T05:30', '2026-11-01T07:30']);
  });
  it('can be about UTC, or about wherever you are', () => {
    expect(starts('2026-12-25', '2026-12-25', event('DTSTART:20261225T090000Z'), event('DTSTART:20261225T090000'), event('DTSTART;VALUE=DATE:20261225'))).toEqual(['2026-12-25', '2026-12-25 09:00', '2026-12-25T09:00']);
  });
});

describe('an appointment', () => {
  it('has its title and its place on one line each, whatever is around them', () => {
    const folded = Buffer.concat([Buffer.from('BEGIN:VCALENDAR\nBEGIN:VEVENT\nBEGIN:VALARM\nSUMMARY:Alarm\nEND:VALARM\nDTSTART:20261225T090000\nSUMMARY;LANGUAGE="a:b":Caf'), Buffer.from('é').subarray(0, 1), Buffer.from('\n '),
      Buffer.from('é').subarray(1), Buffer.from(' with\\nAna\\, Bo\\; and \\\\Cy\nLOCATION:Main Street 5\\n1st floor\nDESCRIPTION:SUMMARY:no\nEND:VEVENT\nEND:VCALENDAR')]);
    expect(appointmentsIn(readCalendar(folded), '2026-12-25', '2026-12-25')).toEqual([{ title: 'Café with Ana, Bo; and \\Cy', place: 'Main Street 5 1st floor', start: '2026-12-25 09:00', end: '2026-12-25 09:00' }]);
    expect(on('2026-12-25', '2026-12-25', event('DTSTART:20261225T090000').replace('It', 'long '.repeat(1000)))[0]!.title.length).toBeLessThanOrEqual(300);
  });
  it('lasts as long as it says', () => {
    const length = (...lines: string[]) => { const [a] = on('2026-12-25', '2026-12-25', event(...lines)); return [a!.start, a!.end].map((t) => (typeof t === 'number' ? new Date(t).toISOString().slice(0, 16) : t)).join(' to '); };
    expect(length('DTSTART:20261225T090000', 'DURATION:P1DT2H30M')).toBe('2026-12-25 09:00 to 2026-12-26 11:30');
    expect(length('DTSTART;TZID=Europe/Paris:20261225T090000', 'DTEND;TZID=America/New_York:20261225T113000')).toBe('2026-12-25T08:00 to 2026-12-25T16:30');
    expect(length('DTSTART:20261225T090000', 'DTEND:20261224T090000')).toBe('2026-12-25 09:00 to 2026-12-25 09:00');
    expect(length('DTSTART;VALUE=DATE:20261225')).toBe('2026-12-25 to 2026-12-26');
    expect(length('DTSTART;VALUE=DATE:20261225', 'DTEND;VALUE=DATE:20261225')).toBe('2026-12-25 to 2026-12-26');
    expect(length('DTSTART;VALUE=DATE:20261220', 'DURATION:P2W')).toBe('2026-12-20 to 2027-01-03');
  });
  it('is there on all of its days', () => {
    expect(on('2026-12-25', '2026-12-26', event('DTSTART;VALUE=DATE:20261201', 'DTEND;VALUE=DATE:20270201'))).toHaveLength(1);
    expect(on('2026-12-25', '2026-12-25', event('DTSTART;TZID=Asia/Tokyo:20250101T220000', 'DTEND;TZID=Asia/Tokyo:20250105T060000', 'RRULE:FREQ=WEEKLY'))).toHaveLength(1);
    expect(on('2026-12-25', '2026-12-25', event('DTSTART:20261201T090000', 'DTEND:20261203T090000'))).toEqual([]);
  });
  it('is not there when it is canceled, or when the owner has declined it', () => {
    const invited = (who: string, answer: string) => event('DTSTART:20261225T090000', `ATTENDEE;CN="Kim: work";PARTSTAT=${answer}:mailto:${who}`);
    const count = (part: string) => appointmentsIn(readCalendar(calendar(part), 'me@example.com'), '2026-12-25', '2026-12-25').length;
    expect(count(event('DTSTART:20261225T090000', 'STATUS:CANCELLED'))).toBe(0);
    expect(count(invited('Me@example.com', 'DECLINED'))).toBe(0);
    expect(count(invited('me@example.com', 'ACCEPTED'))).toBe(1);
    expect(count(invited('kim@example.com', 'DECLINED'))).toBe(1);
  });
});

describe('a calendar that is not right', () => {
  it('is not taken for an empty one', () => {
    for (const file of ['', '<html>Sign in</html>', 'BEGIN:VCALENDAR', calendar(event('DTSTART:20261225T090000')).toString().slice(0, -20)]) expect(() => readCalendar(Buffer.from(file)), file).toThrow();
    expect(readCalendar(Buffer.from(`\ufeff${calendar()}`))).toEqual([]);
  });
  it('still has the events that can be read', () => {
    expect(starts('2026-12-25', '2026-12-25', event('DTSTART:soon'), event(), event('DTSTART:20261399T990000'), 'END:VEVENT', 'BEGIN:VEVENT\nBEGIN:VALARM\nEND:VEVENT',
      event('DTSTART:20261225T090000', 'RRULE:FREQ=DAILY;INTERVAL=1E999', 'EXDATE:,,x', 'DTEND:never', 'DURATION:P9999999999D', ';:"', 'RDATE'))).toEqual(['2026-12-25 09:00']);
  });
  it('does not keep the server busy for long', () => {
    const start = performance.now();
    const many = (n: number, ...lines: string[]) => Array.from({ length: n }, () => event(...lines));
    // Never comes, comes all the time, goes on for a thousand years, and begins before there were clocks.
    for (const parts of [
      many(3000, 'DTSTART:00010101T000000', 'RRULE:FREQ=DAILY;COUNT=999999999;BYMONTH=2;BYMONTHDAY=31'), many(3000, 'DTSTART:19000101T000000', 'DURATION:P99999D', 'RRULE:FREQ=DAILY'),
      many(20, 'DTSTART;TZID=X:20260101T000000', `EXDATE:${'20260101T000000,'.repeat(5000)}`, `RRULE:FREQ=DAILY;BYDAY=${'1MO,'.repeat(5000)}`),
      [Array.from({ length: 200_000 }, (_, i) => event(`DTSTART;TZID=X${i}:20261225T000000`)).join('\n')], ['BEGIN:VEVENT\n'.repeat(200_000)], [`SUMMARY${';X="'.repeat(200_000)}`], [event(`SUMMARY:${'\\'.repeat(1_000_000)}`, `DTSTART:${'1'.repeat(1_000_000)}`)], [`${' \n'.repeat(500_000)}`],
    ]) {
      try {
        on('2026-12-25', '2027-01-25', ...parts);
      } catch (error) {
        expect((error as Error).message).toBe('There is too much in this calendar');
      }
    }
    expect(performance.now() - start).toBeLessThan(20_000);
  }, 60_000);
  it('never does anything worse than that', async () => {
    const word = fc.constantFrom('BEGIN:VEVENT', 'END:VEVENT', 'BEGIN:VTIMEZONE', 'END:VTIMEZONE', 'BEGIN:DAYLIGHT', 'END:DAYLIGHT', 'TZID:X', 'UID:1', 'DTSTART;TZID=X:20260329T023000', 'DTSTART:20261225', 'RECURRENCE-ID:20261225T000000Z',
      'TZOFFSETFROM:+0100', 'TZOFFSETTO:-9999', 'RRULE:FREQ=YEARLY;BYDAY=5SU', 'RRULE:FREQ=WEEKLY;BYSETPOS=-9;UNTIL=99991231', 'DURATION:P99999W', 'DTEND:99991231T235959Z', 'EXDATE;TZID=X:20260329T023000', 'RDATE:00000101');
    await fc.assert(fc.property(fc.array(fc.oneof({ weight: 9, arbitrary: word }, { weight: 1, arbitrary: fc.string() }), { maxLength: 40 }), (lines) => {
      try {
        on('2026-12-25', '2027-01-25', ...lines);
      } catch (error) {
        expect((error as Error).message).toMatch(/^(There is too much in this calendar|This is not a whole calendar)$/);
      }
    }), { numRuns: 500 });
  });
});
