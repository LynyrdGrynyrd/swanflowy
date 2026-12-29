import { expect, it } from 'vitest';
import { birthdaysIn, contactsAt, contactsLike, mentionOf, parseInline, type Contact } from '../src/index.ts';

const contact = (name: string, more: Partial<Contact> = {}): Contact => ({ name, first: name.split(' ')[0], phones: [], mails: [], ...more });
const names = (found: Contact[]) => found.map((c) => c.name);

it('writes a name as a mention, which is one word of the text', () => {
  const all = {
    'Ana Souza': '@Ana_Souza', ' Ana   Souza ': '@Ana_Souza', 'Conor O’Brien': '@Conor_OBrien', "Conor O'Brien": '@Conor_OBrien', 'J. R. Smith': '@J_R_Smith', 'Anna-Maria Müller': '@Anna-Maria_Müller',
    'Jose\u0301 Lo\u0301pez': '@José_López', '李伟': '@李伟', '3M Support': '@_3M_Support', 'Bob - Plumber (work)': '@Bob_Plumber_work', 'Smith, John': '@Smith_John', 'Ana 🎉': '@Ana', '🍕': '', '…': '', '': '',
  };
  for (const [name, mention] of Object.entries(all)) {
    expect(mentionOf(name), name).toBe(mention);
    if (mention) expect(parseInline(`Call ${mention}, please`).find((s) => s.mention)?.mention).toBe(mention);
  }
});

it('finds contacts by the beginning of any part of their name', () => {
  const all = ['Susan Ana Lee', 'Ana Souza', 'Mary Ann Fox', 'Conor O’Brien', 'José López', '🍕', '3M Support'].map((name) => contact(name));
  for (const [typed, found] of Object.entries({
    ana: ['Ana Souza', 'Susan Ana Lee'], 'Ana S': ['Ana Souza'], ana_s: ['Ana Souza'], so: ['Ana Souza'], 'mary an': ['Mary Ann Fox'], "o'b": ['Conor O’Brien'], obr: ['Conor O’Brien'], lope: ['José López'], '3m': ['3M Support'],
    na: [], '': [], ' ': [], '🍕': [], '.': [], 'ana souza is': [],
  })) expect(names(contactsLike(all, typed)), typed).toEqual(found);
  // Two people with one name have one mention.
  expect(contactsLike([contact('Ana Souza'), contact('ana souza')], 'ana')).toHaveLength(1);
  expect(contactsLike(Array.from({ length: 30 }, (_, i) => contact(`Ana ${i}`)), 'ana')).toHaveLength(5);
});

it('knows who a mention is about, also by a first name that only one has', () => {
  const all = [contact('Ana Souza'), contact('Li Wei'), contact('Li Na'), contact('Mary Ann Fox', { first: 'Mary Ann' }), contact('Conor O’Brien'), contact('Conor O’Brien'), contact('🍕', { first: '🍕' }), contact('Al'), contact('Al Green')];
  for (const [mention, found] of Object.entries({
    '@Ana_Souza': ['Ana Souza'], '@ana_souza ': ['Ana Souza'], '@Ana': ['Ana Souza'], '@Mary_Ann': ['Mary Ann Fox'], '@Mary': [], '@Li': [], '@Conor_OBrien': ['Conor O’Brien', 'Conor O’Brien'], '@Conor': [], '@Souza': [], '@': [], '@Al': ['Al'], '@Ana_S': [],
  })) expect(names(contactsAt(all, mention)), mention).toEqual(found);
});

it('has the birthdays of some days, also over the turn of the year and on February 29', () => {
  const born = (name: string, year: number | undefined, month: number, day: number) => contact(name, { birthday: { ...(year && { year }), month, day } });
  const all = [born('Ana', 1990, 12, 26), born('Li', undefined, 1, 1), born('Leap', 2000, 2, 29), contact('Nobody'), born('Baby', 2026, 12, 26)];
  const on = (from: string, to: string) => birthdaysIn(all, from, to).map((a) => `${a.start} ${a.end} ${a.title}`);
  expect(on('2026-12-25', '2027-01-22')).toEqual(['2026-12-26 2026-12-27 Ana’s birthday (36)', '2027-01-01 2027-01-02 Li’s birthday', '2026-12-26 2026-12-27 Baby’s birthday']);
  expect(on('2025-12-26', '2025-12-26')).toEqual(['2025-12-26 2025-12-27 Ana’s birthday (35)']);
  expect(on('2025-12-27', '2025-12-31')).toEqual([]);
  expect(on('2027-02-01', '2027-03-05')).toEqual(['2027-02-28 2027-03-01 Leap’s birthday (27)']);
  expect(on('2028-02-01', '2028-03-05')).toEqual(['2028-02-29 2028-03-01 Leap’s birthday (28)']);
  // The same one twice in the address book is one birthday.
  expect(birthdaysIn([all[0]!, { ...all[0]! }], '2026-12-26', '2026-12-26')).toHaveLength(1);
});
