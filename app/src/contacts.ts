import { contactsAt, contactsLike, fold, mentionOf, type Contact, type Contacts } from '@swanflowy/core';
import { hasContacts } from './appointments.ts';
import { api, disk } from './data/engine.ts';

// This is loaded when somebody is mentioned for the first time. Whether there are contacts at all, appointments.ts knows.

const OFTEN = 5 * 60_000;

/** The last answer of the server. It is also kept on this device, for when there is no connection. */
let known: Contact[] | undefined;
let asked = 0;
let asking: Promise<void> | undefined;

async function ask() {
  asked = Date.now();
  const server = api;
  try {
    const next = await server.json<Contacts>('/api/contacts', { timeout: 60_000 });
    // A server that could not read them since it started does not know them. What is known here still counts.
    if (server !== api || !hasContacts() || next?.read === null) return;
    known = next?.contacts;
    await disk.setMeta('contacts', known);
  } catch { /* the same without a connection */ }
}

/** Resolves when there is something to go by. Only the very first time, that takes an answer of the server. */
export async function ready(): Promise<void> {
  // The server can be faster than the disk, and knows better.
  const kept = known ?? await disk.getMeta<Contact[]>('contacts');
  known ??= kept;
  if (Date.now() - asked > OFTEN) asking = ask();
  if (!known) await asking;
}

/** Who could be meant by what was typed behind an @, besides those that are in the list already. */
export function offers(typed: string, listed: readonly { label: string }[]): { label: string; detail?: string }[] {
  void ready();
  return contactsLike(known ?? [], typed).map(({ name, mails, phones }) => ({ label: mentionOf(name), detail: (mails[0] ?? phones[0])?.value }))
    .filter(({ label }) => label !== `@${typed}` && !listed.some((it) => fold(it.label) === fold(label)));
}

export async function whoIs(mention: string): Promise<Contact[]> {
  await ready();
  return contactsAt(known ?? [], mention);
}
