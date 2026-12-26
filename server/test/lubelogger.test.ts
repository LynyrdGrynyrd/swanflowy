import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addTo, connectCar, insertTrees, moveTo, PRIVATE, remove, restore, ROOT, toTree, writeFillUp, type Draft, type FillUp, type Outline } from '@swanflowy/core';
import { makeBackup } from '../src/backups.ts';
import { Database } from '../src/db.ts';
import { Desk } from '../src/desk.ts';
import { readBody } from '../src/http.ts';
import { LubeLogger } from '../src/lubelogger.ts';
import { runTool, type Context } from '../src/tools.ts';
import { listen, shut } from './helpers.ts';

const KEYS: Record<string, 'edit' | 'view'> = { 'k-edit': 'edit', 'k-view': 'view' };
interface Rec { vehicleId: number; id: number; date: string; odometer: number; fuelConsumed: number; cost: number; isFillToFull: boolean; missedFuelUp: boolean; extraFields: { name: string; value: string }[] }

/** What LubeLogger 1.7.5 does with these requests, read in its source and tried with the program itself. */
class StandIn {
  records: Rec[] = [];
  vehicles = [{ id: 1, year: 2019, make: 'Example', model: 'Wagon' }, { id: 2, year: 2021, make: 'Sample', model: 'Truck' }];
  asked: string[] = [];
  /** It is down, its answer gets lost after it has added something, the car is not for this key, or it is something else. */
  mode: 'works' | 'down' | 'loses' | 'refuses' | 'other' | 'moved' = 'works';
  meanwhile = () => {};
  readonly server: Server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://x');
    this.asked.push(`${req.method} ${url.pathname}`);
    const says = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (this.mode === 'down') return res.destroy();
    if (this.mode === 'other') return res.writeHead(200).end('<html>A router</html>');
    if (this.mode === 'moved') return res.writeHead(301, { location: 'https://elsewhere.example/' }).end();
    const may = KEYS[String(req.headers['x-api-key'])];
    if (!may) return res.writeHead(401, { 'www-authenticate': 'Basic' }).end('<!DOCTYPE html>');
    expect(req.headers['culture-invariant']).toBeDefined();
    const vehicleId = Number(url.searchParams.get('vehicleId'));
    if (url.pathname === '/api/vehicles') return says(200, this.vehicles);
    if (url.pathname === '/api/vehicle/gasrecords/all') return says(200, this.records);
    if (may !== 'edit') return says(403, { success: false, message: 'Access Denied' });
    const body = JSON.parse((await readBody(req, 10_000)).toString()) as Partial<Rec>;
    if (['date', 'odometer', 'fuelConsumed', 'cost', 'isFillToFull', 'missedFuelUp'].some((f) => body[f as keyof Rec] === undefined)) return says(400, { success: false, message: 'Input object invalid' });
    if (this.mode === 'refuses') return says(200, { success: false, message: 'Access Denied' });
    this.records.push({ ...body, vehicleId, id: this.records.length + 1 } as Rec);
    this.meanwhile();
    if (this.mode === 'loses') return res.destroy();
    says(200, { success: true, message: 'Gas Record Added', additionalData: { recordId: this.records.length } });
  });
}

describe('fill-ups for LubeLogger', () => {
  let dir: string;
  let db: Database;
  let desk: Desk;
  let there: StandIn;
  let url: string;
  let lube: LubeLogger;
  let wagon: string;

  const one: FillUp = { day: '2026-12-24', odometer: 41_200, gallons: 11.347, cost: 38, isFull: true };
  const start = () => {
    lube = new LubeLogger(db, desk, { quiet: 30 });
    void lube.run();
  };
  const edit = (make: (o: Outline) => Draft[]) => desk.edit(make);
  const outline = () => desk.readFor({ journal: true });
  const noteOf = (id: string) => outline().get(id)!.note;
  const list = (name: string, vehicle?: number) => {
    let id = '';
    edit((o) => { const made = addTo(o, ROOT, [{ text: name, children: [] }]); id = made.ids[0]!; return made.drafts; });
    if (vehicle) edit((o) => connectCar(o, { id: vehicle, name }, url, id));
    return id;
  };
  const fillUp = (to: string, what: Partial<FillUp> = {}) => {
    let id = '';
    edit((o) => { const made = addTo(o, to, [{ text: writeFillUp({ ...one, ...what }), children: [] }]); id = made.ids[0]!; return made.drafts; });
    return id;
  };
  const settled = () => new Promise((r) => setTimeout(r, 200));
  /** As when the quarter of an hour is over. */
  const again = () => lube.change({ url });

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'swanflowy-'));
    db = new Database(dir);
    desk = new Desk(db);
    there = new StandIn();
    url = await listen(there.server);
    wagon = list('Wagon', 1);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    start();
  });
  afterEach(async () => {
    lube.stop();
    await shut(there.server);
    db.close();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('go there once, those from before it was set up too, and say so', async () => {
    const first = fillUp(wagon);
    const other = fillUp(list('Not connected'));
    await settled();
    expect(there.asked).toEqual([]);
    await lube.change({ url, key: 'k-edit' });
    await vi.waitFor(() => expect(noteOf(first)).toBe('In LubeLogger'));
    expect(there.records).toEqual([{
      vehicleId: 1, id: 1, date: '2026-12-24', odometer: 41_200, fuelConsumed: 11.347, cost: 38, isFillToFull: true, missedFuelUp: false, extraFields: [{ name: 'swanflowy', value: first }],
    }]);
    const [low, high] = [fillUp(wagon, { odometer: 41_900 }), fillUp(wagon, { odometer: 41_600, isFull: false })];
    await vi.waitFor(() => expect([noteOf(low), noteOf(high)]).toEqual(['In LubeLogger', 'In LubeLogger']));
    expect(there.records.map((r) => [r.odometer, r.isFillToFull])).toEqual([[41_200, true], [41_600, false], [41_900, true]]);
    // Words around it are nobody's business.
    edit((o) => addTo(o, wagon, [{ text: 'New tires', children: [] }]).drafts);
    const { length } = there.asked;
    await settled();
    expect([noteOf(other), there.asked.length]).toEqual(['', length]);
  });

  it('go there once when the answer got lost, also when they were changed since', async () => {
    await lube.change({ url, key: 'k-edit' });
    there.mode = 'loses';
    const id = fillUp(wagon);
    await vi.waitFor(() => expect(lube.settings.problem).toBe(`The server can’t reach ${new URL(url).host}`));
    expect([noteOf(id), there.records.length]).toEqual(['', 1]);
    there.mode = 'works';
    const { length } = there.asked;
    edit((o) => [{ t: 'text', id, f: 'text', base: o.get(id)!.text, v: writeFillUp({ ...one, day: '2026-12-23', odometer: 41_210, cost: 39 }) }]);
    const truck = list('Truck', 2);
    edit((o) => moveTo(o, [id], truck, null));
    await settled();
    expect(there.asked).toHaveLength(length); // it rests
    lube.stop();
    start(); // as after an update
    await again();
    await vi.waitFor(() => expect(noteOf(id)).toBe('In LubeLogger'));
    expect(there.records).toHaveLength(1);
    expect(lube.settings.problem).toBeUndefined();
  });

  it('don’t go again when they are edited, moved, copied, deleted or brought back afterwards', async () => {
    await lube.change({ url, key: 'k-edit' });
    const id = fillUp(wagon);
    edit((o) => [{ t: 'text', id, f: 'note', base: '', v: 'The cheap one' }]);
    await vi.waitFor(() => expect(noteOf(id)).toBe('The cheap one\nIn LubeLogger'));
    const truck = list('Truck', 2);
    edit((o) => [{ t: 'text', id, f: 'text', base: o.get(id)!.text, v: writeFillUp({ ...one, gallons: 12 }) }]);
    edit((o) => insertTrees(o, [toTree(o, id)], truck, null).drafts);
    edit((o) => moveTo(o, [id], truck, null));
    await settled();
    edit((o) => remove(o, [id]));
    edit((o) => restore(o, id));
    await settled();
    expect(there.records).toHaveLength(1);
  });

  it('that an agent wrote down can be undone when they are there, by the agent and by the owner', async () => {
    const ctx = { desk, agent: { id: 'a', name: 'Robo', access: 'write', journal: false } } as unknown as Context;
    await lube.change({ url, key: 'k-edit' });
    const goThere = async (odometer: number) => {
      const { change } = runTool('add', { text: writeFillUp({ ...one, odometer }), to: wagon }, ctx).data as { change: number };
      await vi.waitFor(() => expect(outline().children(wagon).map(noteOf)).toEqual(['In LubeLogger']));
      return change;
    };
    const first = await goThere(41_200);
    expect(runTool('undo', { changes: [first] }, ctx).data).toEqual({ undone: [first], not_undone: [] });
    const second = await goThere(41_300);
    expect(desk.undoRun({ agent: 'Robo', from: second, to: second })).toBe(1);
    expect(outline().children(wagon)).toEqual([]);
  });

  it('are the same one when two devices wrote it down, or when it was typed there already', async () => {
    there.records.push({ ...one, vehicleId: 1, id: 1, date: one.day, fuelConsumed: 11.3, isFillToFull: true, missedFuelUp: false, extraFields: [] });
    await lube.change({ url, key: 'k-edit' });
    const typed = fillUp(wagon);
    const phone = fillUp(wagon, { odometer: 41_500 });
    const tablet = fillUp(wagon, { odometer: 41_500, gallons: 11.35 });
    await vi.waitFor(() => expect([typed, phone, tablet].map(noteOf).sort()).toEqual(['In LubeLogger', 'Was in LubeLogger already', 'Was in LubeLogger already']));
    expect(noteOf(typed)).toBe('Was in LubeLogger already');
    expect(there.records.map((r) => r.odometer)).toEqual([41_200, 41_500]);
  });

  it('follow what happens to them while others are sent', async () => {
    const [a, b, c] = [41_100, 41_200, 41_300].map((odometer) => fillUp(wagon, { odometer })) as [string, string, string];
    const truck = list('Truck', 2);
    there.meanwhile = () => {
      there.meanwhile = () => {};
      edit((o) => remove(o, [a, b]));
      edit((o) => moveTo(o, [c], truck, null));
    };
    await lube.change({ url, key: 'k-edit' });
    await vi.waitFor(() => expect(noteOf(c)).toBe('In LubeLogger'));
    expect(there.records.map((r) => [r.vehicleId, r.odometer])).toEqual([[1, 41_100], [2, 41_300]]);
    // It went out just before it was deleted. When it comes back it is found there, and not sent again.
    expect(outline().get(a)).toMatchObject({ note: '', deleted: expect.any(Number) });
    edit((o) => restore(o, a));
    await vi.waitFor(() => expect(noteOf(a)).toBe('In LubeLogger'));
    expect(there.records).toHaveLength(2);
  });

  it('stay here as long as it does not take them, which it says with a 200 too', async () => {
    await lube.change({ url, key: 'k-edit' });
    there.mode = 'refuses';
    const id = fillUp(wagon);
    await vi.waitFor(() => expect(lube.settings.problem).toBe(`${new URL(url).host} answered: Access Denied`));
    expect(noteOf(id)).toBe('');
    there.mode = 'works';
    await again();
    await vi.waitFor(() => expect(noteOf(id)).toBe('In LubeLogger'));
  });

  it('stay here when they are on the private page, or when the car is gone there', async () => {
    edit((o) => addTo(o, PRIVATE, [{ text: 'Secret', note: `${url}/Vehicle/Index?vehicleId=1`, children: [{ text: writeFillUp(one), children: [] }] }]).drafts);
    await lube.change({ url, key: 'k-edit' });
    await settled();
    expect(there.records).toEqual([]);
    there.vehicles.shift();
    const gone = fillUp(wagon);
    const ok = fillUp(list('Truck', 2), { odometer: 50_000 });
    await vi.waitFor(() => expect(lube.settings.problem).toBe('There is no car any more that Wagon goes with. Choose another one'));
    expect([noteOf(gone), noteOf(ok), there.records.map((r) => r.vehicleId)]).toEqual(['', 'In LubeLogger', [2]]);
    expect(lube.settings.vehicles).toEqual([{ id: 2, name: '2021 Sample Truck' }]);
  });

  it('need an address and a key that work, and say what is wrong', async () => {
    const { host } = new URL(url);
    const refuses = (to: unknown, why: string) => expect(lube.change(to), why).rejects.toThrow(why);
    for (const odd of ['', 'car.home', 'ftp://car.home', 'http://me:pw@car.home', undefined]) await refuses({ url: odd, key: 'k-edit' }, 'The address has to start with https:// or http://');
    await refuses({ url, key: 'two words' }, 'That does not look like a key');
    await refuses({ url, key: 'wrong' }, `${host} does not accept the key`);
    await refuses({ url }, `${host} asks for a key`);
    await refuses({ url, key: 'k-view' }, 'This key may only look. Make one with the role Editor');
    there.mode = 'moved';
    await refuses({ url, key: 'k-edit' }, `${host} sends on to another address. Enter that one`);
    there.mode = 'other';
    await refuses({ url, key: 'k-edit' }, `${host} answers, but not like LubeLogger`);
    there.mode = 'down';
    await refuses({ url, key: 'k-edit' }, `The server can’t reach ${host}`);
    expect(lube.settings).toEqual({ url: '', hasKey: false, vehicles: [], problem: undefined });
    expect(there.records).toEqual([]);
  });

  it('keep the key in a file that only the server reads, out of the answers and the backups', async () => {
    await lube.change({ url: ` ${url}/Vehicle/Index?vehicleId=1 `, key: ' k-edit ' });
    const file = join(dir, 'lubelogger.json');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, 'utf8')).toContain('k-edit');
    expect(lube.settings).toEqual({ url, hasKey: true, vehicles: [{ id: 1, name: '2019 Example Wagon' }, { id: 2, name: '2021 Sample Truck' }], problem: undefined });
    expect(JSON.stringify(lube.settings)).not.toContain('k-edit');
    expect(readFileSync(makeBackup(db)!).includes('k-edit')).toBe(false);
    // It stays with this address, and goes to no other.
    expect(new LubeLogger(db, desk).settings).toEqual(lube.settings);
    await lube.change({ url });
    const other = new StandIn();
    const elsewhere = await listen(other.server);
    await expect(lube.change({ url: elsewhere })).rejects.toThrow('asks for a key');
    await shut(other.server);
    expect(lube.settings.url).toBe(url);
    await lube.change(null);
    expect([existsSync(file), lube.settings.url]).toEqual([false, '']);
    const id = fillUp(wagon);
    await settled();
    expect([noteOf(id), there.records.length]).toEqual(['', 0]);
  });
});
