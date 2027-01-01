import { formatDate, joinDue } from './dates.ts';
import { escapeXml, toText, unescapeXml } from './formats.ts';
import { isMoments, listedChildren, momentDay } from './moments.ts';
import type { Outline } from './outline.ts';
import { describeDue, linkedId, parseInline } from './text.ts';
import type { FileRef, Node } from './types.ts';

/** The bullets of a page as it is shared: everything in it, folded or not. */
export function* nodesOnPage(o: Outline, id: string, showDone: boolean, above: readonly string[] = []): Generator<Node> {
  for (const { node } of placesOnPage(o, id, showDone, above)) yield node;
}

/** A mirror can be on a page of moments even when the original is elsewhere. */
function* placesOnPage(o: Outline, id: string, showDone: boolean, above: readonly string[]): Generator<{ node: Node; parent: string }> {
  const node = o.content(id);
  if (!node) return;
  yield { node, parent: o.get(id)!.parent };
  for (const kid of kidsOf(o, node, showDone, above)) yield* placesOnPage(o, kid, showDone, [...above, node.id]);
}

/** Whether browsers show it as a picture. */
export const isPicture = (type: string) => /^image\/(png|jpeg|gif|webp|avif|bmp|svg\+xml)$/.test(type);

/** Characters that are not allowed in the name of a file everywhere, or that hide what it is. */
export const fileName = (name: string) => name.replace(/[/\\:*?"<>|\p{C}]/gu, '_');

/**
 * The files of a page, each once, and what they are called in a folder: by the day of their bullet, and in the order of the
 * page. The number keeps apart two with the same name.
 */
export function filesOnPage(o: Outline, id: string, showDone: boolean): Map<string, { ref: FileRef; name: string }> {
  const files = new Map<string, { ref: FileRef; name: string }>();
  for (const { node, parent } of placesOnPage(o, id, showDone, [])) {
    for (const ref of node.files) {
      if (files.has(ref.hash)) continue;
      const [, start, ending = ''] = /^(.*?)(\.\w{1,8})?$/s.exec(fileName(ref.name))!;
      const day = isMoments(o, parent) ? momentDay(node) : formatDate(new Date(node.created));
      const name = `${day} ${String(files.size + 1).padStart(3, '0')} ${[...start!].slice(0, 50).join('')}${ending}`;
      // Windows drops these at the end, and then does not find the file.
      files.set(ref.hash, { ref, name: name.replace(/[. ]+$/, '') });
    }
  }
  return files;
}

export const isTable = (o: Outline, id: string | undefined) => id !== undefined && o.get(id)?.view === 'table';
/** A mirror can be inside of its own original, where it would never end. Of a table, the header and the cells always stay. */
export const kidsOf = (o: Outline, node: Node, showDone: boolean, above: readonly string[]) =>
  (above.includes(node.id) ? [] : listedChildren(o, node.id).filter((k, i) => showDone || o.content(k)?.done === null || (!i && isTable(o, node.id)) || isTable(o, above.at(-1))));

/** Rows of a table. `write` gives the words of a cell, and with `all` also what is in it. What is in a row are its other cells. */
export function toTable(o: Outline, lines: readonly string[], above: readonly string[], write: (node: Node, above: readonly string[], all: boolean) => string, mark = ''): string {
  const rows = lines.flatMap((id) => {
    const line = o.content(id);
    return line ? [[write(line, above, false), ...kidsOf(o, line, true, above).map((k) => write(o.content(k) ?? o.get(k)!, [...above, line.id], true))]] : [];
  });
  const width = Math.max(...rows.map((r) => r.length));
  const cells = (row: string[], tag: string) => Array.from({ length: width }, (_, i) => `<${tag}>${row[i] ?? ''}</${tag}>`).join('');
  return `<table${mark && ` ${mark}`}>${rows.map((row, i) => `<tr>${cells(row, i ? 'td' : 'th')}</tr>`).join('')}</table>`;
}

/** The words of a bullet with their marks, dates and links. `here` are the bullets on the same page, which a link can lead to. */
export const inWeb = (text: string, here?: ReadonlySet<string>): string => parseInline(text).map((s) => {
  if (s.syntax) return '';
  // It is read on another day: no "tomorrow".
  let html = s.date ? `<time>${escapeXml(describeDue(joinDue(s.date, s.repeat), new Date(0), 'en-US'))}</time>` : s.href === undefined ? withContacts(s.text) : escapeXml(s.text);
  for (const style of s.styles) html = `<${TAGS[style]}>${html}</${TAGS[style]}>`;
  if (s.href === undefined) return html;
  const bullet = linkedId(s.href);
  const href = bullet ? (here?.has(bullet) ? `#${bullet}` : '') : /^(https?:\/\/|mailto:|tel:)/i.test(s.href) ? s.href : '';
  return href ? `<a href="${escapeXml(href)}">${html}</a>` : html;
}).join('').replaceAll('&#10;', '<br>');

/**
 * What says that a list on the clipboard belongs to the plain text next to it: the length of that text. Another editor may
 * keep the mark, but it writes a text of its own. Pasted here, the text is better than the list: it has to-dos, dates and notes.
 */
export const markOf = (text: string) => `data-swanflowy="${text.length}"`;

/** Bullets with everything inside them as a nested list, to paste into a document or a mail. A table, or rows of one, stay a table. */
export function toList(o: Outline, ids: readonly string[]): string {
  const write = (node: Node, above: readonly string[], all: boolean): string => {
    const box = node.done !== null ? '☑ ' : node.kind === 'todo' ? '☐ ' : '';
    const text = node.kind === 'code' ? `<code>${escapeXml(node.text).replaceAll('&#10;', '<br>')}</code>`
      : /^h\d$/.test(node.kind) ? `<b>${inWeb(node.text)}</b>`
      : inWeb(node.text);
    return `${box}${text}${node.note && `<br>${inWeb(node.note)}`}${all ? inside(node, above) : ''}`;
  };
  const list = (ids: readonly string[], above: readonly string[], mark = '') =>
    `<ul${mark && ` ${mark}`}>${ids.map((id) => o.content(id)).map((node) => (node ? `<li>${write(node, above, true)}</li>` : '')).join('')}</ul>`;
  const inside = (node: Node, above: readonly string[], mark?: string): string => {
    const kids = kidsOf(o, node, true, above);
    if (!kids.length) return '';
    return isTable(o, node.id) ? toTable(o, kids, [...above, node.id], write, mark) : list(kids, [...above, node.id], mark);
  };
  const mark = markOf(toText(o, ids));
  if (ids.length && ids.every((id) => isTable(o, o.get(id)?.parent))) return toTable(o, ids, [], write, mark);
  // On its own it is not in a list: spreadsheets would not find it there.
  const only = ids.length === 1 ? o.content(ids[0]!) : undefined;
  if (only?.view === 'table' && o.children(only.id).length) return `${(only.text || only.note) && `<p>${write(only, [], false)}</p>`}${inside(only, [], mark)}`;
  return list(ids, [], mark);
}

const TAGS = { b: 'b', i: 'i', s: 's', hl: 'mark', code: 'code' } as const;

/** Who gets the page may need to call or write at once. Only numbers that are written like one for a phone. */
const CONTACT = /(?<![\w@.+-])([\w.+-]+@[\w-]+(?:\.[\w-]+)+)|(?<![\w.+/-])(\+\d[\d ().-]{7,18}\d|\(\d{3}\) ?\d{3}[ .-]\d{4}|\d{3}[ .-]\d{3}[ .-]\d{4})(?![\w-])/g;
const withContacts = (text: string) =>
  escapeXml(text).replace(CONTACT, (all, mail?: string) => `<a href="${mail ? `mailto:${mail}` : `tel:${unescapeXml(all).replace(/[^\d+]/g, '')}`}">${all}</a>`);
