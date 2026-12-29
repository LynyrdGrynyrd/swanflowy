import { addDays, BIRTHDAYS, DAYS_AHEAD, formatDate, type Appointments } from '@swanflowy/core';
import { ApiError } from './data/api.ts';
import { api, connected, disk, onSynced, sync } from './data/engine.ts';
import { createStore, useStore } from './store.ts';

const OFTEN = 5 * 60_000;

/** The last answer of the server. It is also kept on this device, for when there is no connection. */
const store = createStore<{ last: Appointments | null }>({ last: null });
export const useAppointments = () => useStore(store, (s) => s.last);

/** Whether the server knows the owner's contacts. It has their birthdays then. */
const knowsContacts = ({ last }: { last: Appointments | null }) => !!last?.calendars.some((c) => c.id === BIRTHDAYS);
export const hasContacts = () => knowsContacts(store.get());
export const useHasContacts = () => useStore(store, knowsContacts);

function keep(last: Appointments | null) {
  const had = hasContacts();
  store.set({ last });
  void disk.setMeta('appointments', last ?? undefined).catch(() => {});
  // Google was disconnected, here or on another device.
  if (had && !hasContacts()) void disk.setMeta('contacts', undefined).catch(() => {});
}

let asked = 0;
/** Asks the server what is in the calendars now. The page does not wait for it. */
export async function askForAppointments() {
  asked = Date.now();
  const server = api;
  const today = new Date();
  try {
    const next = await server.json<Appointments>(`/api/appointments?from=${formatDate(today)}&to=${formatDate(addDays(today, DAYS_AHEAD))}`, { timeout: 60_000 });
    if (server !== api || !connected()) return;
    // What the server could not read since it started, it can't tell; what is known here still counts.
    const unread = new Set(next.calendars.filter((c) => c.read === null).map((c) => c.id));
    keep({ ...next, appointments: [...next.appointments, ...(store.get().last?.appointments ?? []).filter((a) => unread.has(a.calendar))] });
  } catch (error) {
    // A server before version 0.14 has no calendars.
    if (error instanceof ApiError && error.status === 404 && store.get().last) keep(null);
  }
}

export async function startAppointments() {
  store.set({ last: (await disk.getMeta<Appointments>('appointments')) ?? null });
  const look = () => {
    if (connected() && document.visibilityState === 'visible' && Date.now() - asked > OFTEN) void askForAppointments();
  };
  onSynced(look);
  setInterval(look, 60_000);
  // After disconnecting, a phone keeps the outline, but there is nobody left who could say what has changed in a calendar.
  sync.subscribe(() => {
    if (sync.get().state === 'local' && store.get().last) keep(null);
  });
}
