import { preparingTrees, type Tree } from './commands.ts';
import { listedChildren } from './moments.ts';
import type { Outline } from './outline.ts';
import { finish, STEP, type Steps } from './steps.ts';
import { link, oneLine } from './text.ts';
import { isKind, ROOT, type Draft, type Kind, type Node, type Priority } from './types.ts';
import { readFileRef } from './validate.ts';

/** What export needs; lets the server export straight from its database. */
export type Source = Pick<Outline, 'get' | 'children'>;

export const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/\n/g, '&#10;').replace(/\t/g, '&#9;')
    .replace(/[\u0000-\u0008\u000b-\u001f]/g, '');

/** OPML that other outliners can read, with extra attributes so that nothing is lost when read back here. */
export function toOpml(o: Source, ids: readonly string[]): string {
  const lines: string[] = [];
  const write = (id: string, depth: number) => {
    const node = o.get(id);
    if (!node) return;
    const shown = (node.mirrorOf && o.get(node.mirrorOf)) || node;
    const attrs: [string, string][] = [['text', shown.text]];
    if (shown.note) attrs.push(['_note', shown.note]);
    if (shown.done !== null) attrs.push(['_complete', 'true']);
    attrs.push(['_id', id]);
    if (node.mirrorOf) attrs.push(['_mirrorOf', node.mirrorOf]);
    else {
      if (node.kind !== 'bullet') attrs.push(['_kind', node.kind]);
      if (node.priority) attrs.push(['_priority', String(node.priority)]);
      if (node.view !== 'list') attrs.push(['_view', node.view]);
      if (node.files.length) attrs.push(['_files', JSON.stringify(node.files)]);
    }
    if (node.starred !== null) attrs.push(['_starred', 'true']);
    if (node.collapsed) attrs.push(['_collapsed', 'true']);
    const open = `${'  '.repeat(depth)}<outline ${attrs.map(([k, v]) => `${k}="${escapeXml(v)}"`).join(' ')}`;
    const kids = node.mirrorOf ? [] : o.children(id);
    if (!kids.length) {
      lines.push(`${open}/>`);
      return;
    }
    lines.push(`${open}>`);
    for (const kid of kids) write(kid, depth + 1);
    lines.push(`${'  '.repeat(depth)}</outline>`);
  };
  for (const id of ids) write(id, 2);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head><title>Swanflowy</title></head>\n  <body>\n${lines.join('\n')}\n  </body>\n</opml>\n`;
}

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', middot: '·', bull: '•',
};
export const unescapeXml = (s: string) =>
  s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) =>
    name ? (NAMED[name] ?? all) : character(dec ? Number(dec) : parseInt(hex, 16)));
/** Others than these are a mistake, or meant to cause one. */
const character = (code: number) => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd');

/** A file goes under one new bullet. Count only the bullets in the file, and leave an empty file out altogether. */
export function* preparingOutline(
  o: Outline, name: string, text: string, progress?: (prepared: number, total: number) => void, parent = ROOT,
): Steps<Draft[]> {
  const opml = /<opml[\s>]/i.test(text.slice(0, 2000));
  const trees = yield* (opml ? readingOpml(text) : readingText(text, true, true));
  if (!trees.length) return [];
  const wrapped = [{ text: name, children: trees }];
  const { drafts } = yield* preparingTrees(o, wrapped, parent, o.children(parent).at(-1) ?? null, (n, total) => progress?.(n - 1, total - 1));
  return drafts;
}

export function fromOpml(xml: string): Tree[] {
  return finish(readingOpml(xml));
}

function* readingOpml(xml: string): Steps<Tree[]> {
  const top: Tree[] = [];
  const stack: Tree[] = [];
  const now = Date.now();
  let n = 0;
  for (const m of xml.matchAll(/<!--(?:(?!<!--)[\s\S])*?-->|<outline\b((?:(?!<outline\b)[^>"']|"[^"]*"|'[^']*')*)>|<\/outline\s*>/g)) {
    if (++n % STEP === 0) yield;
    if (m[0].startsWith('<!--')) continue;
    if (m[0].startsWith('</')) {
      stack.pop();
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of m[1]!.matchAll(/(?<![\w:.-])([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]!] = unescapeXml(a[2] ?? a[3] ?? '');
    const own = '_id' in attrs;
    const text = own ? (attrs.text ?? '') : fromHtml(attrs.text ?? attrs.title ?? '');
    const tree: Tree = {
      children: [],
      text: own && attrs._kind === 'code' ? text : oneLine(text),
      note: own ? (attrs._note ?? '') : fromHtml(attrs._note ?? ''),
    };
    if (/^(true|1)$/i.test(attrs._complete ?? attrs.complete ?? '')) tree.done = now;
    if (attrs._starred) tree.starred = now;
    if (attrs._collapsed) tree.collapsed = true;
    if (attrs._view === 'board' || attrs._view === 'table') tree.view = attrs._view;
    if (isKind(attrs._kind)) tree.kind = attrs._kind;
    if (/^[123]$/.test(attrs._priority ?? '')) tree.priority = Number(attrs._priority) as Priority;
    if (attrs._id) tree.ref = attrs._id;
    if (attrs._mirrorOf) tree.mirrorRef = attrs._mirrorOf;
    if (attrs._files) {
      try {
        tree.files = (JSON.parse(attrs._files) as unknown[]).map(readFileRef).filter((f) => f !== null);
      } catch { /* leave the bullet without its attachments */ }
    }
    (stack.at(-1)?.children ?? top).push(tree);
    if (!/\/\s*$/.test(m[1]!)) stack.push(tree);
  }
  return top;
}

/** Other outliners put HTML in their text. Turn the formatting we know into markup and drop the rest. */
function fromHtml(html: string): string {
  if (!/<\/?[a-z]|&\w+;/i.test(html)) return html;
  const pad = (s: string | undefined) => (s ?? '').padStart(2, '0');
  const wrap = (mark: string) => (_: string, _tag: string, inner: string) => {
    const core = inner.trim();
    return core ? inner.replace(core, () => `${mark}${core}${mark}`) : inner;
  };
  // Each is looked at up to the next one like it. With many that are never closed, going on to the end each time would take ages.
  return unescapeXml(
    html
      .replace(/<time\b((?:(?!<time\b)[^>])*)>((?:(?!<time\b)[\s\S])*?)<\/time>/gi, (_, attrs: string, inner: string) => {
        const get = (k: string) => attrs.match(new RegExp(`${k}="(\\d+)"`, 'i'))?.[1];
        if (!get('startYear') || !get('startMonth') || !get('startDay')) return inner;
        const day = `@${get('startYear')}-${pad(get('startMonth'))}-${pad(get('startDay'))}`;
        return get('startHour') ? `${day} ${pad(get('startHour'))}:${pad(get('startMinute'))}` : day;
      })
      .replace(/<a\b(?:(?!<a\b|href=")[^>])*href="([^"]*)"(?:(?!<a\b)[^>])*>((?:(?!<a\b)[\s\S])*?)<\/a>/gi, (_, href: string, label: string) =>
        !label || label === href ? href : link(label, href))
      .replace(/<(b|strong)>((?:(?!<\1>)[\s\S])*?)<\/\1>/gi, wrap('**'))
      .replace(/<(i|em)>((?:(?!<\1>)[\s\S])*?)<\/\1>/gi, wrap('*'))
      .replace(/<(s|strike|del)>((?:(?!<\1>)[\s\S])*?)<\/\1>/gi, wrap('~~'))
      .replace(/<(code)>((?:(?!<\1>)[\s\S])*?)<\/\1>/gi, wrap('`'))
      .replace(/<(mark)>((?:(?!<\1>)[\s\S])*?)<\/\1>/gi, wrap('=='))
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?[a-z](?:(?!<\/?[a-z])[^>])*>/gi, ''),
  );
}

/**
 * One bullet as text: "- [ ] to-do", "- [x] done", "- [?] idea",
 * "- !1 most urgent", "- # heading".
 */
export function lineOf(node: Node): string {
  const box = node.done !== null ? '[x] ' : node.kind === 'todo' ? '[ ] ' : node.kind === 'idea' ? '[?] ' : '';
  const urgent = node.priority ? `!${node.priority} ` : '';
  const head = /^h[123]$/.test(node.kind) ? `${'#'.repeat(Number(node.kind[1]))} ` : '';
  return `- ${box}${urgent}${head}${node.text}`;
}

/** Bullets with everything inside them as indented text. The lines of a note start with "> ", and a quote with "- > ". */
export function toText(o: Source, ids: readonly string[]): string {
  const lines: string[] = [];
  const write = (id: string, depth: number, seen: readonly string[]) => {
    const node = o.get(id);
    const shown = node?.mirrorOf ? o.get(node.mirrorOf) : node;
    if (!shown) return;
    const pad = '  '.repeat(depth);
    lines.push(pad + lineOf(shown.kind === 'quote' ? { ...shown, text: `> ${shown.text}` } : shown));
    if (shown.note) for (const line of shown.note.split('\n')) lines.push(`${pad}  > ${line}`);
    if (!seen.includes(shown.id)) for (const kid of listedChildren(o, shown.id)) write(kid, depth + 1, [...seen, shown.id]);
  };
  for (const id of ids) write(id, 0, []);
  return lines.join('\n');
}

/** What stands in front of the lines of a list, in the text of other programs. */
export const DASHES = '-*+•◦▪‣–';
const DASH = new RegExp(`^[${DASHES}](?:[ \\t\\u00a0]+|$)`);

/** Indented or bulleted text to a tree. Blank lines are dropped. With `titled`, a line without a dash is the title of the ones with a dash below it. With `quotes`, "- > words" is a quote, as toText writes it. */
export function fromText(text: string, titled = false, quotes = titled): Tree[] {
  return finish(readingText(text, titled, quotes));
}

function* readingText(text: string, titled: boolean, quotes: boolean): Steps<Tree[]> {
  const top: Tree[] = [];
  const stack: { indent: number; tree: Tree }[] = [];
  const now = Date.now();
  // Read a line at a time instead of splitting the whole file before the first pause.
  let n = 0;
  for (const [line] of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
    if (++n % STEP === 0) yield;
    if (!line.trim()) continue;
    const lead = line.match(/^[\s\u00a0]*/)![0];
    let rest = line.slice(lead.length).trimEnd();
    const indent = [...lead].reduce((n, c) => n + (c === '\t' ? 4 : 1), 0) + (titled && DASH.test(rest) ? 0.5 : 0);

    const above = stack.at(-1);
    const quote = rest.match(/^> ?(.*)$/);
    if (quote && above && indent > above.indent) {
      above.tree.note = above.tree.note ? `${above.tree.note}\n${quote[1]}` : quote[1]!;
      continue;
    }
    const tree: Tree = { children: [], text: '' };
    if (quote) {
      tree.kind = 'quote';
      rest = quote[1]!;
    } else {
      rest = rest.replace(DASH, '');
      const box = rest.match(/^\[( |x|X|\?|COMPLETE)\](?!\() ?/);
      if (box) {
        rest = rest.slice(box[0].length);
        if (/[xXE]/.test(box[1]!)) tree.done = now;
        if (box[1] !== 'COMPLETE') tree.kind = box[1] === '?' ? 'idea' : 'todo';
      }
      const urgent = rest.match(/^!([123]) +(?=\S)/);
      if (urgent) {
        rest = rest.slice(urgent[0].length);
        tree.priority = Number(urgent[1]) as Priority;
      }
      const head = rest.match(/^(#{1,3}) +(?=\S)/);
      if (head) {
        rest = rest.slice(head[0].length);
        tree.kind = `h${head[1]!.length}` as Kind;
      }
      // An agent that adds this may mean the character, and so does whoever begins a to-do or a heading with it.
      if (quotes && !box && !head && /^>( |$)/.test(rest)) {
        rest = rest.slice(2);
        tree.kind = 'quote';
      }
    }
    tree.text = rest;
    while (stack.length && stack.at(-1)!.indent >= indent) stack.pop();
    (stack.at(-1)?.tree.children ?? top).push(tree);
    stack.push({ indent, tree });
  }
  return top;
}
