import { isSearch, link, linkedId, linksWritten } from '@swanflowy/core';
import { go } from '../address.ts';
import { outline } from '../data/engine.ts';
import { focusLater, TITLE } from '../screen.ts';
import { toast, type PickerRequest } from '../ui.ts';
import { replaceText } from './actions.ts';
import { caretIn, selectedWords } from './caret.ts';
import type { Spot } from './spot.ts';

/** Keep the exact words and their place while the picker has the focus. */
export function linkPicker({ el, row, field }: Spot): PickerRequest | false | undefined {
  const caret = caretIn(el);
  if (!caret || caret.start === caret.end || !el.isContentEditable) return;
  if (field === 'text' && outline.get(row.cid)?.kind === 'code') return;
  const text = el.textContent!;
  let selection = selectedWords(text, caret);
  if (selection) {
    const { start, end } = selection;
    // Editing a link changes the whole destination, even with just part of its label selected.
    const old = linksWritten(text).find((it) => it.start <= start && end <= it.end && text[it.start] === '[');
    if (old) selection = { start: old.start, end: old.end, words: text.slice(old.start + 1, text.indexOf('](', old.start)) };
  }
  if (!selection || /[[\]\n]/.test(selection.words)) {
    toast('Select just the words to link.');
    return false;
  }
  const { start, end, words } = selection;
  return { mode: 'link', ids: [row.cid], insert: (href) => {
    if (outline.get(row.cid)?.[field] !== text || outline.isDeleted(row.cid)) return toast('The text changed. Select the words again.');
    replaceText(row, field, start, end, link(words, href), { spaced: false });
  } };
}

/** With `write`, the caret goes along to another bullet. */
export function openLink(href: string, write = false, newTab = false) {
  const id = linkedId(href);
  if (id && (!outline.get(id) || outline.isDeleted(id))) toast('That bullet has been deleted');
  else if (id || isSearch(href)) {
    if (newTab) return void window.open(href, '_blank', 'noopener');
    go(href);
    if (id && write) focusLater({ id: TITLE, key: TITLE, at: 'end' });
  } else if (!/^(https?:|mailto:|tel:)/i.test(href)) toast('Only web, mail and phone links can be opened');
  else if (!URL.canParse(href)) toast('There is a mistake in this address');
  else window.open(href, '_blank', 'noopener');
}

/** Without a mouse: the link that the caret is in, or else the only one of the bullet. */
export function openLinkAt({ el, row, field }: Spot) {
  const node = outline.get(row.cid)!;
  const [text, note] = [node.kind === 'code' ? [] : linksWritten(node.text), linksWritten(node.note)];
  const at = caretIn(el)?.start ?? 0;
  const all = [...text, ...note];
  const link = (field === 'text' ? text : note).find(({ start, end }) => at >= start && at <= end) ?? (all.length === 1 ? all[0] : undefined);
  if (link) openLink(link.href, true);
  else toast(all.length ? 'There are several links. Put the cursor in the one to open.' : 'There is no link in this bullet');
}
