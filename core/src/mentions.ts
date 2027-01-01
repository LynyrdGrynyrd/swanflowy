import { mentionOf } from './contacts.ts';
import { isMadeAlike } from './id.ts';
import { hiddenFrom, isMoments, isWithin } from './lists.ts';
import { linksTo, type Outline } from './outline.ts';
import { says, type Steps } from './search.ts';
import { fold, link, linksWritten, nodeLink, parseInline, tagsIn, titleOf } from './text.ts';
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

const hidden = hiddenFrom({ journal: false });

/** Update exact link labels, never moving a private name to a less private place. */
export function renameLinks(o: Outline, id: string, before: string, after: string): Draft[] {
  const target = o.get(id);
  // A title that refers to itself has no stable label.
  if (!target || !before || !after || isMadeAlike(id) || target.kind === 'code' || linksTo(target, id) || o.isDeleted(id)) return [];
  // Even a link in the same private list can be moved elsewhere by an offline
  // device before these edits arrive. Never copy a hidden title automatically.
  if (isWithin(o, id, hidden)) return [];
  const linked = o.linkedFrom(id);
  if (!linked.length) return [];
  const old = titleOf(before);
  const name = titleOf(after);
  if (!old || !name || name === old) return [];
  const to = nodeLink(id);
  const was = `[${old}](${to})`;
  const now = link(name, to);
  const edits: Draft[] = [];
  for (const n of linked) {
    for (const f of ['text', 'note'] as const) {
      const base = n[f];
      if (!base.includes(was) || (f === 'text' && (n.kind === 'code' || isMadeAlike(n.id)))) continue;
      let v = '';
      let at = 0;
      for (const { start, end, href } of linksWritten(base)) {
        if (href !== to || base.slice(start, end) !== was) continue;
        v += base.slice(at, start) + now;
        at = end;
        if (v.length > 1_000_000) break;
      }
      v += base.slice(at);
      if (v !== base && v.length <= 1_000_000) edits.push({ t: 'text', id: n.id, f, base, v });
    }
  }
  return edits;
}
