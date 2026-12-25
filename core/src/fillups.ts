import { isDay } from './dates.ts';
import type { Outline } from './outline.ts';
import { fold } from './search.ts';
import { titleOf } from './text.ts';
import { ROOT, type Draft, type Node } from './types.ts';

/**
 * A fill-up is an ordinary bullet in the list of its car: "41,200 mi · 11.3 gal · $38.00 · Dec 24, 2026". A list is that of a
 * car when it has one of these, or when its note has a link to the page of a car in LubeLogger. Then it goes with that car.
 */
export interface FillUp {
  /** "2026-12-24" */
  day: string;
  odometer: number;
  gallons: number;
  cost: number;
  isFull: boolean;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FILL_UP = new RegExp(String.raw`^([\d,]{1,11}) mi · (\d{1,4}(?:\.\d+)?) gal · \$([\d,]{1,7}(?:\.\d+)?)( · not full)? · (${MONTHS.join('|')}) (\d{1,2}), (\d{4})$`);

/** The same on every device, whatever its language, so that every device can read it. */
export const writeFillUp = ({ day, odometer, gallons, cost, isFull }: FillUp) =>
  `${odometer.toLocaleString('en-US')} mi · ${gallons} gal · $${cost.toFixed(2)}${isFull ? '' : ' · not full'} · ${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}, ${day.slice(0, 4)}`;

/** Null for any other text. */
export function readFillUp(text: string): FillUp | null {
  const [all, odometer, gallons, cost, partly, month, date, year] = text.trim().match(FILL_UP) ?? [];
  if (!all) return null;
  const number = (s: string) => Number(s.replaceAll(',', ''));
  const day = `${year}-${String(MONTHS.indexOf(month!) + 1).padStart(2, '0')}-${date!.padStart(2, '0')}`;
  return isDay(day) ? { day, odometer: number(odometer!), gallons: Number(gallons), cost: number(cost!), isFull: !partly } : null;
}

export interface Car {
  /** Its list. */
  id: string;
  name: string;
  /** Its number in LubeLogger. */
  vehicle: number | null;
  /** The last one first. */
  fillUps: (FillUp & { node: Node })[];
}

const VEHICLE = /\/Vehicle(?:\/Index)?\/?\?(?:[^\s)]*&)?vehicleId=(\d{1,9})(?!\d)/i;
/** The car in LubeLogger that a list has a link to. The server may know it by another address than the browser does. */
export const vehicleOf = ({ note }: Pick<Node, 'note'>): number | null => Number(note.match(VEHICLE)?.[1] ?? 0) || null;

/** The lists of cars, the one with the last fill-up first. */
export function cars(o: Outline): Car[] {
  const all = new Map<string, Car>();
  const carOf = (node: Node) => {
    let car = all.get(node.id);
    if (!car) all.set(node.id, (car = { id: node.id, name: titleOf(node.text), vehicle: vehicleOf(node), fillUps: [] }));
    return car;
  };
  for (const node of o.walk()) {
    if (node.mirrorOf) continue;
    if (vehicleOf(node)) carOf(node);
    const fillUp = readFillUp(node.text);
    const list = fillUp && o.get(node.parent);
    if (list) carOf(list).fillUps.push({ ...fillUp, node });
  }
  for (const { fillUps } of all.values()) fillUps.sort((a, b) => (a.day === b.day ? b.odometer - a.odometer : a.day < b.day ? 1 : -1));
  const last = ({ fillUps: [f] }: Car) => f?.day ?? '';
  return [...all.values()].sort((a, b) => (last(a) === last(b) ? 0 : last(a) < last(b) ? 1 : -1));
}

export const isCar = (o: Outline, id: string) => vehicleOf(o.get(id) ?? { note: '' }) !== null || (id !== ROOT && o.children(id).some((k) => readFillUp(o.get(k)!.text)));

/** The fill-up that this one does not go with: one from before with more miles, or one from later with fewer. */
export const contradicts = ({ fillUps }: Pick<Car, 'fillUps'>, { day, odometer }: Pick<FillUp, 'day' | 'odometer'>) =>
  fillUps.find((f) => (f.day > day ? f.odometer < odometer : f.odometer > odometer));

/** The list on Home with this name. */
export const listNamed = (o: Outline, name: string) => o.children(ROOT).find((id) => fold(titleOf(o.get(id)!.text)) === fold(name));

/** A line for the note of a list, which has it go with this car in LubeLogger. */
export const vehicleLink = ({ id, name }: { id: number; name: string }, address: string) => `[${name.replace(/[[\]]/g, '')}](${address}/Vehicle/Index?vehicleId=${id})`;

/** Has a car in LubeLogger go with this list and with no other one any more; with null, with none. */
export function connectCar(o: Outline, vehicle: { id: number; name: string }, address: string, list: string | null): Draft[] {
  const edit = (id: string, link: string): Draft[] => {
    const { note } = o.get(id)!;
    const v = [...note.split('\n').filter((line) => !VEHICLE.test(line)), link].filter(Boolean).join('\n');
    return v === note ? [] : [{ t: 'text', id, f: 'note', base: note, v }];
  };
  return [...cars(o).filter((c) => c.vehicle === vehicle.id && c.id !== list).flatMap((c) => edit(c.id, '')), ...(list ? edit(list, vehicleLink(vehicle, address)) : [])];
}

/** The line that the server adds to the note of a fill-up when LubeLogger has it, and the one for when it had it from somewhere else. */
export const HANDED_ON = 'In LubeLogger';
export const WAS_THERE = 'Was in LubeLogger already';
export const isHandedOn = ({ note }: Pick<Node, 'note'>) => note.split('\n').some((line) => [HANDED_ON, WAS_THERE].includes(line.trim()));
