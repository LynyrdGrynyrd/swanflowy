import { addDays, BIRTHDAYS, DAYS_AHEAD, formatDate, type Appointments, type Contact } from '@swanflowy/core';
import { ApiError } from './data/api.ts';
import { api, connected, disk, onSynced, sync } from './data/engine.ts';
import { suggest } from './screen.ts';
import { createStore, useStore } from './store.ts';
import { save, saved } from './ui.ts';

const OFTEN = 5 * 60_000;

interface Known {
  last: Appointments | null;
  /** Read by contacts.ts when somebody is mentioned. */
  contacts?: Contact[];
}
/** The last answers of the server. They are also kept on this device, for when there is no connection. */
export const known = createStore<Known>({ last: null, contacts: undefined });
export const useAppointments = () => useStore(known, (s) => s.last);

/** Whether the server knows the owner's contacts. It has their birthdays then. */
const knowsContacts = ({ last }: Known) => !!last?.calendars.some((c) => c.id === BIRTHDAYS);
export const hasContacts = () => knowsContacts(known.get());
export const useHasContacts = () => useStore(known, knowsContacts);
/** When the contacts were forgotten, also by another tab. A late answer must not bring them back. */
export const era = () => saved('forgotten');

/** Google was disconnected, here or on another device. */
export function forgetContacts() {
  save('forgotten', String(Date.now()));
  forgetHere();
  void disk.changeMeta('contacts', () => undefined).catch(() => {});
  void disk.changeMeta<Appointments>('appointments', withoutBirthdays).catch(() => {});
}

/** What this tab has in its memory. */
function forgetHere() {
  // The list that is open may show some of them.
  if (known.get().contacts) suggest.set({ items: [] });
  known.set({ contacts: undefined, last: withoutBirthdays(known.get().last) });
}

const withoutBirthdays = <T extends Appointments | null | undefined>(last: T) =>
  last && { calendars: last.calendars.filter((c) => c.id !== BIRTHDAYS), appointments: last.appointments.filter((a) => a.calendar !== BIRTHDAYS) };

export function keep(last: Appointments | null) {
  known.set({ last });
  // Unlike setMeta, this writes nothing any more once another tab has signed out.
  void disk.changeMeta('appointments', () => last ?? undefined).catch(() => {});
  if (!hasContacts()) forgetContacts();
}

let asked = 0;
let turn = 0;
/** Asks the server what is in the calendars now. The page does not wait for it. */
export async function askForAppointments() {
  asked = Date.now();
  const mine = ++turn;
  const was = era();
  const server = api;
  const today = new Date();
  try {
    const next = await server.json<Appointments>(`/api/appointments?from=${formatDate(today)}&to=${formatDate(addDays(today, DAYS_AHEAD))}`, { timeout: 60_000 });
    if (mine !== turn || server !== api || !connected() || (was !== era() && knowsContacts({ last: next }))) return;
    // What the server could not read since it started, it can't tell; what is known here still counts.
    const unread = new Set(next.calendars.filter((c) => c.read === null).map((c) => c.id));
    keep({ ...next, appointments: [...next.appointments, ...(known.get().last?.appointments ?? []).filter((a) => unread.has(a.calendar))] });
  } catch (error) {
    // A server before version 0.14 has no calendars.
    if (error instanceof ApiError && error.status === 404 && known.get().last) keep(null);
  }
}

export async function startAppointments() {
  // Another tab says it this way.
  addEventListener('storage', ({ key }) => { if (key === 'swanflowy.forgotten') forgetHere(); });
  known.set({ last: (await disk.getMeta<Appointments>('appointments')) ?? null });
  const look = () => {
    if (connected() && document.visibilityState === 'visible' && Date.now() - asked > OFTEN) void askForAppointments();
  };
  onSynced(look);
  setInterval(look, 60_000);
  // After disconnecting or signing out, also from elsewhere, a device keeps the outline, but there is nobody left who could say
  // what has changed in a calendar.
  let isOver = false;
  const check = () => {
    const was = isOver;
    isOver = !connected();
    if (was || !isOver) return;
    asked = 0;
    keep(null);
  };
  sync.subscribe(check);
  check();
}
