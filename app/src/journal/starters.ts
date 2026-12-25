import type { CheckIn } from '@swanflowy/core';

export type Starter = Pick<CheckIn, 'name' | 'kind' | 'unit' | 'goal' | 'question'>;

const starter = (name: string, kind: Starter['kind'], more: Partial<Starter> = {}): Starter => ({ name, kind, unit: '', goal: null, question: '', ...more });

/** To begin with: the first four on the page, all of them in the box for a new one. Anything else can be made, and these can be changed. */
export const STARTERS: Starter[] = [
  starter('Mood', 'faces'),
  starter('Sleep', 'number', { unit: 'h' }),
  starter('Walk', 'yes'),
  starter('Drinks', 'count'),
  starter('Exercise', 'number', { unit: 'min', goal: { most: false, n: 150, per: 'week' } }),
  // After "Homework for Life" by Matthew Dicks.
  starter('Story of the day', 'words', { question: 'If you had to tell a five-minute story about today, what moment would you choose?' }),
  starter('Grateful for', 'words', { question: 'What are you grateful for today?' }),
];
