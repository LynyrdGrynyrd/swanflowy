import type { Capture } from './tasks.ts';

const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const number = NUMBERS.join('|');
const digit = (word: string) => String(NUMBERS.indexOf(word.toLowerCase()) + 1);

/** A transcript, the way someone would have typed it: "Remind me to call Ana at nine." becomes "Call Ana at 9". */
export function spoken(transcript: string, as: Capture): string {
  let text = transcript.trim();
  // One sentence is a title. Several are prose, and keep their full stops.
  if (!/[.!?]\s+\S/.test(text.replace(/\b[ap]\.m\./gi, 'xm'))) text = text.replace(/(?<!\b[ap]\.m)\.$/i, '');
  if (as !== 'todo') return text;
  text = text
    .replace(/^(?:please )?(?:remind me|remember|don[’']t forget) to (\S)/i, (_, c: string) => c.toUpperCase())
    .replace(new RegExp(`\\b(at|in|every|every other) (${number})\\b(?! (?:of|more)\\b)`, 'gi'), (_, before: string, n: string) => `${before} ${digit(n)}`)
    .replace(/\bat (\d{1,2}(?::\d\d)?) (this|in the) (morning|afternoon|evening)\b/gi, (_, time: string, the: string, part: string) =>
      `at ${time} ${part.toLowerCase() === 'morning' ? 'am' : 'pm'}${the.toLowerCase() === 'this' ? ' today' : ''}`)
    .replace(/\btonight at (\d{1,2}(?::\d\d)?)(?! ?[ap]\.?m)/gi, 'today at $1 pm')
    .replace(/,? (?:with )?(high|top|medium|low) priority\b/gi, (_, p: string) => ({ high: ' p1', top: ' p1', medium: ' p2', low: ' p3' })[p.toLowerCase()]!)
    .replace(new RegExp(`,? priority (1|2|3|one|two|three)\\b`, 'gi'), (_, p: string) => ` p${/\d/.test(p) ? p : digit(p)}`);
  return text;
}
