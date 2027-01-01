import { fold, hiddenFrom, isAddress, isSearch, isWithin, linkedId, linksWritten, plainText, type Outline, type Steps } from '@swanflowy/core';

export type LinkKind = 'web' | 'outline';
export interface WrittenLink {
  id: string;
  source: string;
  note: string;
  label: string;
  host: string;
  href?: string;
  count: number;
}

const hidden = hiddenFrom({ journal: false });

/** A saved search can be limited to a bullet. A mirror can outlive its original. */
function available(o: Outline, href: string) {
  const id = linkedId(href.split('?')[0]!);
  if (!id) return true;
  const visible = (at: string) => !!o.get(at) && !o.isDeleted(at) && !isWithin(o, at, hidden);
  const original = o.contentId(id);
  return visible(id) && (original === id || visible(original));
}

function excerpt(note: string, words: string) {
  const start = Math.max(0, note.indexOf(words) - 60);
  const end = start + 160;
  return (start ? '…' : '') + note.slice(start, end) + (end < note.length ? '…' : '');
}

/** Only words from the source, never the title at the other end of a link. */
export function* findingLinks(o: Outline, kind: LinkKind, query: string, sourceOf: (id: string) => string): Steps<WrittenLink[]> {
  const web = kind === 'web';
  const mark = web ? '://' : '#/';
  const match = fold(query.trim());
  const found: WrittenLink[] = [];
  for (const node of o.walk()) {
    yield;
    if (node.mirrorOf || !(node.text.includes(mark) || node.note.includes(mark)) || isWithin(o, node.id, hidden)) continue;
    const repeated = new Map<string, WrittenLink>();
    let source, note;
    for (const field of ['text', 'note'] as const) {
      const text = node[field];
      if ((field === 'text' && node.kind === 'code') || !text.includes(mark)) continue;
      for (const { href, start, end } of linksWritten(text)) {
        if (web ? !isAddress(href) : !linkedId(href) && !isSearch(href)) continue;
        const host = web ? new URL(href).host : '';
        const words = plainText(text.slice(start, end));
        const label = (words === href ? host : words.trim()) || host || 'Link';
        source ??= sourceOf(node.id);
        if (match && !fold(label + '\n' + host + '\n' + source).includes(match)) continue;
        const key = href + ' ' + label;
        const earlier = repeated.get(key);
        if (earlier) {
          earlier.count++;
          continue;
        }
        note ??= plainText(node.note);
        const row = {
          id: node.id, source, note: excerpt(note, words), label, host, count: 1,
          href: web || available(o, href) ? href : undefined,
        };
        repeated.set(key, row);
        found.push(row);
      }
    }
  }
  return found;
}
