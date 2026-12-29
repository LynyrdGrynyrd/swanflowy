import { link, oneLine, type Kind, type Tree } from '@swanflowy/core';

const MARKS: Record<string, string> = { B: '**', STRONG: '**', I: '*', EM: '*', S: '~~', STRIKE: '~~', DEL: '~~', MARK: '==', CODE: '`', KBD: '`', TT: '`' };
/** What the same thing as plain text would lose. Code editors, for one, offer HTML that only has colors. */
const WORTH = `a[href], li, td, h1, h2, h3, h4, h5, h6, blockquote, pre, ${Object.keys(MARKS).join()}`;
const LINES = new Set((
  'P DIV BR HR UL OL DL DT DD TABLE CAPTION TR SECTION ARTICLE HEADER FOOTER MAIN ASIDE NAV FIGURE FIGCAPTION DETAILS SUMMARY ADDRESS FIELDSET FORM'
).split(' '));
const SKIP = new Set('SCRIPT STYLE TEMPLATE NOSCRIPT TITLE SVG BUTTON SELECT TEXTAREA IFRAME OBJECT AUDIO VIDEO CANVAS'.split(' '));

/** A piece of a line that looks the same all the way. */
interface Run {
  text: string;
  marks: readonly string[];
  href?: string;
}

/**
 * What was copied from a web page or a document, as bullets: lists stay nested, what is below a heading goes into it,
 * and links and formatting stay. Null when the plain text says it all. For a cell, a single column is a table as well.
 */
export function fromWebPage(html: string, forCell = false): Tree[] | null {
  if (!html) return null;
  // Nothing in such a document runs or is fetched.
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  // Google puts a <b> that is not bold around everything, and says in the style what is.
  const isGoogle = body.querySelector('b[id^="docs-internal-guid"]') !== null;
  if (!body.querySelector(WORTH)) return null;

  const top: Tree[] = [];
  /** Where the next line goes. */
  let list = top;
  /** The item of a list that has no text yet. */
  let item: Tree | null = null;
  let headings: { level: number; list: Tree[] }[] = [];
  let line: Run[] = [];
  let kind: Kind = 'bullet';
  /** The next number in a list that has them. */
  const numbers = new Map<HTMLOListElement, number>();
  /** In a row of a table everything is one line. */
  let inRow = false;

  const endLine = () => {
    if (inRow) return void line.push({ text: ' ', marks: [] });
    const text = written(line);
    line = [];
    if (!text) return;
    if (item) item.text = text;
    else list.push({ text, children: [], ...(kind === 'bullet' ? {} : { kind }) });
    item = null;
  };

  const all = (parent: Node, marks: readonly string[], href?: string) => {
    for (const child of parent.childNodes) read(child, marks, href);
  };

  /** All that is in a cell, or in the title of a table, as one line. */
  const lineOf = (cell: Element): string => {
    inRow = true;
    all(cell, []);
    inRow = false;
    const text = written(line);
    line = [];
    return text;
  };

  /** The cells of a row, also the ones that a wide cell goes across. */
  const cellsOf = (row: HTMLTableRowElement): Tree[] =>
    [...row.cells].flatMap((cell) => [lineOf(cell), ...Array<string>(Math.min(cell.colSpan, 100) - 1).fill('')]).map((text) => ({ text, children: [] }));

  const read = (node: Node, marks: readonly string[], href?: string): void => {
    if (node.nodeType === Node.TEXT_NODE) return void line.push({ text: node.nodeValue!, marks, href });
    if (!(node instanceof Element)) return;
    const tag = node.tagName.toUpperCase();
    const style = (node as HTMLElement).style as CSSStyleDeclaration | undefined;
    if (SKIP.has(tag) || style?.display === 'none') return;

    if (tag === 'INPUT') {
      if (node.getAttribute('type') === 'checkbox' && item) setBox(item, node.hasAttribute('checked'));
    } else if (tag === 'IMG') {
      // A smiley may be a picture.
      const alt = node.getAttribute('alt') ?? '';
      if (/^\p{Extended_Pictographic}/u.test(alt) && alt.length < 12) line.push({ text: alt, marks, href });
    } else if (tag === 'A') {
      all(node, marks, addressOf(node.getAttribute('href')) ?? href);
    } else if (tag === 'SUP' && /^\s*\[.*\]\s*$/.test(node.textContent!)) {
      // The number of a footnote, which stays behind.
    } else if (tag === 'PRE' && !inRow) {
      endLine();
      const text = node.textContent!.replace(/^\n|\s+$/g, '');
      if (text) list.push({ text, kind: 'code', children: [] });
    } else if (/^H[1-6]$/.test(tag) && !item && !inRow) {
      endLine();
      const level = Number(tag[1]);
      headings = headings.filter((h) => h.level < level);
      list = headings.at(-1)?.list ?? top;
      const before = list.length;
      kind = `h${Math.min(level, 3)}` as Kind;
      all(node, marks.filter((m) => m !== '**'), href);
      endLine();
      kind = 'bullet';
      if (list.length === before) return;
      list = list.at(-1)!.children;
      headings.push({ level, list });
    } else if (tag === 'LI' && !inRow) {
      endLine();
      const outside = { list, headings };
      const tree: Tree = { text: '', children: [] };
      list.push(tree);
      [list, headings, item] = [tree.children, [], tree];
      if (node.hasAttribute('aria-checked')) setBox(tree, node.getAttribute('aria-checked') === 'true');
      all(node, marks, href);
      endLine();
      item = null;
      ({ list, headings } = outside);
      const from = node.parentElement;
      // Nothing but another list in it.
      if (!tree.text) list.splice(list.indexOf(tree), 1, ...tree.children);
      else if (from instanceof HTMLOListElement && from.childElementCount > 1 && ![from.style, style].some((s) => s?.listStyleType === 'none')) {
        const n = (node as HTMLLIElement).value || (numbers.get(from) ?? from.start);
        tree.text = `${n}. ${tree.text}`;
        numbers.set(from, n + 1);
      }
    } else if ((tag === 'UL' || tag === 'OL') && node.parentElement?.matches('ul, ol') && list.length && !inRow) {
      // Not how it should be, but how Google and others nest their lists.
      endLine();
      const outside = list;
      list = list.at(-1)!.children;
      all(node, marks, href);
      list = outside;
    } else if (tag === 'BLOCKQUOTE' && !inRow) {
      endLine();
      kind = 'quote';
      all(node, marks, href);
      endLine();
      kind = 'bullet';
    } else if (tag === 'TABLE' && !inRow && isGrid(node, forCell)) {
      endLine();
      const { caption, rows } = node as HTMLTableElement;
      const children = [...rows].map((row) => {
        const [first, ...children] = cellsOf(row);
        return { text: first?.text ?? '', children };
      });
      list.push({ text: caption ? lineOf(caption) : '', view: 'table', children });
    } else if (tag === 'TR' && !inRow && isPlainRow(node)) {
      endLine();
      inRow = true;
      for (const [i, cell] of [...node.children].entries()) {
        if (i) line.push({ text: ' | ', marks: [] });
        all(cell, marks, href);
      }
      inRow = false;
      endLine();
    } else if (LINES.has(tag) || tag === 'TD' || tag === 'TH') {
      endLine();
      all(node, marks, href);
      endLine();
    } else {
      const own = isGoogle && (tag === 'B' || tag === 'SPAN') ? styled(style!) : MARKS[tag] ? [MARKS[tag]] : [];
      // Headings are bold as they are.
      all(node, [...marks, ...own.filter((m) => !marks.includes(m) && !(m === '**' && kind[0] === 'h'))], href);
    }
  };
  all(body, []);
  endLine();
  return top.length ? top : null;
}

function setBox(tree: Tree, isDone: boolean) {
  tree.kind = 'todo';
  if (isDone) tree.done = Date.now();
}

/** Tables are also used to lay out whole pages. */
const isPlainRow = (row: Element) =>
  [...row.children].every((cell) => !cell.querySelector('ul, ol, table, pre, h1, h2, h3, h4, h5, h6') && cell.querySelectorAll('p, div').length < 2);

/** One with rows and columns. A cell across several rows has no place in a table of ours. */
function isGrid(table: Element, forCell: boolean): boolean {
  const rows = [...(table as HTMLTableElement).rows];
  return rows.length > 1 && (forCell || rows.some((row) => row.cells.length > 1)) && rows.every((row) => isPlainRow(row) && [...row.cells].every((cell) => cell.rowSpan === 1));
}

const styled = (style: CSSStyleDeclaration) => [
  Number(style.fontWeight) >= 600 ? '**' : '', style.fontStyle === 'italic' ? '*' : '', style.textDecoration.includes('line-through') ? '~~' : '',
].filter(Boolean);

/** Only addresses that can be opened from anywhere. */
function addressOf(href: string | null): string | undefined {
  return /^\s*(https?:\/\/|mailto:|tel:)\S/i.test(href ?? '') ? href!.trim() : undefined;
}

/** The pieces as one line of markup. */
function written(line: Run[]): string {
  const runs: Run[] = [];
  const isSame = (a: Run, b: Run) => a.href === b.href && (a.href !== undefined || a.marks.join() === b.marks.join());
  for (const { text, marks, href } of line) {
    const last = runs.at(-1);
    // Spaces between two pieces with the same looks do not end them.
    if (last && (isSame(last, { text, marks, href }) || (!text.trim() && !href && !last.href))) {
      last.text += text;
      last.marks = last.marks.filter((m) => marks.includes(m) || !text.trim());
    } else runs.push({ text, marks, href });
  }
  return oneLine(runs.map(({ text, marks, href }) => {
    const [, lead, core, trail] = text.replace(/[\s\u200b]+/g, ' ').match(/^( ?)(.*?)( ?)$/)!;
    if (!core) return text && ' ';
    let out = href === undefined ? core! : bare(core!) === bare(href) ? href : link(core!, href);
    // Nothing is marked inside code, so that comes first.
    if (marks.includes('`') && href === undefined && !core!.includes('`')) out = `\`${out}\``;
    for (const mark of marks) if (mark !== '`' && !core!.includes(mark)) out = mark + out + mark;
    return lead + out + trail;
  }).join('')).replace(/ {2,}/g, ' ').trim();
}

/** An address as people write it. */
const bare = (s: string) => s.replace(/^https?:\/\/|\/$/g, '');
