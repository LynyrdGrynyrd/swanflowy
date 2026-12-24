import { expect, it } from 'vitest';
import { CHECK_INS, GOALS, IDEAS, INBOX, JOURNAL, MOMENTS, NEWER, NOTES, OWN, PRIVATE, VALUES } from '@swanflowy/core';
import { hiddenFrom, isHidden } from '../src/private.ts';

it('which of the app’s own lists agents see: always, when the owner lets them, or never', () => {
  const [allowed, other] = [{ journal: true }, { journal: false }];
  const all = Object.keys(OWN);
  expect(all.filter((id) => !isHidden(other, id))).toEqual([INBOX, NOTES, IDEAS, GOALS, VALUES]);
  expect(all.filter((id) => isHidden(other, id) && !isHidden(allowed, id))).toEqual([JOURNAL, CHECK_INS, MOMENTS]);
  expect(all.filter((id) => isHidden(allowed, id))).toEqual([PRIVATE, NEWER]);
  // With all that is in them. The check-ins are in the journal.
  expect([hiddenFrom(allowed), hiddenFrom(other)]).toEqual([[PRIVATE, NEWER], [PRIVATE, NEWER, JOURNAL, MOMENTS]]);
});
