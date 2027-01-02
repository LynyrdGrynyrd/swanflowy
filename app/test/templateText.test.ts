import { datesWritten } from '@swanflowy/core';
import { expect, it } from 'vitest';
import { templateText } from '../src/panels/templateText.ts';

const day = '2028-02-29';

it('writes the chosen leap day or daylight saving transition as plain text', () => {
  for (const date of [day, '2028-03-12', '2028-11-05', '2027-10-31']) {
    const copy = templateText('Meeting {{date}}', date, 'text');
    expect(copy).toEqual({ text: 'Meeting ' + date, count: 1 });
    expect(datesWritten(copy.text)).toEqual([]);
  }
});

it('fills adjacent tokens and styled words in a note without moving the marks', () => {
  const note = '🦢 {{date}}{{date}}\n**{{date}}** *{{date}}* ~~{{date}}~~ =={{date}}== #trip @Ana';
  expect(templateText(note, day, 'note')).toEqual({ text: note.replaceAll('{{date}}', day), count: 6 });
});

it('leaves unknown tokens, their contents and extra braces alone', () => {
  const unknown = '{{Date}} {{ date }} {{date+1}} {{year}} {{{date}}} {{date}}} {{outer {{inner @{{date}}}} {{date}} }}';
  expect(templateText(unknown, day, 'text')).toEqual({ text: unknown, count: 0 });
  expect(templateText(unknown + '{{date}}', day, 'note')).toEqual({ text: unknown + day, count: 1 });
});

it('skips code, labels, destinations and pasted addresses, even when they contain an @ or unmatched braces', () => {
  const keep = [
    '`{{date}} @{{date}} @2030-01-01 09:00 {{`',
    '[**{{date}}** @2030-01-02](#/id?q={{date}})',
    '[{{date}}]()',
    '[Trip](https://example.org/{{date}})',
    'https://example.org/{{date}}',
    '#/id?q={{date}}',
    'mailto:{{date}}@example.org',
  ].join('\n');
  expect(templateText(keep + '\n{{date}}', day, 'note')).toEqual({ text: keep + '\n' + day, count: 1 });
});

it('blocks scheduled dates and reminders even in a field with no token', () => {
  for (const date of ['@2030-01-02', '@2030-01-02 09:00', '@2030-01-02 every week']) {
    const text = 'Private ' + date;
    expect(templateText(text, day, 'text')).toEqual({ text, count: 0, blocked: expect.stringMatching(/date|reminder/i) });
  }
});

it('blocks the entire field if any substitution would schedule something or change another mark', () => {
  for (const token of ['@{{date}}', '**@{{date}} 09:00**', '#{{date}}', '#trip{{date}}', '@Ana{{date}}', '{{date}}#trip']) {
    const text = 'Private {{date}}\n' + token;
    const copy = templateText(text, day, 'note');
    expect(copy, token).toEqual({ text, count: 0, blocked: expect.any(String) });
    expect(copy.blocked).not.toContain('Private');
  }
});
