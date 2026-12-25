import { insertTrees, type Tree } from './commands.ts';
import { isDay } from './dates.ts';
import { DASHES, fromText, toText } from './formats.ts';
import { isPlan } from './id.ts';
import { besides, checkIns, noteOf, readCheckIn, readNumber, tagOf, valuesOf, type CheckIn } from './journal.ts';
import { openDays } from './lists.ts';
import type { Outline } from './outline.ts';
import { fold } from './search.ts';
import { oneLine } from './text.ts';
import { CHECK_INS, JOURNAL, type Draft } from './types.ts';

/**
 * A journal from another app or a spreadsheet: a .csv with a line for each day. The first line names the columns. One is
 * "date"; "text" is what was written; the others are check-ins. A name can say of what kind it is, in the words of the
 * list of check-ins, as in "Coffee (count, at most 3 a day)". Without that, the values tell. What answers a question is
 * in a column such as "Thanks (words: What was good today?)".
 */
export function fromJournalTable(o: Outline, csv: string): { drafts: Draft[]; days: number; skipped: number } {
  const [names = [], ...rows] = readTable(csv).map((row) => row.map(unguarded));
  const at = names.findIndex((name) => fold(name) === 'date');
  if (at < 0) throw new Error('The first line of that file has to name the columns, and one has to be “date”');
  const existing = checkIns(o);
  const made = new Map<string, CheckIn>();
  const columns = names.map((name, i) => {
    if (i === at || !name) return null;
    if (TEXT.has(fold(name))) return { name: '' };
    const c = checkInFor(name, rows.map((row) => row[i] ?? '').filter(Boolean), existing);
    if (!c || existing.includes(c)) return c ?? { name };
    return made.get(c.key) ?? made.set(c.key, c).get(c.key)!;
  });

  const days = new Map<string, { values: Map<CheckIn, number>; written: Tree[] }>();
  let skipped = 0;
  for (const row of rows) {
    const day = (row[at] ?? '').slice(0, 10);
    if (!isDay(day)) {
      skipped++;
      continue;
    }
    const { values, written } = days.get(day) ?? days.set(day, { values: new Map(), written: [] }).get(day)!;
    columns.forEach((c, i) => {
      const cell = row[i] ?? '';
      if (!c || !cell) return;
      if (!('kind' in c)) return void written.push(...fromText(c.name ? `${c.name}: ${cell}` : cell));
      if (c.kind === 'words') return void written.push(...fromText(cell).map((t) => ({ ...t, note: [t.note, `#${c.key}`].filter(Boolean).join(' ') })));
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
  for (const [day, { values, written }] of days) {
    const old = o.get(day);
    const known = old && valuesOf(old);
    const tags = [...values].filter(([c]) => !known?.has(c.key)).map(([c, v]) => tagOf(c, v));
    const v = [old?.note, ...tags].filter(Boolean).join(' ');
    if (v !== (old?.note ?? '')) drafts.push({ t: 'text', id: day, f: 'note', base: old?.note ?? '', v });
    const said = new Set([...o.children(day).map((id) => o.content(id)?.text), ...besidesNumbers(old?.note ?? '', existing)]);
    drafts.push(...insertTrees(o, written.filter((tree) => !said.has(tree.text)), day, o.children(day).at(-1) ?? null).drafts);
  }
  return { drafts, days: days.size, skipped };
}

/**
 * The journal as such a table, the first day on top. What stands in the note of a day besides its check-ins goes to the
 * text. A check-in that has another tag than its name would give it, keeps it: "How I feel (#mood faces)".
 */
export function toJournalTable(o: Outline): string {
  const all = checkIns(o);
  const asked = all.filter((c) => c.kind === 'words');
  const measured = all.filter((c) => c.kind !== 'words');
  const table = [['date', ...measured.map(columnFor), ...asked.map(columnFor), 'text']];
  for (const day of o.children(JOURNAL).filter(isDay).sort()) {
    const node = o.get(day)!;
    const values = valuesOf(node);
    const noteOn = (id: string) => o.content(id)?.note ?? '';
    const answers = asked.map((c) => o.children(day).filter((id) => fold(noteOn(id)) === `#${c.key}`));
    const text = o.children(day).filter((id) => !isPlan(o.contentId(id)) && !answers.some((ids) => ids.includes(id)));
    const cells = [
      ...measured.map((c) => (!values.has(c.key) ? '' : c.kind !== 'yes' ? String(values.get(c.key)) : values.get(c.key) ? 'yes' : 'no')),
      ...answers.map((ids) => inCell(ids.map((id) => toText(o, [id]).replace(`\n  > ${noteOn(id)}`, '')))),
      inCell([...besidesNumbers(node.note, all).map((line) => `- ${line}`), ...text.map((id) => toText(o, [id]))]),
    ];
    if (cells.some(Boolean)) table.push([day, ...cells]);
  }
  return `\ufeff${table.map((row) => row.map(quoted).join(',')).join('\r\n')}\r\n`; // or Excel gets the letters wrong
}

const besidesNumbers = (note: string, all: readonly CheckIn[]) =>
  besides(note, all.filter((c) => c.kind !== 'words')).split('\n').map((line) => line.trim()).filter(Boolean);

function columnFor(c: CheckIn): string {
  const note = oneLine(noteOf(c));
  const short = note.slice(c.key.length + 2);
  return `${c.name} (${readCheckIn({ id: '', text: c.name, note: short }).key === c.key ? short : note})`;
}

const PLAIN = new RegExp(`^- [^${DASHES}>\\s]`);
/** Bullets without the dash in front, where that reads the same, and without those that are only a photo or a voice note. */
const inCell = (bullets: string[]) =>
  bullets.filter((text) => !/^-?\s*$/.test(text)).map((text) => (PLAIN.test(text) ? text.slice(2) : text)).join('\n');

/** A spreadsheet takes a cell that begins like this for a formula, and may even run it. With a ' in front it is text. */
const FORMULA = /^'*[=+\-@＝＋－＠]/;
const quoted = (cell: string) => {
  const safe = FORMULA.test(cell) ? `'${cell}` : cell;
  return /[",;\t\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const unguarded = (cell: string) => {
  const text = cell.trim();
  return text[0] === "'" && FORMULA.test(text) ? text.slice(1) : text;
};

const TEXT = new Set(['text', 'note', 'notes', 'journal']);
const WORDS: Record<string, number> = { yes: 1, true: 1, x: 1, no: 0, false: 0 };
const read = (cell: string) => WORDS[cell.toLowerCase()] ?? readNumber(cell);

/** What a column is about. Null when it has something that is not a number, and does not answer a question: that is kept as text. */
function checkInFor(column: string, cells: string[], existing: CheckIn[]): CheckIn | null {
  const [, name = column, note = ''] = column.match(/^(.+?)\s*\(((?:#\S+ )?(?:faces|yes|count|number|words)\b.*)\)$/) ?? [];
  const isNumbers = cells.every((cell) => read(cell) !== undefined);
  const c = readCheckIn({ id: '', text: name, note: note || (isNumbers ? guess(name, cells) : 'words') });
  const known = existing.find((e) => e.key === c.key) ?? existing.find((e) => fold(e.name) === fold(c.name));
  if (c.kind !== 'words' && !isNumbers) return null;
  if (known && (known.kind === 'words') !== (c.kind === 'words')) return null;
  return known ?? (note || isNumbers ? c : null);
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
