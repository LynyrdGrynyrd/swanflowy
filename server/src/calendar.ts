import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DAY, isDay, newId, type Appointment, type Appointments, type CalendarList } from '@swanflowy/core';
import { HttpError } from './http.ts';
import { appointmentsIn, readCalendar, type Event } from './ical.ts';

/** Many years of meetings, with everybody who was invited, are a few megabytes. */
const MOST = 20 * 1024 * 1024;
const PATIENCE = 20_000;
/** After this long it is read again, once somebody asks. */
const OLD = 15 * 60_000;
/** The longest time to ask for. */
const MOST_DAYS = 400;

interface Source { id: string; name: string; url: string }

/** What is known of a calendar since the server started. */
interface Known {
  events: Event[];
  read: number | null;
  tried: number;
  problem?: string;
  /** What to ask with, so that it is only sent when it has changed. */
  marks: Record<string, string>;
  reading?: Promise<void>;
}
const nothing = (): Known => ({ events: [], read: null, tried: 0, marks: {} });

/** What went wrong, in words for the owner. Never with the address: that is a secret. */
class Problem extends Error {}

/**
 * The owner's calendars, only to look at. Whoever has the address of one sees all of it, so these stay on the server: in a
 * file of their own, which is not part of the backups. Agents get to know nothing of this.
 */
export class Calendars {
  readonly #file: string;
  #sources: Source[] = [];
  readonly #known = new Map<string, Known>();

  constructor(dir: string) {
    this.#file = join(dir, 'calendars.json');
    try {
      this.#sources = JSON.parse(readFileSync(this.#file, 'utf8')) as Source[];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`Could not read ${this.#file}; add the calendars again.`);
    }
  }

  get list(): CalendarList {
    return this.#sources.map(({ id, name, url }) => {
      const { read = null, problem } = this.#known.get(id) ?? {};
      return { id, name, host: new URL(url).host, read, problem };
    });
  }

  /** Adds one, once it could be read, or takes one away. */
  async change(to: Record<string, unknown>): Promise<CalendarList> {
    if (to.remove !== undefined) {
      this.#known.delete(String(to.remove));
      return this.#keep(this.#sources.filter((s) => s.id !== to.remove));
    }
    const url = URL.parse(String(to.address ?? '').trim().replace(/^webcals?:/i, 'https:'));
    if (!url || !/^https?:$/.test(url.protocol) || url.username) throw new HttpError(400, 'The address has to start with https://, http:// or webcal://, and have no password in front');
    const source = { id: newId(6), name: String(to.name ?? '').trim().slice(0, 60) || url.host, url: url.href };
    const known = nothing();
    await read(source, known);
    if (known.problem) throw new HttpError(424, known.problem);
    // Only now: it may have been added twice while this one was read.
    if (this.#sources.some((s) => s.url === source.url)) throw new HttpError(409, 'That calendar is there already');
    this.#known.set(source.id, known);
    return this.#keep([...this.#sources, source]);
  }

  #keep(sources: Source[]): CalendarList {
    if (!sources.length) rmSync(this.#file, { force: true });
    else {
      const fresh = `${this.#file}.new`;
      rmSync(fresh, { force: true });
      writeFileSync(fresh, JSON.stringify(sources), { mode: 0o600 });
      renameSync(fresh, this.#file);
    }
    this.#sources = sources;
    return this.list;
  }

  async appointments(from: string, to: string): Promise<Appointments> {
    if (!isDay(from) || !isDay(to) || !(Date.parse(to) - Date.parse(from) <= MOST_DAYS * DAY)) throw new HttpError(400, 'Say from which day to which');
    const all = this.#sources.map((source) => {
      const known = this.#known.get(source.id) ?? nothing();
      this.#known.set(source.id, known);
      return { source, known };
    });
    await Promise.all(all.map(({ source, known }) => (Date.now() - known.tried > OLD ? (known.reading ??= read(source, known).finally(() => delete known.reading)) : known.reading)));
    const found = new Map<string, Appointment>();
    for (const { source, known } of all) {
      try {
        // An invitation is in the calendars of everybody who is invited.
        for (const a of appointmentsIn(known.events, from, to)) found.set(`${a.start} ${a.end} ${a.title}`, { calendar: source.id, ...a });
      } catch (error) {
        known.problem = (error as Error).message;
      }
    }
    return { calendars: this.list, appointments: [...found.values()] };
  }
}

/** Reads a calendar, if it has changed. When that does not work, what was known of it still counts. */
async function read({ url }: Source, known: Known): Promise<void> {
  const { host } = new URL(url);
  known.tried = Date.now();
  try {
    const response = await fetch(url, { headers: known.marks, signal: AbortSignal.timeout(PATIENCE) }).catch(() => null);
    if (!response) throw new Problem(`The server can’t reach ${host}`);
    if (response.status !== 304) {
      if (!response.ok) {
        response.body?.cancel().catch(() => {});
        const isGone = [401, 403, 404, 410].includes(response.status);
        throw new Problem(isGone ? `${host} has no calendar at this address, or not any more` : `${host} answered with error ${response.status}`);
      }
      known.events = eventsIn(await bodyOf(response), url);
      const [tag, changed] = [response.headers.get('etag'), response.headers.get('last-modified')];
      known.marks = { ...(tag ? { 'if-none-match': tag } : {}), ...(changed ? { 'if-modified-since': changed } : {}) };
    }
    known.read = Date.now();
    delete known.problem;
  } catch (error) {
    known.problem = error instanceof Problem ? error.message : `The answer from ${host} broke off`;
    console.error(`Could not read a calendar: ${known.problem}`);
  }
}

async function bodyOf(response: Response): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body ?? []) {
    parts.push(part);
    size += part.length;
    if (size > MOST) throw new Problem(`This calendar is larger than ${MOST / 1024 / 1024} MB`);
  }
  return Buffer.concat(parts);
}

function eventsIn(file: Buffer, url: string): Event[] {
  try {
    // Google's address of a calendar has the mail address of its owner in it, which tells what they have declined.
    return readCalendar(file, url.replace('%40', '@').match(/[\w.+-]+@[\w.-]+/)?.[0]);
  } catch {
    throw new Problem('There is something at that address, but not a calendar that can be read');
  }
}
