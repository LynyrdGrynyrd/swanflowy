import type { Appointment, Contact } from './answers.ts';
import { BIRTHDAYS } from './appointments.ts';
import { addDays, formatDate, isDay, parseDate } from './dates.ts';
import { fold } from './text.ts';

/**
 * How somebody is mentioned: "@Conor_OBrien". A mention has nothing but letters, digits, _, : and - in it, and does not begin
 * with a digit. Empty when that leaves nothing of the name.
 */
export function mentionOf(name: string): string {
  const words = name.normalize('NFC').split(/\s+/).map((word) => word.replace(/[^\p{L}\p{N}_:-]/gu, '')).filter((word) => /[\p{L}\p{N}]/u.test(word)).join('_');
  return words && `@${/^[\p{L}_]/u.test(words) ? '' : '_'}${words}`;
}

/** What two ways to write the same name have in common. */
const keyOf = (name: string) => fold(mentionOf(name)).replace(/^@_?/, '');

/** The contacts with a name that has a part which begins like this: "so" and "ana s" find Ana Souza. Of one name there is one. */
export function contactsLike(all: readonly Contact[], typed: string): Contact[] {
  const want = keyOf(typed);
  if (!want) return [];
  const found = new Map<string, Contact>();
  // shortcut: every letter goes through all names, which gets slow from 10,000 contacts on; keep their keys when somebody has as many.
  for (const contact of all) {
    const key = keyOf(contact.name);
    if (`_${key}`.includes(`_${want}`) && !found.has(key)) found.set(key, contact);
  }
  const isFirst = (key: string) => Number(key.startsWith(want));
  return [...found].sort(([a], [b]) => isFirst(b) - isFirst(a) || (a < b ? -1 : 1)).map(([, contact]) => contact);
}

/** Who a mention is about: everybody with that name, or the only one with that first name. */
export function contactsAt(all: readonly Contact[], mention: string): Contact[] {
  const want = keyOf(mention);
  if (!want) return [];
  const named = all.filter(({ name }) => keyOf(name) === want);
  if (named.length) return named;
  const first = all.filter((c) => c.first && keyOf(c.first) === want);
  return first.length === 1 ? first : [];
}

/** The birthdays from one day to another. That of February 29 is on the 28th in other years, as in Google's own calendar. */
export function birthdaysIn(all: readonly Contact[], from: string, to: string): Appointment[] {
  const found = new Map<string, Appointment>();
  for (const { name, birthday } of all) {
    if (!birthday) continue;
    for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) {
      const date = `${year}-${String(birthday.month).padStart(2, '0')}-`;
      const day = [birthday.day, 28].map((n) => date + String(n).padStart(2, '0')).find(isDay)!;
      const age = birthday.year ? year - birthday.year : 0;
      if (day < from || day > to || age < 0) continue;
      const title = `${name}’s birthday${age ? ` (${age})` : ''}`;
      // Somebody can be there twice, with two addresses.
      found.set(`${day} ${title}`, { calendar: BIRTHDAYS, title, start: day, end: formatDate(addDays(parseDate(day), 1)) });
    }
  }
  return [...found.values()];
}
