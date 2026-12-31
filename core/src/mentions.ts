import { mentionOf } from './contacts.ts';
import { isMadeAlike } from './id.ts';
import { isMoments } from './lists.ts';
import { linksTo, type Outline } from './outline.ts';
import { says, type Steps } from './search.ts';
import { fold, link, nodeLink, parseInline, tagsIn, titleOf } from './text.ts';
import type { Draft, Node } from './types.ts';

const isWordy = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/** Where a name stands in a text as words of their own, and not in a link, a tag, a date or code. */
function find(text: string, name: string): [number, number] | null {
  let begins = 0;
  for (const { text: piece, syntax, href, tag, mention, date, styles } of parseInline(text)) {
    const start = begins;
    begins += piece.length;
    if (syntax || href !== undefined || tag || mention || date || styles.includes('code')) continue;
    // Without its accents a letter can be shorter, so each one says where it came from.
    const from: number[] = [];
    let plain = '';
    for (let i = 0; i < piece.length; i += String.fromCodePoint(piece.codePointAt(i)!).length) {
      const letter = fold(String.fromCodePoint(piece.codePointAt(i)!));
      for (let k = 0; k < letter.length; k++) from.push(i);
      plain += letter;
    }
    from.push(piece.length);
    for (let at = plain.indexOf(name); at >= 0; at = plain.indexOf(name, at + 1)) {
      if (!isWordy(plain[at - 1]) && !isWordy(plain[at + name.length])) return [start + from[at]!, start + from[at + name.length]!];
    }
  }
  return null;
}

/** Its name to look for; null when that is no name. For a list of the app and for a day, too: "notes" and "today" are only words. */
function nameToFind(o: Outline, id: string): string | null {
  const name = fold(titleOf(o.get(id)?.text ?? ''));
  return isMadeAlike(id) || (name.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 3 ? null : name;
}

/** Makes a link of the first place where a bullet mentions another one by its name. Nothing when it doesn't, or has a link already. */
export function linkMention(o: Outline, { id: from }: Node, id: string): Draft[] {
  const [name, node] = [nameToFind(o, id), o.get(from)];
  if (!name || !node || o.isDeleted(from) || linksTo(node, id)) return [];
  for (const f of ['text', 'note'] as const) {
    // Code shows no links, and the name of a list or a day is the app's.
    if (f === 'text' && (node.kind === 'code' || isMadeAlike(from))) continue;
    const at = find(node[f], name);
    if (at) return [{ t: 'text', id: from, f, base: node[f], v: node[f].slice(0, at[0]) + link(node[f].slice(...at), nodeLink(id)) + node[f].slice(at[1]) }];
  }
  return [];
}

/** A person's whole tag, including a surname if the page has one. Tags stay tags. */
function tagged(node: Node, tag: string): boolean {
  const has = (text: string) => tagsIn(text).some((t) => fold(t) === tag);
  return (node.kind !== 'code' && has(node.text)) || has(node.note);
}

/** The bullets that mention another one without a link to it. Not those in it: there, everything is about it. */
export function* mentioning(o: Outline, id: string): Steps<Node[]> {
  const name = nameToFind(o, id);
  const tag = isMoments(o, id) ? fold(mentionOf(titleOf(o.get(id)!.text))) : '';
  const found: Node[] = [];
  if (name || tag) for (const node of o.walk()) {
    const explicit = tag && says(node, tag) && tagged(node, tag);
    if (!node.mirrorOf && (explicit || (name && says(node, name))) && !o.isInside(node.id, id)) {
      if (explicit ? !linksTo(node, id) : linkMention(o, node, id).length) found.push(node);
    }
    yield;
  }
  return found;
}
