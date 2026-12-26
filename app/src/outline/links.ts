import { isSearch, linkedId, linksWritten } from '@swanflowy/core';
import { go } from '../address.ts';
import { outline } from '../data/engine.ts';
import { focusLater, TITLE } from '../screen.ts';
import { toast } from '../ui.ts';
import { caretIn } from './caret.ts';
import type { Spot } from './spot.ts';

/** With `write`, the caret goes along to another bullet. */
export function openLink(href: string, write = false) {
  const id = linkedId(href);
  if (id && (!outline.get(id) || outline.isDeleted(id))) toast('That bullet has been deleted');
  else if (id || isSearch(href)) {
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
