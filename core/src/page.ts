import { describeDate, formatDate, joinDue } from './dates.ts';
import { escapeXml, unescapeXml } from './formats.ts';
import { isMoments } from './lists.ts';
import type { Outline } from './outline.ts';
import { describeDue, linkedId, parseInline, plainText } from './text.ts';
import type { FileRef, Node } from './types.ts';

export interface PageOptions {
  showDone: boolean;
  /** The contents of a file as a `data:` address; undefined when it is not in the page. A picture is a JPEG, which is shown everywhere. */
  contents: (file: FileRef) => string | undefined;
  now?: Date;
}

/** The bullets of a page as it is shared: everything in it, folded or not. */
export function* nodesOnPage(o: Outline, id: string, showDone: boolean, above: readonly string[] = []): Generator<Node> {
  const node = o.content(id);
  if (!node) return;
  yield node;
  for (const kid of kidsOf(o, node, showDone, above)) yield* nodesOnPage(o, kid, showDone, [...above, node.id]);
}

/** A mirror can be inside of its own original, where it would never end. */
const kidsOf = (o: Outline, node: Node, showDone: boolean, above: readonly string[]) =>
  (above.includes(node.id) ? [] : o.children(node.id).filter((k) => showDone || o.content(k)?.done === null));

/**
 * A bullet with all that is in it as one web page, for somebody without this app. It needs no other file and no
 * connection, runs nothing, and says nothing about where it comes from.
 */
export function toPage(o: Outline, id: string, { showDone, contents, now = new Date() }: PageOptions): string {
  const here = new Set([...nodesOnPage(o, id, showDone)].map((n) => n.id));
  const written = new Set<string>();

  const inline = (text: string): string => parseInline(text).map((s) => {
    if (s.syntax) return '';
    // The page is read on another day: no "tomorrow".
    let html = s.date ? `<time>${escapeXml(describeDue(joinDue(s.date, s.repeat), new Date(0), 'en-US'))}</time>` : s.href === undefined ? withContacts(s.text) : escapeXml(s.text);
    for (const style of s.styles) html = `<${TAGS[style]}>${html}</${TAGS[style]}>`;
    if (s.href === undefined) return html;
    const bullet = linkedId(s.href);
    const href = bullet ? (here.has(bullet) ? `#${bullet}` : '') : /^(https?:\/\/|mailto:|tel:)/i.test(s.href) ? s.href : '';
    return href ? `<a href="${escapeXml(href)}">${html}</a>` : html;
  }).join('').replaceAll('&#10;', '<br>');

  const file = (f: FileRef): string => {
    const data = contents(f);
    const name = escapeXml(f.name);
    if (!data) return `<p class="note">${name} is not included</p>`;
    if (data.startsWith('data:image/jpeg')) return `<img src="${data}" alt="${name}">`;
    if (data.startsWith('data:audio/')) return `<audio controls src="${data}" title="${name}"></audio>`;
    return `<p><a download="${name}" href="${data}">${name}</a></p>`;
  };

  const inside = (node: Node, above: readonly string[]): string => {
    const note = node.note && `<p class="note">${inline(node.note)}</p>`;
    const kids = kidsOf(o, node, showDone, above).map((k) => item(k, [...above, node.id])).join('');
    return note + node.files.map(file).join('') + (kids && `<ul>${kids}</ul>`);
  };

  const item = (key: string, above: readonly string[]): string => {
    const node = o.content(key);
    if (!node || !(node.text || node.note || node.files.length || o.children(node.id).length)) return '';
    const text = node.kind === 'code' ? `<pre>${escapeXml(node.text)}</pre>`
      : node.kind === 'quote' ? `<blockquote>${inline(node.text)}</blockquote>`
      : /^h\d$/.test(node.kind) ? `<h${Number(node.kind[1]) + 1}>${inline(node.text)}</h${Number(node.kind[1]) + 1}>`
      : node.kind === 'todo' ? `<label><input type="checkbox"${node.done === null ? '' : ' checked'}><span>${inline(node.text)}</span></label>`
      : inline(node.text);
    const day = isMoments(o, node.parent) ? `<p class="note">${describeDate(formatDate(new Date(node.created)), new Date(0), 'en-US')}</p>` : '';
    // The same bullet can be there more than once. Links lead to the first.
    const anchor = written.has(node.id) ? '' : ` id="${escapeXml(node.id)}"`;
    written.add(node.id);
    return `<li${anchor} class="${node.kind}${node.done === null ? '' : ' done'}">${day}${text}${inside(node, above)}</li>`;
  };

  const page = o.content(id)!;
  written.add(page.id);
  const made = now.toLocaleDateString('en-US', { dateStyle: 'long' });
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; media-src data:; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeXml(plainText(page.text))}</title>
<style>${STYLE}</style>
</head>
<body id="${escapeXml(page.id)}">
<h1>${inline(page.text)}</h1>
${inside(page, [])}
<footer>Made on ${made}</footer>
</body>
</html>
`;
}

const TAGS = { b: 'b', i: 'i', s: 's', hl: 'mark', code: 'code' } as const;

/** Who gets the page may need to call or write at once. Only numbers that are written like one for a phone. */
const CONTACT = /(?<![\w@.+-])([\w.+-]+@[\w-]+(?:\.[\w-]+)+)|(?<![\w.+/-])(\+\d[\d ().-]{7,18}\d|\(\d{3}\) ?\d{3}[ .-]\d{4}|\d{3}[ .-]\d{3}[ .-]\d{4})(?![\w-])/g;
const withContacts = (text: string) =>
  escapeXml(text).replace(CONTACT, (all, mail?: string) => `<a href="${mail ? `mailto:${mail}` : `tel:${unescapeXml(all).replace(/[^\d+]/g, '')}`}">${all}</a>`);

const STYLE = `
body { max-width: 44rem; margin: 0 auto; padding: 1.5rem 1.25rem 3rem; color: #1b272d; background: #fff; font: 1.0625rem/1.5 system-ui, sans-serif; overflow-wrap: anywhere; }
h1, h2, h3, h4 { margin: 0; line-height: 1.25; break-after: avoid; }
h1 { font-size: 1.75rem; } h2 { font-size: 1.375rem; } h3 { font-size: 1.1875rem; } h4 { font-size: 1.0625rem; }
ul { margin: 0; padding-left: 1.375rem; list-style: disc; }
li { margin: 0.3rem 0; }
li:is(.h1, .h2, .h3) { list-style: none; margin: 1.5rem 0 0.5rem -1.375rem; }
li:is(.todo, .quote, .code) { list-style: none; margin-left: -1.375rem; }
li.todo > ul { padding-left: 3.25rem; }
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
