import { addDays, formatDate, fromText, parseDue, type Tree } from '@swanflowy/core';

export interface Ready { name: string; page: () => Tree[] }

/** So many days from now, as it is written in a bullet. */
const inDays = (days: number) => `@${formatDate(addDays(new Date(), days))}`;

/** The first day of the next quarter. */
const nextQuarter = () => {
  const now = new Date();
  return `@${formatDate(new Date(now.getFullYear(), now.getMonth() - (now.getMonth() % 3) + 3, 1))}`;
};

/** Next to the page and not in it: who gets the page has nothing to do with it. */
const look = (name: string) => `- [ ] Read “${name}” again: is it all still right? ${inDays(365)} every year`;

/**
 * Pages that begin with the questions, so that only the answers have to be written. They say where something secret is,
 * and never ask for the secret itself.
 */
export const READY: Ready[] = [
  { name: 'For a sitter', page: () => fromText(`
- For a sitter
  - ## Call
    - Us, first:
    - If we don’t answer:
    - A neighbor who is close by:
    - In an emergency: 911
    - Poison Control: 1-800-222-1222
    - Doctor:
  - ## Where you are
    - Address, to tell 911:
    - Wi-Fi:
    - We are at:
    - Back at:
  - ## Good to know
    - Allergies:
    - Medicine, how much and when:
    - Not allowed:
  - ## The evening
    - Dinner:
    - Bedtime:
    - What helps to fall asleep:
  - ## If something is wrong
    - First-aid kit:
    - Flashlight:
    - Breaker box:
    - Water shut-off:
    - Fire extinguisher, and the way out:
${look('For a sitter')}`) },
  // After https://www.ready.gov/financial-preparedness
  { name: 'Emergency binder', page: () => fromText(`
- Emergency binder
  > For each: who has it, how to reach them, and where the original is. No passwords, and no full account or Social Security numbers.
  - ## People
    - Who to call first:
    - Who can decide for us:
    - Who looks after the children, until we are there:
    - Work and school:
  - ## Who we are
    - Birth, marriage and adoption papers:
    - Passports, licenses and Social Security cards:
    - Military records:
    - Pets, and their papers:
  - ## Medical
    - Doctors and pharmacy:
    - Conditions, allergies and medicine:
    - Health insurance:
    - Living will and medical power of attorney:
  - ## Money and home
    - Banks and cards, with the number to block them:
    - Mortgage or lease:
    - Home, car and life insurance:
    - Power, gas, water and internet:
    - Loans, and what is paid by itself every month:
    - Pay, retirement and benefits:
    - Taxes, the last ones:
  - ## Legal
    - Wills and trusts, and who carries them out:
    - Power of attorney:
    - Lawyer and accountant:
  - ## How to get in
    - The password manager, and who can open it:
    - Spare keys and the safe:
${look('Emergency binder')}`) },
  { name: 'House', page: () => fromText(`
- House
  - ## Where to turn it off
    - Water:
    - Gas:
    - Breaker box:
  - ## Things in it
    > A photo of the label has the maker, the model and the serial number. Add when it was bought, and the receipt.
    - Kitchen
      - Refrigerator:
      - Dishwasher:
      - Stove:
    - Laundry
      - Washer:
      - Dryer:
    - Heating and cooling
      - Furnace, and the size of its filter:
      - Water heater:
  - ## Every now and then
    - [ ] Change the furnace filter ${inDays(7)} every 3 months
    - [ ] Test the smoke and carbon monoxide detectors ${inDays(14)} every month
    - [ ] Clean the dryer vent, all the way outside ${inDays(21)} every year
    - [ ] Flush the water heater ${inDays(28)} every year
    - [ ] Clean the gutters ${inDays(35)} every 6 months
    - [ ] Have heating and cooling serviced ${inDays(42)} every year
  - ## Who we call
    - Plumber:
    - Electrician:
    - Heating and cooling:
  - ## Paint and parts
    - Colors, by room:`) },
  // It is read every week, so it is in the menu from the beginning. An empty line is a place to write.
  { name: 'Plans', page: () => fromText(`
- Plans
  > Write the quarter once, and plan each week from it. What is over goes to Earlier.
  - [ ] Plan the week @${parseDue('every sunday 7pm')}
    - [ ] Empty the inbox
    - [ ] Look at Values, Goals and Trends
    - [ ] Read the journal of the week
    - [ ] Look at the plan for the quarter
    - [ ] Begin a new week, and write it down
  - [ ] Write the quarter ${nextQuarter()} every 3 months
  - ## This quarter
    - Work
      -
    - Life
      -
  - ## This week
    -
  - ## Earlier`).map((page) => ({ ...page, starred: Date.now() })) },
  { name: 'Cards and bonuses', page: () => fromText(`
- Cards and bonuses
  > No card numbers, no account numbers, no passwords.
  - Interested
  - Working on it
  - Bonus received
  - Closed`).map((page) => ({ ...page, view: 'board', starred: Date.now() })) },
];
