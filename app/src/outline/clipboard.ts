import { fromOpml, fromText, toOpml } from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { live, selectedRows } from '../screen.ts';
import { openBox, toast, ui } from '../ui.ts';
import { attachFiles, pasteTrees, removeRows, replaceText, textOf } from './actions.ts';
import { caretIn } from './caret.ts';
import { rowAt, spotOf, type Area } from './spot.ts';

const OPML = 'text/x-opml';

/** Copy, cut and paste, and files that are dropped. */
export function attachClipboard({ on, signal }: Area) {
  const copy = (e: ClipboardEvent) => {
    if (!ui.get().selection || openBox() || (e.target instanceof Element && e.target.closest('input, textarea'))) return;
    const rows = selectedRows();
    if (!rows.length) return;
    e.preventDefault();
    e.clipboardData?.setData('text/plain', textOf(rows));
    // For pasting here: with attachments and all. A copy does not go into the sidebar once more.
    const opml = toOpml(outline, rows.map((r) => r.id));
    e.clipboardData?.setData(OPML, e.type === 'cut' ? opml : opml.replaceAll(' _starred="true"', ''));
    if (e.type === 'cut') removeRows(rows);
    else toast(`Copied ${rows.length} bullet${rows.length > 1 ? 's' : ''}`, undefined, 2000);
  };
  document.addEventListener('copy', copy, { signal });
  document.addEventListener('cut', copy, { signal });

  on('paste', (e) => {
    const spot = spotOf(e.target);
    const data = e.clipboardData;
    if (!spot || !data) return;
    e.preventDefault();
    if (data.files.length) return void attachFiles(spot.row, data.files);
    const opml = data.getData(OPML);
    if (opml && spot.field === 'text' && outline.get(spot.row.cid)!.kind !== 'code') return pasteTrees(spot.row, fromOpml(opml));
    const text = data.getData('text/plain').replace(/\r\n?/g, '\n');
    const caret = caretIn(spot.el);
    if (!text || !caret) return;
    const node = outline.get(spot.row.cid)!;
    if (spot.field === 'text' && node.kind !== 'code' && text.trim().includes('\n')) return pasteTrees(spot.row, fromText(text));
    const isUrl = /^https?:\/\/\S+$/.test(text.trim());
    const picked = node[spot.field].slice(caret.start, caret.end);
    if (isUrl && picked && !/[[\]\n]/.test(picked)) {
      replaceText(spot.row, spot.field, caret.start, caret.end, `[${picked}](${text.trim()})`, false);
    } else {
      const insert = spot.field === 'text' && node.kind !== 'code' ? text.replace(/^\s*\n|\n\s*$/g, '').replace(/\s*\n\s*/g, ' ') : text;
      replaceText(spot.row, spot.field, caret.start, caret.end, insert, false);
    }
  });

  on('dragover', (e) => {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
  });
  on('drop', (e) => {
    const files = e.dataTransfer?.files;
    if (!files?.length) return;
    e.preventDefault();
    const row = rowAt(e.target) ?? live.layout.rows.at(-1);
    if (row) void attachFiles(row, files);
  });
}
