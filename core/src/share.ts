import { dayInWords } from './dates.ts';
import { escapeXml } from './formats.ts';
import { isMoments, momentDay } from './moments.ts';
import type { Outline } from './outline.ts';
import { inWeb, isPicture, isTable, kidsOf, nodesOnPage, toTable } from './page.ts';
import { plainText } from './text.ts';
import type { FileRef, Node } from './types.ts';

export interface PageOptions {
  showDone: boolean;
  /** Where the page has a file from: all of it as a `data:` address, or its place next to the page. Undefined when it is not there. */
  contents: (file: FileRef) => string | undefined;
  now?: Date;
}

/**
 * A bullet with all that is in it as one web page, for somebody without this app. It needs no connection, and no other file
 * than those next to it, runs nothing, and says nothing about where it comes from.
 */
export function toPage(o: Outline, id: string, { showDone, contents, now = new Date() }: PageOptions): string {
  const here = new Set([...nodesOnPage(o, id, showDone)].map((n) => n.id));
  const written = new Set<string>();

  const inline = (text: string) => inWeb(text, here);

  let beside = false;
  const file = (f: FileRef): string => {
    const from = contents(f);
    const name = escapeXml(f.name);
    if (!from) return `<p class="note">${name} is not included</p>`;
    if (!from.startsWith('data:')) beside = true;
    if (isPicture(f.type)) return `<img src="${from}" alt="${name}">`;
    if (f.type.startsWith('audio/')) return `<audio controls src="${from}" title="${name}"></audio>`;
    return `<p><a download="${name}" href="${from}">${name}</a></p>`;
  };

  const inside = (node: Node, above: readonly string[], all = true): string => {
    const note = node.note && `<p class="note">${inline(node.note)}</p>`;
    const ids = all ? kidsOf(o, node, showDone, above) : [];
    const under = [...above, node.id];
    const asTable = ids.length > 0 && isTable(o, node.id);
    const kids = asTable ? toTable(o, ids, under, (cell, at, whole) => item(cell, at, 'div', whole)) : ids.map((k) => item(o.content(k), under)).join('');
    return note + node.files.map(file).join('') + (kids && !asTable ? `<ul>${kids}</ul>` : kids);
  };

  const item = (node: Node | undefined, above: readonly string[], tag = 'li', all = true): string => {
    if (!node || !(node.text || node.note || node.files.length || o.children(node.id).length)) return '';
    const text = node.kind === 'code' ? `<pre>${escapeXml(node.text)}</pre>`
      : node.kind === 'quote' ? `<blockquote>${inline(node.text)}</blockquote>`
      : /^h\d$/.test(node.kind) ? `<h${Number(node.kind[1]) + 1}>${inline(node.text)}</h${Number(node.kind[1]) + 1}>`
      : node.kind === 'todo' ? `<label><input type="checkbox"${node.done === null ? '' : ' checked'}><span>${inline(node.text)}</span></label>`
      : inline(node.text);
    const day = isMoments(o, above.at(-1) ?? node.parent) ? `<p class="note">${dayInWords(momentDay(node))}</p>` : '';
    // The same bullet can be there more than once. Links lead to the first.
    const anchor = written.has(node.id) ? '' : ` id="${escapeXml(node.id)}"`;
    written.add(node.id);
    return `<${tag}${anchor} class="${node.kind}${node.done === null ? '' : ' done'}">${day}${text}${inside(node, above, all)}</${tag}>`;
  };

  const page = o.content(id)!;
  written.add(page.id);
  const all = inside(page, []);
  const from = beside ? "file: 'self'" : 'data:';
  const made = now.toLocaleDateString('en-US', { dateStyle: 'long' });
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${from}; media-src ${from}; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeXml(plainText(page.text))}</title>
<style>${STYLE}</style>
</head>
<body id="${escapeXml(page.id)}">
<h1>${inline(page.text)}</h1>
${all}
<footer>Made on ${made}</footer>
</body>
</html>
`;
}

const STYLE = `
body { max-width: 44rem; margin: 0 auto; padding: 1.5rem 1.25rem 3rem; color: #1b272d; background: #fff; font: 1.0625rem/1.5 system-ui, sans-serif; overflow-wrap: anywhere; }
h1, h2, h3, h4 { margin: 0; line-height: 1.25; break-after: avoid; }
h1 { font-size: 1.75rem; } h2 { font-size: 1.375rem; } h3 { font-size: 1.1875rem; } h4 { font-size: 1.0625rem; }
ul { margin: 0; padding-left: 1.375rem; list-style: disc; }
li { margin: 0.3rem 0; }
li:is(.h1, .h2, .h3) { list-style: none; margin: 1.5rem 0 0.5rem -1.375rem; }
li:is(.todo, .quote, .code) { list-style: none; margin-left: -1.375rem; }
li.todo > ul { padding-left: 3.25rem; }
table { display: block; overflow-x: auto; margin: 0.5rem 0; border-collapse: collapse; }
th, td { min-width: 5rem; padding: 0.35rem 0.6rem; border: 1px solid #dfe6e9; text-align: left; vertical-align: top; }
label { display: flex; gap: 0.625rem; }
input { flex: none; width: 1.125rem; height: 1.125rem; margin: 0.2rem 0 0; }
.done > label { color: #6a7981; text-decoration: line-through; }
a { color: #0d6b7e; }
time { white-space: nowrap; font-weight: 550; }
mark { background: #ffe9a8; }
p { margin: 0.35rem 0; }
.note, footer { color: #5d6d75; font-size: 0.9375rem; }
blockquote { margin: 0; padding-left: 0.875rem; border-left: 3px solid #dfe6e9; }
pre, code { font-family: ui-monospace, monospace; font-size: 0.9em; }
pre { margin: 0; white-space: pre-wrap; }
img { display: block; max-width: 100%; max-height: 32rem; margin: 0.5rem 0; border-radius: 6px; }
audio { display: block; width: 100%; max-width: 24rem; margin: 0.5rem 0; }
footer { margin-top: 2.5rem; }
@media print { body { max-width: none; padding: 0; font-size: 11pt; } audio { display: none; } img, li:not(:has(ul)) { break-inside: avoid; } }
`;
