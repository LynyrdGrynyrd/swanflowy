import {
  addDays, blankNode, CHECK_INS, checkIns, DAY, fold, formatDate, isDay, JOURNAL, newId, newKey, noteOf, openList, ordersAt, parseDate, readDay, tagOf, valuesOf, WEATHER,
  type CheckIn, type Draft, type Outline, type Place, type WeatherSettings,
} from '@swanflowy/core';
import type { Database } from './db.ts';
import type { Desk } from './desk.ts';
import { HttpError, isObject, type Json } from './http.ts';

const FORECAST = 'https://api.open-meteo.com/v1/forecast';
const PLACES = 'https://geocoding-api.open-meteo.com/v1/search';
/** So many days back it answers for. */
const MOST = 92;
const PATIENCE = 15_000;
/** While somebody writes, nothing is added: only when nothing has changed for this long. */
const QUIET = 5000;
/** So often it looks whether a day is over, and after so long a service that did not work is asked again. */
const LATER = 60 * 60_000;

const WORDS = ['Sun', 'Clouds', 'Fog', 'Rain', 'Snow', 'Storm'] as const;
type Word = (typeof WORDS)[number];
const HIGH = 'Daily high';
/** What it checks in. Nothing of this is in the outline until there is a day that has it. */
const ALL = [...WORDS.map((name) => ({ name, kind: 'yes', unit: '' }) as const), { name: HIGH, kind: 'number', unit: '°F' } as const];

export interface WeatherOptions { quiet?: number; forecast?: string; places?: string }

/** In the database, so also in its backups: what was done has to go together with the days. */
interface Kept {
  place: Place | null;
  /** The days that had their turn. What the owner takes out of one of these stays out. */
  done: string[];
  /** The bullets that it made, by what they are for. One that is gone is one that the owner does not want. */
  made: Record<string, string>;
}

/**
 * Checks in the weather on the days of the journal that have something, when they are over: one word, and the highest temperature.
 * It is that of one place, which the owner has chosen. Nobody else hears more than that place, and how many days back.
 */
export class Weather {
  readonly #db: Database;
  readonly #desk: Desk;
  readonly #quiet: number;
  readonly #forecast: string;
  readonly #places: string;
  readonly #stop = new AbortController();
  #kept: Kept;
  /** The last change it knows of. */
  #seen = 0;
  /** What went wrong the last time, and until when the service is left alone. */
  #problem: string | undefined;
  #rest = 0;

  constructor(db: Database, desk: Desk, { quiet = QUIET, forecast = FORECAST, places = PLACES }: WeatherOptions = {}) {
    this.#db = db;
    this.#desk = desk;
    this.#quiet = quiet;
    this.#forecast = forecast;
    this.#places = places;
    this.#kept = { place: null, done: [], made: {}, ...(JSON.parse(db.meta('weather') ?? '{}') as Partial<Kept>) };
  }

  get settings(): WeatherSettings {
    return { place: this.#kept.place?.name ?? null, problem: this.#problem };
  }

  /** Another place, or none with null. */
  change(to: unknown): void {
    const place = to === null ? null : readPlace(to);
    // Who turns it on again wants all of it.
    this.#keep({ place, ...(this.#kept.place ? {} : { made: {} }) });
    this.#seen = -1;
    this.#rest = 0;
    this.#problem = undefined;
    this.#db.wake();
  }

  #keep(to: Partial<Kept>): void {
    this.#kept = { ...this.#kept, ...to };
    this.#db.setMeta('weather', JSON.stringify(this.#kept));
  }

  async run(): Promise<void> {
    const { signal } = this.#stop;
    while (!signal.aborted) {
      await this.#db.settled(this.#seen, LATER, this.#quiet, signal);
      if (signal.aborted) return;
      this.#seen = this.#db.latest;
      const { place } = this.#kept;
      if (!place || Date.now() < this.#rest) continue;
      try {
        await this.#fillIn(place, signal);
      } catch (error) {
        if (signal.aborted || this.#kept.place !== place) continue;
        this.#problem = (error as Error).message;
        this.#rest = Date.now() + LATER;
        console.error('Could not look up the weather:', this.#problem);
      }
    }
  }

  stop(): void {
    this.#stop.abort();
  }

  async #fillIn(place: Place, signal: AbortSignal): Promise<void> {
    const today = todayIn(place.timezone);
    const first = formatDate(addDays(parseDate(today), -MOST));
    const o = this.#desk.readFor({ journal: true });
    const days = o.children(JOURNAL).filter((day) => isDay(day) && day >= first && day < today && !this.#kept.done.includes(day) && hasSomething(o, day)).sort();
    if (!days.length) return;
    const known = readForecast(await ask(this.#forecast, {
      latitude: place.latitude, longitude: place.longitude, timezone: place.timezone, temperature_unit: 'fahrenheit', daily: DAILY.join(),
      past_days: Math.round((parseDate(today).getTime() - parseDate(days[0]!).getTime()) / DAY), forecast_days: 1,
    }, signal));
    // Another place was chosen meanwhile, and has its turn next.
    if (signal.aborted || this.#kept.place !== place) return;
    this.#problem = undefined;
    // It does not know them yet. They would be asked for again with every edit.
    if (!days.every((day) => known.has(day))) this.#rest = Date.now() + LATER;
    // An edit would bring back a day that was deleted meanwhile.
    const now = this.#desk.readFor({ journal: true });
    const answered = days.filter((day) => known.has(day) && !now.isDeleted(day));
    const made = { ...this.#kept.made };
    this.#desk.edit((o) => checkInAll(o, new Map(answered.map((day) => [day, known.get(day)!])), made));
    this.#keep({ made, done: [...this.#kept.done.filter((day) => day >= first), ...answered] });
  }

  /** The places with this name. */
  async places(name: string): Promise<Place[]> {
    if (name.trim().length < 2) return [];
    const { results } = await ask(this.#places, { name: name.trim().slice(0, 100), count: 6, language: 'en', format: 'json' }, this.#stop.signal)
      .catch((error: unknown) => { throw new HttpError(424, (error as Error).message); });
    return (Array.isArray(results) ? results : []).filter(isObject).map(({ name, admin1, country, latitude, longitude, timezone }) =>
      ({ name: [...new Set([name, admin1, country])].filter(Boolean).join(', '), latitude, longitude, timezone }) as Place);
  }
}

/** The day that it is there. */
const todayIn = (timeZone: string) => new Date().toLocaleDateString('sv-SE', { timeZone });

function hasSomething(o: Outline, day: string): boolean {
  const { values, written } = readDay(o, day);
  return values.size > 0 || written.length > 0;
}

/** The edits for these days, with what can be checked in where that is not there yet; `made` gets the bullets for it. */
function checkInAll(o: Outline, days: Map<string, Conditions>, made: Record<string, string>): Draft[] {
  const drafts: Draft[] = [];
  const there = checkIns(o);
  const known = new Map(ALL.map(({ name, kind, unit }) => {
    // One of the owner with this name serves as well.
    const it = there.find((c) => c.id === made[name]) ?? there.find((c) => c.kind === kind && fold(c.name) === fold(name));
    return [name as string, it ?? { id: '', key: newKey(o, name), name, kind, unit, question: '', goal: null } satisfies CheckIn];
  }));
  const keys = [...known.values()].map((c) => c.key);
  const wanted = (name: string) => {
    const c = known.get(name)!;
    if (c.id) return c;
    if (made[name]) return null;
    c.id = made[name] = WEATHER + newId(8);
    return c;
  };
  for (const [day, { word, high }] of days) {
    const node = o.get(day)!;
    // Whatever the owner typed about the weather is all of it.
    if (keys.some((key) => valuesOf(node).has(key))) continue;
    // Below zero can't be written in a way that every version reads, and zero would be wrong.
    const checked = [wanted(word), high >= 0 ? wanted(HIGH) : null].flatMap((c) => (c ? [tagOf(c, c.kind === 'yes' ? 1 : high)] : []));
    if (checked.length) drafts.push({ t: 'text', id: day, f: 'note', base: node.note, v: [node.note, ...checked].filter(Boolean).join(' ') });
  }
  const fresh = [...known.values()].filter((c) => c.id && !there.includes(c));
  if (!fresh.length) return drafts;
  const orders = ordersAt(o, CHECK_INS, o.children(CHECK_INS).at(-1) ?? null, fresh.length);
  return [...openList(o, CHECK_INS), ...fresh.map((c, i): Draft => ({ t: 'create', id: c.id, node: blankNode(c.id, CHECK_INS, orders[i]!, { text: c.name, note: noteOf(c) }) })), ...drafts];
}

// ---- what the service says -----------------------------------------------------------

interface Conditions { word: Word; high: number }

const DAILY = ['weather_code', 'temperature_2m_max', 'precipitation_sum', 'snowfall_sum', 'sunshine_duration', 'daylight_duration'] as const;

/** The weather of each day that all is known of. */
export function readForecast({ daily }: Json): Map<string, Conditions> {
  const list = (name: string) => (isObject(daily) && Array.isArray(daily[name]) ? (daily[name] as unknown[]) : []);
  const values = DAILY.map(list);
  return new Map(list('time').flatMap((day, i) => {
    const numbers = values.map((v) => v[i]);
    if (typeof day !== 'string' || !numbers.every((n) => typeof n === 'number')) return [];
    const [code, high, rain, snow, sun, daylight] = numbers as [number, number, number, number, number, number];
    return [[day, { word: wordFor(code, rain, snow, sun / daylight), high: Math.round(high) }] as const];
  }));
}

/**
 * What a day was like in one word. The code is that of its worst hour, so by itself it would call nearly every day a gray or a wet one.
 * Rain is in millimeters and snow in centimeters; `sun` is for how much of the day it was out.
 */
export function wordFor(code: number, rain: number, snow: number, sun: number): Word {
  if (code >= 95) return 'Storm';
  if (snow >= 1) return 'Snow';
  if (rain >= 1) return 'Rain';
  if (sun >= 0.5) return 'Sun';
  return code === 45 || code === 48 ? 'Fog' : 'Clouds';
}

async function ask(address: string, about: Record<string, string | number>, signal: AbortSignal): Promise<Json> {
  const url = `${address}?${new URLSearchParams(Object.entries(about).map(([k, v]) => [k, String(v)]))}`;
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(PATIENCE)]) }).catch(() => null);
  if (!response) throw new Error('The server can’t reach Open-Meteo');
  const answer: unknown = await response.json().catch(() => null);
  if (response.ok && isObject(answer)) return answer;
  if (response.status === 429) throw new Error('Open-Meteo had too many questions for now');
  throw new Error(`Open-Meteo answered with error ${response.status}`);
}

function readPlace(to: unknown): Place {
  const { name, latitude, longitude, timezone } = isObject(to) ? to : {};
  const within = (n: unknown, most: number) => typeof n === 'number' && Math.abs(n) <= most;
  try {
    todayIn(String(timezone));
    if (typeof name === 'string' && name.trim() && within(latitude, 90) && within(longitude, 180)) return { name: name.trim().slice(0, 200), latitude, longitude, timezone } as Place;
  } catch { /* There is no such time zone. */ }
  throw new HttpError(400, 'Choose a place from the list');
}
