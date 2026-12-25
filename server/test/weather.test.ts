import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays, addTo, CHECK_INS, checkIn, checkIns, clearest, formatDate, fromText, isWeather, journal, parseDate, purge, readDay, remove, type Draft, type Outline } from '@swanflowy/core';
import { Database } from '../src/db.ts';
import { Desk } from '../src/desk.ts';
import { readForecast, Weather, wordFor } from '../src/weather.ts';
import { listen, shut } from './helpers.ts';

const CHICAGO = { name: 'Springfield, Illinois, United States', latitude: 39.8, longitude: -89.64, timezone: 'America/Chicago' };
const back = (day: string, n: number) => formatDate(addDays(parseDate(day), -n));

describe('the weather in one word', () => {
  it('is what a person would say of that day', () => {
    // Code of the worst hour, mm of rain, cm of snow, how much of the day the sun was out.
    expect(wordFor(3, 0, 0, 0.9)).toBe('Sun');
    expect(wordFor(3, 0, 0, 0.2)).toBe('Clouds');
    expect(wordFor(61, 0.2, 0, 0.8)).toBe('Sun'); // a few drops at night
    expect(wordFor(45, 0, 0, 0.7)).toBe('Sun'); // gone after breakfast
    expect(wordFor(48, 0, 0, 0.1)).toBe('Fog');
    expect(wordFor(63, 8, 0, 0.6)).toBe('Rain');
    expect(wordFor(80, 9, 6, 0)).toBe('Snow'); // and some rain
    expect(wordFor(96, 12, 0, 0.7)).toBe('Storm');
    expect(wordFor(3, 0, 0, NaN)).toBe('Clouds'); // no day at all, in the far north
  });
  it('is left open when something is not known', () => {
    const daily = { time: ['2026-07-01', '2026-07-02'], weather_code: [0, 0], temperature_2m_max: [88.6, null], precipitation_sum: [0, 0], snowfall_sum: [0, 0], sunshine_duration: [40_000, 40_000], daylight_duration: [54_000, 54_000] };
    expect([...readForecast({ daily })]).toEqual([['2026-07-01', { word: 'Sun', high: 89 }]]);
    for (const odd of [{}, { daily: null }, { daily: { time: ['2026-07-01'] } }, { daily: { ...daily, time: 'x' } }]) expect(readForecast(odd).size).toBe(0);
  });
});

describe('the weather in the journal', () => {
  let dir: string;
  let db: Database;
  let desk: Desk;
  let weather: Weather;
  let service: Server;
  let url: string;
  let asked: URLSearchParams[];
  /** How warm it was, and how much it rained, on days that are not like the others. */
  let high: Record<string, number | null>;
  let rain: Record<string, number>;
  let status: number;
  let meanwhile: () => void;

  const now = (iso: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(iso) });
  const start = () => {
    weather = new Weather(db, desk, { quiet: 30, forecast: `${url}/forecast`, places: `${url}/search` });
    void weather.run();
  };
  const write = (day: string, text = 'Something') => desk.edit((o) => addTo(o, day, fromText(`- ${text}`)).drafts);
  const edit = (make: (o: Outline) => Draft[]) => desk.edit(make);
  const outline = () => desk.readFor({ journal: true });
  const noteOf = (day: string) => outline().get(day)?.note;
  const names = () => checkIns(outline()).map((c) => c.name);
  const settled = () => new Promise((r) => setTimeout(r, 200));

  beforeEach(async () => {
    now('2026-07-15T17:00:00Z');
    dir = mkdtempSync(join(tmpdir(), 'swanflowy-'));
    db = new Database(dir);
    desk = new Desk(db);
    asked = [];
    [high, rain, status, meanwhile] = [{}, {}, 200, () => {}];
    service = createServer((req, res) => {
      const about = new URL(req.url!, 'http://x').searchParams;
      asked.push(about);
      meanwhile();
      if (status !== 200) return res.writeHead(status).end('{"error":true,"reason":"No"}');
      if (about.has('name')) {
        const places = [{ id: 1, admin1: 'Illinois', country: 'United States', ...CHICAGO, population: 114_394 }, { name: 'Singapore', country: 'Singapore', latitude: 1.28, longitude: 103.85, timezone: 'Asia/Singapore' }];
        return res.end(JSON.stringify(about.get('name') === 'nowhere' ? { generationtime_ms: 0.5 } : { results: places.map((p, i) => ({ ...p, name: ['Springfield', 'Singapore'][i] })) }));
      }
      const today = new Date().toLocaleDateString('sv-SE', { timeZone: about.get('timezone')! });
      const time = Array.from({ length: Number(about.get('past_days')) + 1 }, (_, i) => back(today, Number(about.get('past_days')) - i));
      const all = (value: (day: string) => number | null) => time.map(value);
      res.end(JSON.stringify({ daily: {
        time, weather_code: all((d) => (rain[d] ? 61 : 1)), temperature_2m_max: all((d) => (high[d] === undefined ? 71.4 : high[d]!)), precipitation_sum: all((d) => rain[d] ?? 0),
        snowfall_sum: all(() => 0), sunshine_duration: all((d) => (rain[d] ? 0 : 40_000)), daylight_duration: all(() => 50_000),
      } }));
    });
    url = await listen(service);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(async () => {
    weather.stop();
    await shut(service);
    db.close();
    vi.useRealTimers();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('is checked in on days with something, once they are over, and on no others', async () => {
    write('2026-07-10');
    edit((o) => checkIn(o, '2026-07-12', { key: 'walk', kind: 'yes' }, 1));
    write('2026-07-15');
    write('2026-07-11', 'gone');
    edit((o) => remove(o, ['2026-07-11']));
    rain['2026-07-12'] = 4;
    start();
    await settled();
    expect(asked).toEqual([]); // off until there is a place
    weather.change(CHICAGO);
    await vi.waitFor(() => expect(noteOf('2026-07-12')).toBe('#walk #rain #daily-high:71'));
    expect(noteOf('2026-07-10')).toBe('#sun #daily-high:71');
    expect([noteOf('2026-07-15'), noteOf('2026-07-11'), noteOf('2026-07-13')]).toEqual(['', '', undefined]);
    // Only what is needed is there to check in, and it is told from the owner's own.
    expect(checkIns(outline()).map((c) => [c.name, c.kind, c.unit, isWeather(c)])).toEqual([['Sun', 'yes', '', true], ['Rain', 'yes', '', true], ['Daily high', 'number', '°F', true]]);
    expect(Object.fromEntries(asked[0]!)).toEqual({
      latitude: '39.8', longitude: '-89.64', timezone: 'America/Chicago', temperature_unit: 'fahrenheit', past_days: '5', forecast_days: '1',
      daily: 'weather_code,temperature_2m_max,precipitation_sum,snowfall_sum,sunshine_duration,daylight_duration',
    });
    write('2026-07-15', 'More');
    await settled();
    expect(asked).toHaveLength(1);
    // The day ends when it ends there.
    now('2026-07-16T04:30:00Z');
    write('2026-07-15', 'Still up');
    await settled();
    expect(noteOf('2026-07-15')).toBe('');
    now('2026-07-16T05:30:00Z');
    write('2026-07-16', 'A new day');
    await vi.waitFor(() => expect(noteOf('2026-07-15')).toBe('#sun #daily-high:71'));
    expect(asked).toHaveLength(2);
  });

  it('is filled in for as far back as the service answers, also for a day that is written in later', async () => {
    write(back('2026-07-15', 92));
    write(back('2026-07-15', 93));
    start();
    weather.change(CHICAGO);
    await vi.waitFor(() => expect(noteOf(back('2026-07-15', 92))).toBe('#sun #daily-high:71'));
    expect(asked[0]!.get('past_days')).toBe('92');
    expect(noteOf(back('2026-07-15', 93))).toBe('');
    write('2026-06-01', 'From a phone that was away');
    await vi.waitFor(() => expect(noteOf('2026-06-01')).toBe('#sun #daily-high:71'));
  });

  it('is left alone where the owner typed it or took it out, also after a restart', async () => {
    write('2026-07-10');
    edit((o) => checkIn(o, '2026-07-11', { key: 'snow', kind: 'yes' }, 1));
    write('2026-07-12');
    start();
    weather.change(CHICAGO);
    await vi.waitFor(() => expect(noteOf('2026-07-12')).toBe('#sun #daily-high:71'));
    expect(noteOf('2026-07-11')).toBe('#snow');
    edit((o) => checkIn(o, '2026-07-10', { key: 'sun', kind: 'yes' }, null));
    edit((o) => checkIn(o, '2026-07-12', { key: 'sun', kind: 'yes' }, null));
    edit((o) => checkIn(o, '2026-07-12', { key: 'daily-high', kind: 'number' }, null));
    weather.stop();
    start();
    expect(weather.settings.place).toBe(CHICAGO.name);
    await settled();
    weather.change(null);
    weather.change(CHICAGO);
    await settled();
    expect([noteOf('2026-07-10'), noteOf('2026-07-11'), noteOf('2026-07-12')]).toEqual(['#daily-high:71', '#snow', '']);
    expect(asked).toHaveLength(1);
  });

  it('leaves out what the owner removed from the check-ins, until it is switched on again', async () => {
    write('2026-07-10');
    start();
    weather.change(CHICAGO);
    await vi.waitFor(() => expect(names()).toEqual(['Sun', 'Daily high']));
    const sun = checkIns(outline()).find((c) => c.name === 'Sun')!;
    edit((o) => remove(o, [sun.id]));
    edit((o) => purge(o, sun.id));
    write('2026-07-11');
    await vi.waitFor(() => expect(noteOf('2026-07-11')).toBe('#daily-high:71'));
    weather.change(null);
    write('2026-07-12');
    await settled();
    expect(noteOf('2026-07-12')).toBe('');
    weather.change(CHICAGO);
    await vi.waitFor(() => expect(noteOf('2026-07-12')).toBe('#sun #daily-high:71'));
    expect(names()).toEqual(['Daily high', 'Sun']);
  });

  it('goes with a check-in of the owner that is the same, and next to one that is not', async () => {
    edit((o) => addTo(o, CHECK_INS, [{ text: 'rain', note: '#wet yes or no', children: [] }, { text: 'Sun', note: '#sun number in h', children: [] }]).drafts);
    edit((o) => checkIn(o, '2026-07-10', { key: 'sun', kind: 'number' }, 6));
    write('2026-07-11');
    rain['2026-07-11'] = 2;
    start();
    weather.change(CHICAGO);
    await vi.waitFor(() => expect(noteOf('2026-07-11')).toBe('#wet #daily-high:71'));
    expect(noteOf('2026-07-10')).toBe('#sun:6 #sun-2 #daily-high:71');
    expect(names()).toEqual(['rain', 'Sun', 'Sun', 'Daily high']);
  });

  it('has no number below zero, which nobody could read', async () => {
    for (const day of ['2026-07-10', '2026-07-11', '2026-07-12']) write(day);
    Object.assign(high, { '2026-07-10': -3.2, '2026-07-11': -0.4 });
    start();
    weather.change(CHICAGO);
    await vi.waitFor(() => expect(noteOf('2026-07-12')).toBe('#sun #daily-high:71'));
    expect([noteOf('2026-07-10'), noteOf('2026-07-11')]).toEqual(['#sun', '#sun #daily-high:0']);
  });

  it('waits when the service does not work, and says why', async () => {
    write('2026-07-10');
    status = 429;
    start();
    weather.change(CHICAGO);
    await vi.waitFor(() => expect(weather.settings).toEqual({ place: CHICAGO.name, problem: 'Open-Meteo had too many questions for now' }));
    write('2026-07-11');
    await settled();
    expect(asked).toHaveLength(1);
    status = 500;
    now('2026-07-15T18:30:00Z');
    write('2026-07-11');
    await vi.waitFor(() => expect(weather.settings.problem).toBe('Open-Meteo answered with error 500'));
    status = 200;
    high['2026-07-11'] = null; // not known yet
    now('2026-07-15T19:45:00Z');
    write('2026-07-11');
    await vi.waitFor(() => expect(noteOf('2026-07-10')).toBe('#sun #daily-high:71'));
    expect(weather.settings.problem).toBeUndefined();
    write('2026-07-11');
    await settled();
    expect([noteOf('2026-07-11'), asked.length]).toEqual(['', 3]);
    delete high['2026-07-11'];
    now('2026-07-15T21:00:00Z');
    write('2026-07-11');
    await vi.waitFor(() => expect(noteOf('2026-07-11')).toBe('#sun #daily-high:71'));
  });

  it('is that of the place that was chosen last, and keeps what is typed while it is asked for', async () => {
    write('2026-07-10');
    meanwhile = () => {
      meanwhile = () => {};
      weather.change({ ...CHICAGO, name: 'Elsewhere', latitude: 1 });
      edit((o) => checkIn(o, '2026-07-10', { key: 'walk', kind: 'yes' }, 1));
    };
    start();
    weather.change(CHICAGO);
    await vi.waitFor(() => expect(noteOf('2026-07-10')).toBe('#walk #sun #daily-high:71'));
    expect(asked.map((a) => a.get('latitude'))).toEqual(['39.8', '1']);
  });

  it('does not bring back a day that is deleted while it is asked for', async () => {
    write('2026-07-10');
    write('2026-07-11');
    write('2026-07-12');
    meanwhile = () => {
      meanwhile = () => {};
      edit((o) => remove(o, ['2026-07-10', '2026-07-11']));
      edit((o) => purge(o, '2026-07-11'));
    };
    start();
    weather.change(CHICAGO);
    await vi.waitFor(() => expect(noteOf('2026-07-12')).toBe('#sun #daily-high:71'));
    expect(outline().isDeleted('2026-07-10')).toBe(true);
    expect([noteOf('2026-07-10'), noteOf('2026-07-11')]).toEqual(['', undefined]);
    // It gets its turn when it is there again.
    write('2026-07-10', 'After all');
    await vi.waitFor(() => expect(noteOf('2026-07-10')).toBe('#sun #daily-high:71'));
  });

  it('goes on after it could not be written down, and says why it is missing', async () => {
    write('2026-07-10');
    db.sql.exec("CREATE TEMP TRIGGER no_room BEFORE UPDATE ON nodes BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
    start();
    weather.change(CHICAGO);
    await vi.waitFor(() => expect(weather.settings.problem).toBe('database or disk is full'));
    db.sql.exec('DROP TRIGGER no_room');
    now('2026-07-15T18:30:00Z');
    write('2026-07-15');
    await vi.waitFor(() => expect(noteOf('2026-07-10')).toBe('#sun #daily-high:71'));
    expect(weather.settings.problem).toBeUndefined();
  });

  it('is something that a mood can go with', async () => {
    for (let n = 1; n <= 24; n++) {
      const day = back('2026-07-15', n);
      if (n % 2) rain[day] = 5;
      high[day] = n % 2 ? 50 : 70 + (n % 3);
      edit((o) => checkIn(o, day, { key: 'mood', kind: 'faces' }, n % 2 ? 2 : 4));
    }
    edit((o) => addTo(o, CHECK_INS, [{ text: 'Mood', note: '#mood faces', children: [] }]).drafts);
    start();
    weather.change(CHICAGO);
    await vi.waitFor(() => expect(names()).toHaveLength(4));
    const [mood, ...others] = checkIns(outline());
    expect(clearest(journal(outline()), mood!, others, '2026-07-15')).toMatchObject({ by: { name: 'Sun' }, with: 4, without: 2 });
    // And not the other way around.
    const degrees = others.find((c) => c.name === 'Daily high')!;
    expect(clearest(journal(outline()), degrees, others, '2026-07-15')).toBeNull();
    expect(clearest(journal(outline()), { ...degrees, id: 'mine' }, others, '2026-07-15')).not.toBeNull();
    expect(readDay(outline(), '2026-07-14').values).toEqual(new Map([['mood', 2], ['rain', 1], ['daily-high', 50]]));
  });

  it('finds places by their name, and takes nothing else for one', async () => {
    start();
    expect(await weather.places('spring')).toEqual([CHICAGO, { name: 'Singapore', latitude: 1.28, longitude: 103.85, timezone: 'Asia/Singapore' }]);
    expect(await weather.places('nowhere')).toEqual([]);
    expect(await weather.places(' s ')).toEqual([]);
    expect(asked.map((a) => a.get('name'))).toEqual(['spring', 'nowhere']);
    status = 500;
    await expect(weather.places('spring')).rejects.toThrow('Open-Meteo answered with error 500');
    for (const odd of ['Springfield', {}, { ...CHICAGO, name: ' ' }, { ...CHICAGO, latitude: '39' }, { ...CHICAGO, longitude: 200 }, { ...CHICAGO, timezone: 'Mars/Base' }, undefined]) {
      expect(() => weather.change(odd)).toThrow('Choose a place from the list');
    }
    expect(weather.settings.place).toBeNull();
  });
});
