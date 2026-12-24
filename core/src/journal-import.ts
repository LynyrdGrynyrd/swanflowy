import { insertTrees, type Tree } from './commands.ts';
import { isDay } from './dates.ts';
import { fromText } from './formats.ts';
import { checkIns, noteOf, readCheckIn, readNumber, tagOf, valuesOf, type CheckIn } from './journal.ts';
import { openDays } from './lists.ts';
import type { Outline } from './outline.ts';
import { fold } from './search.ts';
import { CHECK_INS, type Draft } from './types.ts';

/**
 * A journal from another app or a spreadsheet: a .csv with a line for each day. The first line names the columns. One is
 * "date"; "text" is what was written; the others are check-ins. A name can say of what kind it is, in the words of the
 * list of check-ins, as in "Coffee (count, at most 3 a day)". Without that, the values tell.
 */
export function fromJournalTable(o: Outline, csv: string): { drafts: Draft[]; days: number; skipped: number } {
  const [head = [], ...rows] = readTable(csv);
  const names = head.map((name) => name.trim());
  const at = names.findIndex((name) => fold(name) === 'date');
  if (at < 0) throw new Error('The first line of that file has to name the columns, and one has to be “date”');
  const existing = checkIns(o);
  const made = new Map<string, CheckIn>();
  const columns = names.map((name, i) => {
    if (i === at || !name) return null;
    if (TEXT.has(fold(name))) return { name: '' };
    const c = checkInFor(name, rows.map((row) => (row[i] ?? '').trim()).filter(Boolean), existing);
    if (!c || existing.includes(c)) return c ?? { name };
    return made.get(c.key) ?? made.set(c.key, c).get(c.key)!;
  });

  const days = new Map<string, { values: Map<CheckIn, number>; text: string[] }>();
  let skipped = 0;
  for (const row of rows) {
    const day = (row[at] ?? '').trim().slice(0, 10);
    if (!isDay(day)) {
      skipped++;
      continue;
    }
    const { values, text } = days.get(day) ?? days.set(day, { values: new Map(), text: [] }).get(day)!;
    columns.forEach((c, i) => {
      const cell = (row[i] ?? '').trim();
      if (!c || !cell) return;
      if (!('kind' in c)) return void text.push(c.name ? `${c.name}: ${cell}` : cell);
      const value = read(cell)!;
      if (c.kind === 'count') values.set(c, (values.get(c) ?? 0) + value);
      else if (c.kind === 'faces' && value < 1) return; // no face
      else if (!values.has(c)) values.set(c, c.kind === 'faces' ? Math.min(5, Math.round(value)) : value);
    });
  }

  // What is there already stays as it is. That also makes it safe to import a file twice.
  const drafts = openDays(o, [...(made.size ? [CHECK_INS] : []), ...days.keys()]);
  const definitions: Tree[] = [...made.values()].map((c) => ({ text: c.name, note: noteOf(c), children: [] }));
  drafts.push(...insertTrees(o, definitions, CHECK_INS, o.children(CHECK_INS).at(-1) ?? null).drafts);
  for (const [day, { values, text }] of days) {
    const old = o.get(day);
    const known = old && valuesOf(old);
    const tags = [...values].filter(([c]) => !known?.has(c.key)).map(([c, v]) => tagOf(c, v));
    const v = [old?.note, ...tags].filter(Boolean).join(' ');
    if (v !== (old?.note ?? '')) drafts.push({ t: 'text', id: day, f: 'note', base: old?.note ?? '', v });
    const said = new Set(o.children(day).map((id) => o.content(id)?.text));
    drafts.push(...insertTrees(o, fromText(text.join('\n')).filter((tree) => !said.has(tree.text)), day, o.children(day).at(-1) ?? null).drafts);
  }
  return { drafts, days: days.size, skipped };
}

const TEXT = new Set(['text', 'note', 'notes', 'journal']);
const WORDS: Record<string, number> = { yes: 1, true: 1, x: 1, no: 0, false: 0 };
const read = (cell: string) => WORDS[cell.toLowerCase()] ?? readNumber(cell);

/** What a column is about. Null when it has something that is not a number: that is kept as text. */
function checkInFor(column: string, cells: string[], existing: CheckIn[]): CheckIn | null {
  if (cells.some((cell) => read(cell) === undefined)) return null;
  const [, name = column, note = ''] = column.match(/^(.+?)\s*\(((?:faces|yes|count|number)\b.*)\)$/) ?? [];
  const c = readCheckIn({ id: '', text: name, note: note || guess(name, cells) });
  return existing.find((e) => fold(e.name) === fold(c.name) || e.key === c.key) ?? c;
}

function guess(name: string, cells: string[]): string {
  const values = cells.map((cell) => read(cell)!);
  if (fold(name) === 'mood' && values.every((v) => v >= 1 && v <= 5)) return 'faces';
  if (values.every((v) => v === 0 || v === 1)) return 'yes or no';
  return values.every(Number.isInteger) ? 'count' : 'number';
}

/** The cells of a .csv, whichever of the usual characters is between them. */
export function readTable(csv: string): string[][] {
  const text = csv.replace(/^\ufeff/, '');
  const first = text.split(/\r?\n/, 1)[0]!.replace(/"[^"]*"/g, '');
  const [between] = [',', ';', '\t'].map((c) => [c, first.split(c).length] as const).reduce((a, b) => (b[1] > a[1] ? b : a));
  const rows: string[][] = [[]];
  let cell = '';
  let isQuoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (isQuoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else isQuoted = false;
    } else if (c === '"' && !cell) isQuoted = true;
    else if (c === between || c === '\n') {
      rows.at(-1)!.push(cell);
      cell = '';
      if (c === '\n') rows.push([]);
    } else if (c !== '\r') cell += c;
  }
  rows.at(-1)!.push(cell);
  return rows.filter((row) => row.some((v) => v.trim()));
}
