import { fromOpml, fromText, markOf, oneLine, toList, toOpml, type Draft } from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { hasMod, isTyping } from '../keys.ts';
import { isTitle, live, placeOf, selectedRows } from '../screen.ts';
import { openBox, toast, ui } from '../ui.ts';
import { attachFiles, fillDown, pasteTrees, removeSelected, replaceText, textOf } from './actions.ts';
import { caretIn } from './caret.ts';
import { rowAt, spotOf, type Area } from './spot.ts';
import { fromWebPage } from './webpage.ts';

const OPML = 'text/x-opml';
const inline = (text: string) => oneLine(text.replace(/^\s*\n|\n\s*$/g, ''));

/** Copy, cut and paste, and files that are dropped. */
export function attachClipboard({ on, signal }: Area) {
  const copy = (e: ClipboardEvent) => {
    if (!ui.get().selection || openBox() || isTyping(e.target)) return;
    const rows = selectedRows();
    if (!rows.length) return;
    e.preventDefault();
    e.clipboardData?.setData('text/plain', textOf(rows));
    e.clipboardData?.setData('text/html', toList(outline, rows.map((r) => r.id)));
    // For pasting here: with attachments and all. A copy does not go into the sidebar once more.
    let opml = toOpml(outline, rows.map((r) => r.id));
    if (e.type === 'cut') {
      removeSelected(rows);
      // By that time, pasting finds what went into the trash just now.
      opml = opml.replace('<body>', `<body cut="${outline.trash(true)[0]?.deleted}">`);
    } else {
      opml = opml.replaceAll(' _starred="true"', '');
      toast(`Copied ${rows.length} bullet${rows.length > 1 ? 's' : ''}`, undefined, 2000);
    }
    e.clipboardData?.setData(OPML, opml);
  };
  document.addEventListener('copy', copy, { signal });
  document.addEventListener('cut', copy, { signal });

  // The paste event itself doesn't say whether Shift was held.
  let asText = false;
  on('keydown', (e) => { asText = hasMod(e) && e.shiftKey && e.key.toLowerCase() === 'v'; });
  on('keyup', () => { asText = false; });
  on('paste', (e) => {
    const literal = asText;
    asText = false;
    const spot = spotOf(e.target);
    const data = e.clipboardData;
    if (!spot || !data) return;
    e.preventDefault();
    const html = data.getData('text/html');
    const text = data.getData('text/plain').replace(/\r\n?/g, '\n');
    // Word and Excel add a picture of the text to it.
    if (data.files.length && !(html && text.trim())) return void attachFiles(spot.row, data.files);
    const node = outline.get(spot.row.cid)!;
    // Notes and code take the text as it is.
    const isLine = spot.field === 'text' && node.kind !== 'code';
    const caret = caretIn(spot.el);
    if (literal && text && caret) {
      if (isLine && text.trim().includes('\n')) {
        const lines = text.split('\n').filter((s) => s.trim());
        return pasteTrees(spot.row, lines.map((text) => ({ text, children: [] })), caret);
      }
      return void replaceText(spot.row, spot.field, caret.start, caret.end, isLine ? inline(text) : text, { spaced: false });
    }
    const opml = data.getData(OPML);
    if (opml && isLine) return pasteTrees(spot.row, fromOpml(opml), caret, Number(opml.match(/<body cut="(\d+)"/)?.[1]));
    if (isLine && html.includes(markOf(text))) return pasteTrees(spot.row, fromText(text, false, true), caret);
    const isUrl = /^https?:\/\/\S+$/.test(text.trim());
    const place = placeOf(spot.row);
    const copied = isLine && !isUrl ? fromWebPage(html, place !== null) : null;
    // Only what another program calls a column. One of our own can have notes and files, which a cell would not get.
    const column = place && copied?.length === 1 && copied[0]!.view === 'table' && !copied[0]!.text && copied[0]!.children.every((t) => !t.children.length);
    if (column) return fillDown(place, copied[0]!.children.map((t) => t.text ?? ''));
    // Part of a line goes into the line.
    const words = copied?.[0]?.text;
    const isPart = copied ? copied.length === 1 && !copied[0]!.children.length && !words?.includes('\n') : !text.trim().includes('\n');
    if (isLine && !isPart) return pasteTrees(spot.row, copied ?? fromText(text, true), caret);
    if (!(text || words) || !caret) return;
    // One marked line fills the empty bullet in place, keeping any links to it.
    if (isLine && !node.text && !place && !isTitle(spot.row)) {
      const [line] = copied ?? fromText(text, true);
      const first: Draft[] = [];
      if (line?.kind) first.push({ t: 'set', id: node.id, f: 'kind', v: line.kind });
      if (line?.priority) first.push({ t: 'set', id: node.id, f: 'priority', v: line.priority });
      if (line?.done || (line?.kind === 'todo' && node.done !== null)) first.push({ t: 'set', id: node.id, f: 'done', v: line.done ?? null });
      if (first.length || (!copied && line?.text && line.text !== text.trim())) {
        return void replaceText(spot.row, spot.field, 0, 0, line?.text ?? '', { spaced: false, first });
      }
    }
    const picked = node[spot.field].slice(caret.start, caret.end);
    if (isUrl && picked && !/[[\]\n]/.test(picked)) {
      replaceText(spot.row, spot.field, caret.start, caret.end, `[${picked}](${text.trim()})`, { spaced: false });
    } else {
      const plain = isLine ? inline(text) : text;
      const insert = words ? plain.replace(/\S(.*\S)?/, () => words) || words : plain;
      replaceText(spot.row, spot.field, caret.start, caret.end, insert, { spaced: false });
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
