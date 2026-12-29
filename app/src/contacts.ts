import { contactsLike, fold, mentionOf, type Contact, type Contacts } from '@swanflowy/core';
import { askForAppointments, era, forgetContacts, known } from './appointments.ts';
import { api, disk } from './data/engine.ts';

// This is loaded when somebody is mentioned for the first time. Whether there are contacts at all, appointments.ts knows.

const OFTEN = 5 * 60_000;
/** How many people are offered at a time. */
const MOST = 5;
/** The beginning of a name that is one word, as a mention is. It ends with a letter, so not with the ")" behind it. */
const NAME = /^[\p{L}\p{M}\p{N}_:'’-]*[\p{L}\p{M}\p{N}_]$/u;

let asked = { at: 0, era: era() };
let asking: Promise<void> | undefined;

async function ask() {
  const now = { at: Date.now(), era: era() };
  asked = now;
  const server = api;
  try {
    const next = await server.json<Contacts>('/api/contacts', { timeout: 60_000 });
    // A server that could not read them since it started does not know them. What is known here still counts.
    if (server !== api || now.era !== era() || next?.read === null) return;
    if (!next) {
      forgetContacts();
      // The birthdays go too.
      return void askForAppointments();
    }
    known.set({ contacts: next.contacts });
    await disk.changeMeta('contacts', () => next.contacts);
  } catch { /* the same without a connection */ }
}

/** Resolves when there is something to go by, and says whether there is. Only the very first time, that takes an answer of the server. */
export async function ready(): Promise<boolean> {
  const was = era();
  const kept = known.get().contacts ?? await disk.getMeta<Contact[]>('contacts');
  if (was !== era()) return false;
  // The server can be faster than the disk, and knows better.
  if (!known.get().contacts) known.set({ contacts: kept });
  if (asked.era !== era() || Date.now() - asked.at > OFTEN) asking = ask();
  if (!known.get().contacts) await asking;
  return !!known.get().contacts;
}

/**
 * Who could be meant by what was typed behind an @, besides those that are in the list already, and whether it is the whole
 * name of somebody. Undefined while nobody is known.
 */
export function offers(typed: string, listed: readonly { label: string }[]): { people: { label: string; detail?: string }[]; isWhole: boolean } | undefined {
  void ready();
  const { contacts } = known.get();
  if (!contacts) return;
  const all = NAME.test(typed) ? contactsLike(contacts, typed).map(({ name, mails, phones }) => ({ label: mentionOf(name), detail: (mails[0] ?? phones[0])?.value })) : [];
  const people = all.filter(({ label }) => label !== `@${typed}`);
  return { people: people.filter(({ label }) => !listed.some((it) => fold(it.label) === fold(label))).slice(0, MOST), isWhole: people.length < all.length };
}
