import { describe, expect, it } from 'vitest';
import { addTo, cars, connectCar, contradicts, isCar, isHandedOn, insideNamed, mirror, Outline, readFillUp, remove, ROOT, vehicleOf, writeFillUp, type FillUp } from '../src/index.ts';

const one: FillUp = { day: '2026-12-24', odometer: 41_200, gallons: 11.3, cost: 38, isFull: true };
const URL = 'http://car.home:8080';

function garage() {
  const o = new Outline();
  const list = (name: string, ...fillUps: Partial<FillUp>[]) => {
    const { drafts, ids } = addTo(o, ROOT, [{ text: name, children: fillUps.map((f) => ({ text: writeFillUp({ ...one, ...f }), children: [] })) }]);
    o.run(drafts);
    return ids[0]!;
  };
  return { o, list };
}

describe('a fill-up', () => {
  it('is a line that a person can read, and every device', () => {
    expect(writeFillUp(one)).toBe('41,200 mi · 11.3 gal · $38.00 · Dec 24, 2026');
    expect(writeFillUp({ day: '2027-01-05', odometer: 980, gallons: 9.847, cost: 1031.5, isFull: false })).toBe('980 mi · 9.847 gal · $1031.50 · not full · Jan 5, 2027');
    for (const f of [one, { ...one, odometer: 123_456_789, gallons: 0.5, cost: 0.99, isFull: false, day: '2028-02-29' }]) expect(readFillUp(writeFillUp(f))).toEqual(f);
    // Somebody may have changed it by hand.
    expect(readFillUp(' 41200 mi · 11 gal · $1,038 · Dec 4, 2026 ')).toEqual({ ...one, gallons: 11, cost: 1038, day: '2026-12-04' });
  });
  it('is nothing else that has numbers in it', () => {
    for (const text of ['', '41,200 mi', '41,200 mi · 11.3 gal · $38.00', 'at 41,200 mi · 11.3 gal · $38.00 · Dec 24, 2026', '41,200 mi · 11.3 gal · $38.00 · Feb 30, 2026', '41,200 km · 11.3 l · $38.00 · Dec 24, 2026', '41,200 mi · x gal · $38.00 · Dec 24, 2026']) {
      expect(readFillUp(text), text).toBeNull();
    }
  });
});

describe('cars', () => {
  it('are the lists with fill-ups in them, the one of last time first', () => {
    const { o, list } = garage();
    list('Groceries');
    const old = list('Truck', { day: '2026-11-02' });
    const wagon = list('Wagon #blue', { day: '2026-12-01', odometer: 40_900 }, { day: '2026-12-24' }, { day: '2026-12-24', odometer: 41_300 });
    const gone = list('Sold', {});
    o.run(remove(o, [gone]));
    o.run(addTo(o, ROOT, [{ text: writeFillUp(one), children: [] }]).drafts); // of no car
    o.run(mirror(o, o.children(wagon)[0]!, old, null).drafts);
    expect(cars(o).map(({ id, name, fillUps }) => [id, name, fillUps.map((f) => f.odometer)])).toEqual([[wagon, 'Wagon #blue', [41_300, 41_200, 40_900]], [old, 'Truck', [41_200]]]);
    expect([wagon, old, o.children(ROOT)[0]!].map((id) => isCar(o, id))).toEqual([true, true, false]);
  });
  it('have an odometer that only goes up', () => {
    const { o, list } = garage();
    list('Wagon', { day: '2026-12-01', odometer: 40_900 }, { day: '2026-12-20', odometer: 41_200 });
    const [car] = cars(o);
    const odd = (day: string, odometer: number) => contradicts(car!, { day, odometer })?.odometer;
    expect(odd('2026-12-24', 41_199)).toBe(41_200);
    expect(odd('2026-12-20', 41_100)).toBe(41_200);
    expect(odd('2026-12-24', 41_201)).toBeUndefined();
    // One that was forgotten, and is written down later.
    expect(odd('2026-12-10', 41_000)).toBeUndefined();
    expect(odd('2026-12-10', 41_300)).toBe(41_200);
  });
  it('go with one car in LubeLogger, by a link in the note', () => {
    const { o, list } = garage();
    const [wagon, truck] = [list('Wagon', {}), list('Truck')];
    const noteOf = (id: string) => o.get(id)!.note;
    o.run([{ t: 'text', id: truck, f: 'note', base: '', v: 'Oil: 5W-30' }]);
    o.run(connectCar(o, { id: 3, name: '2019 Example [Wagon]' }, URL, truck));
    expect(noteOf(truck)).toBe(`Oil: 5W-30\n[2019 Example Wagon](${URL}/Vehicle/Index?vehicleId=3)`);
    expect(cars(o).map((c) => [c.name, c.vehicle])).toEqual([['Wagon', null], ['Truck', 3]]);
    // To another list, and of that one to another car.
    o.run(connectCar(o, { id: 3, name: 'Wagon' }, URL, wagon));
    expect([vehicleOf(o.get(wagon)!), noteOf(truck)]).toEqual([3, 'Oil: 5W-30']);
    o.run(connectCar(o, { id: 4, name: 'Other' }, URL, wagon));
    expect(noteOf(wagon)).toBe(`[Other](${URL}/Vehicle/Index?vehicleId=4)`);
    expect(connectCar(o, { id: 4, name: 'Other' }, URL, wagon)).toEqual([]);
    o.run(connectCar(o, { id: 4, name: 'Other' }, URL, null));
    expect(noteOf(wagon)).toBe('');
    // As it is copied from the browser, or not a link to a car at all.
    for (const [note, id] of [['https://x.org/car/Vehicle/Index?vehicleId=12&tab=gas', 12], ['https://x.org/Vehicle?tab=gas&vehicleId=7', 7], ['https://x.org/Vehicle/Index?vehicleId=0', null], ['https://x.org/?vehicleId=7', null]] as const) {
      expect(vehicleOf({ note }), note).toBe(id);
    }
  });
  it('are found on Home by their name', () => {
    const { o, list } = garage();
    const wagon = list('**Wagon**');
    const cafe = list('Café:');
    const cars = list('Cars');
    const { drafts, ids: [truck] } = addTo(o, cars, [{ text: 'Truck', children: [] }]);
    o.run(drafts);
    expect(['wagon', 'cafe', 'Truck'].map((name) => insideNamed(o, ROOT, name))).toEqual([wagon, cafe, undefined]);
    o.run(mirror(o, truck!, ROOT, null).drafts);
    expect(insideNamed(o, ROOT, 'Truck')).toBe(truck);
  });
});

it('a fill-up says itself that it was handed on', () => {
  expect(['In LubeLogger', 'Cheap\nIn LubeLogger', ' Was in LubeLogger already '].map((note) => isHandedOn({ note }))).toEqual([true, true, true]);
  expect(['', 'Look it up in LubeLogger', 'Not in LubeLogger'].map((note) => isHandedOn({ note }))).toEqual([false, false, false]);
});
