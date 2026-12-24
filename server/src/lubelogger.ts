import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cars, HANDED_ON, isHandedOn, WAS_THERE, type Car, type FillUp, type LubeLoggerSettings } from '@swanflowy/core';
import type { Database } from './db.ts';
import type { Desk } from './desk.ts';
import { HttpError, isObject } from './http.ts';

/** A fill-up may still be changed or taken back: it goes out when nothing has changed for this long. */
const QUIET = 5000;
const PATIENCE = 20_000;
/** After this long, it is tried again. */
const LATER = 15 * 60_000;
/** What a fill-up has in LubeLogger to say which bullet it is. Its pages don't show it. */
const MARK = 'swanflowy';

export interface LubeLoggerOptions { quiet?: number }

interface Kept {
  url: string;
  key: string;
  /** The cars there, as it last told. */
  vehicles: { id: number; name: string }[];
}

/**
 * Hands fill-ups on to the owner's LubeLogger, those in lists that go with a car there. Each one once: LubeLogger is asked
 * what it has first, in case an answer got lost, and the bullet then says that it is there. What happens to the bullet after
 * that changes nothing. The key is in a file of its own, so that it is not part of the backups.
 */
export class LubeLogger {
  readonly #db: Database;
  readonly #desk: Desk;
  readonly #quiet: number;
  readonly #file: string;
  readonly #stop = new AbortController();
  #kept: Kept | null = null;
  /** The last change it knows of. */
  #seen = 0;
  /** What went wrong the last time, and until when nothing is sent. */
  #problem: string | undefined;
  #rest = 0;

  constructor(db: Database, desk: Desk, { quiet = QUIET }: LubeLoggerOptions = {}) {
    this.#db = db;
    this.#desk = desk;
    this.#quiet = quiet;
    this.#file = join(db.dir, 'lubelogger.json');
    try {
      this.#kept = JSON.parse(readFileSync(this.#file, 'utf8')) as Kept;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`Could not read ${this.#file}; set up LubeLogger again.`, error);
    }
  }

  /** Never includes the key. */
  get settings(): LubeLoggerSettings {
    const { url = '', key = '', vehicles = [] } = this.#kept ?? {};
    return { url, hasKey: key !== '', vehicles, problem: this.#problem };
  }

  /** Another address or key, which is only kept when it works; nothing any more with null. */
  async change(to: unknown): Promise<void> {
    if (to === null) {
      this.#keep(null);
    } else {
      const { url: typed, key: given } = isObject(to) ? to : {};
      const at = URL.parse(String(typed ?? '').trim());
      if (!at || !/^https?:$/.test(at.protocol) || at.username) throw new HttpError(400, 'The address has to start with https:// or http://');
      // It may be copied from one of its pages.
      const url = (at.origin + at.pathname).replace(/\/(Home|Vehicle|Login|api)(\/.*)?$/i, '').replace(/\/+$/, '');
      // A key is only ever sent to the address it was entered for.
      const old = this.#kept && new URL(this.#kept.url).origin === at.origin ? this.#kept.key : '';
      const key = typeof given === 'string' ? given.trim() : old;
      if (!/^[\x21-\x7e]{0,200}$/.test(key)) throw new HttpError(400, 'That does not look like a key');
      const signal = this.#stop.signal;
      try {
        const vehicles = await vehiclesOf({ url, key }, signal);
        // A fill-up without anything in it is refused, but first of all for a key that may only look.
        if (vehicles[0]) await ask({ url, key }, `/api/vehicle/gasrecords/add?vehicleId=${vehicles[0].id}`, signal, {});
        this.#keep({ url, key, vehicles });
      } catch (error) {
        throw new HttpError(424, (error as Error).message);
      }
    }
    this.#seen = -1;
    this.#rest = 0;
    this.#problem = undefined;
    this.#db.wake();
  }

  #keep(to: Kept | null): void {
    if (!to) {
      rmSync(this.#file, { force: true });
    } else {
      const fresh = `${this.#file}.new`;
      rmSync(fresh, { force: true });
      writeFileSync(fresh, JSON.stringify(to), { mode: 0o600 });
      renameSync(fresh, this.#file);
    }
    this.#kept = to;
  }

  async run(): Promise<void> {
    const { signal } = this.#stop;
    while (!signal.aborted) {
      await this.#db.waitForChange(this.#seen, LATER, signal);
      while (!signal.aborted && await this.#db.waitForChange(this.#db.latest, this.#quiet, signal));
      if (signal.aborted) return;
      this.#seen = this.#db.latest;
      const kept = this.#kept;
      if (!kept || Date.now() < this.#rest) continue;
      try {
        await this.#handOn(kept, signal);
        if (this.#kept === kept) this.#problem = undefined;
      } catch (error) {
        if (signal.aborted || this.#kept !== kept) continue;
        this.#problem = (error as Error).message;
        this.#rest = Date.now() + LATER;
        console.error('Could not hand on a fill-up:', this.#problem);
      }
    }
  }

  stop(): void {
    this.#stop.abort();
  }

  /** The fill-ups that have to go, the first one first. Those in what agents don't see stay here. */
  #waiting(): { fillUp: Car['fillUps'][number]; vehicle: number; name: string }[] {
    return cars(this.#desk.readFor({ journal: false }))
      .flatMap(({ vehicle, name, fillUps }) => (vehicle ? fillUps.filter(({ node }) => !isHandedOn(node)).map((fillUp) => ({ fillUp, vehicle, name })) : []))
      .sort((a, b) => a.fillUp.odometer - b.fillUp.odometer);
  }

  async #handOn(kept: Kept, signal: AbortSignal): Promise<void> {
    const waiting = this.#waiting();
    if (!waiting.length) return;
    // It takes a fill-up for a car that it does not have, too, and then nobody ever sees it.
    const vehicles = await vehiclesOf(kept, signal);
    if (this.#kept === kept) this.#keep(Object.assign(kept, { vehicles }));
    // All that are there, of every car: one of which the answer got lost may have another day or car here by now.
    const there = await ask(kept, '/api/vehicle/gasrecords/all', signal);
    if (!Array.isArray(there)) throw new Error(notUnderstood(kept));
    const records = there.filter(isObject) as unknown as Rec[];
    let missing = '';
    for (const { fillUp: { node: { id } } } of waiting) {
      // It may have been changed, moved or deleted while another one was sent.
      const it = this.#waiting().find((w) => w.fillUp.node.id === id);
      if (!it || signal.aborted || this.#kept !== kept) continue;
      const { fillUp, vehicle, name } = it;
      if (!vehicles.some((v) => v.id === vehicle)) {
        missing = name;
        continue;
      }
      if (records.some((r) => r.extraFields?.some((f) => f.name === MARK && f.value === id))) this.#mark(id, HANDED_ON);
      // At one place on the odometer, a car is filled up once: it was typed there too, or noted on two devices.
      else if (records.some((r) => r.vehicleId === vehicle && r.date === fillUp.day && r.odometer === fillUp.odometer)) this.#mark(id, WAS_THERE);
      else {
        const record = recordOf(fillUp);
        await ask(kept, `/api/vehicle/gasrecords/add?vehicleId=${vehicle}`, signal, record);
        records.push({ ...record, vehicleId: vehicle });
        this.#mark(id, HANDED_ON);
      }
    }
    if (missing) throw new Error(`There is no car any more that ${missing} goes with. Choose another one`);
  }

  #mark(id: string, line: string): void {
    this.#desk.edit((o) => {
      // An edit would bring back one that was deleted meanwhile. When the owner does, LubeLogger is asked about it again.
      if (o.isDeleted(id)) return [];
      const { note } = o.get(id)!;
      return [{ t: 'text', id, f: 'note', base: note, v: [note, line].filter(Boolean).join('\n') }];
    });
  }
}

// ---- its API, as in version 1.7 ---------------------------------------------------------

interface Rec {
  vehicleId: number;
  /** "2026-12-24" */
  date: string;
  odometer: number;
  extraFields?: { name: string; value: string }[] | null;
}

/** As numbers: in text, "11.3" would be 113 to one that is in German. */
const recordOf = ({ day, odometer, gallons, cost, isFull, node }: FillUp & { node: { id: string } }) =>
  ({ date: day, odometer, fuelConsumed: gallons, cost, isFillToFull: isFull, missedFuelUp: false, extraFields: [{ name: MARK, value: node.id }] });

async function vehiclesOf(service: Pick<Kept, 'url' | 'key'>, signal: AbortSignal): Promise<Kept['vehicles']> {
  const answer = await ask(service, '/api/vehicles', signal);
  if (!Array.isArray(answer)) throw new Error(notUnderstood(service));
  return answer.filter(isObject).map(({ id, year, make, model }) => ({ id: Number(id), name: [year, make, model].filter(Boolean).join(' ') }));
}

const notUnderstood = ({ url }: Pick<Kept, 'url'>) => `${new URL(url).host} answers, but not like LubeLogger`;

/** With an empty body nothing is added, and it only says whether it would have been allowed. */
async function ask({ url, key }: Pick<Kept, 'url' | 'key'>, path: string, signal: AbortSignal, body?: Record<string, unknown>): Promise<unknown> {
  const { host } = new URL(url);
  // Its numbers and dates are the same in every language then.
  const headers = { 'culture-invariant': 'true', ...(key ? { 'x-api-key': key } : {}), ...(body ? { 'content-type': 'application/json' } : {}) };
  const response = await fetch(url + path, {
    method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body), redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(PATIENCE)]),
  }).catch(() => null);
  if (!response) throw new Error(`The server can’t reach ${host}`);
  const answer: unknown = await response.json().catch(() => null);
  const { status } = response;
  // It also says no with a 200, as for a car that this key is not for.
  const isRefused = isObject(answer) && answer.success === false;
  if (response.ok && answer !== null && !isRefused) return answer;
  if (body && !Object.keys(body).length && status === 400) return answer;
  if (status === 401) throw new Error(key ? `${host} does not accept the key` : `${host} asks for a key`);
  if (status === 403) throw new Error('This key may only look. Make one with the role Editor');
  if (status >= 300 && status < 400) throw new Error(`${host} sends on to another address. Enter that one`);
  if ((response.ok && !isRefused) || status === 404) throw new Error(notUnderstood({ url }));
  const reason = isObject(answer) && typeof answer.message === 'string' ? `: ${answer.message.slice(0, 200)}` : ` with error ${status}`;
  throw new Error(`${host} answered${reason}`);
}
