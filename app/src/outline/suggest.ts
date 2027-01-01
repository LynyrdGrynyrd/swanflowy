import { Plus } from 'lucide-react';
import {
  addTo, describeDue, describeTime, findingBullets, finish, fold, formatDate, link, LOOK_UPS, mentionOf, nodeLink, NOTES, parseDue, PRIVATE, respelling, splitDue, tagsIn,
  type Node, type Row, type TextField,
} from '@swanflowy/core';
import { hasContacts, known } from '../appointments.ts';
import { outline } from '../data/engine.ts';
import { askForLookUps, lookUps } from '../lookups.ts';
import { notesInTrash, RESTORE_NOTES } from '../panels/notesDestination.ts';
import { inPieces } from '../pieces.ts';
import { run, suggest, type Suggestion } from '../screen.ts';
import { say, toast, ui } from '../ui.ts';
import { replaceText } from './actions.ts';
import { caretIn, caretRect } from './caret.ts';
import { commandsFor } from './commands.ts';
import { labelOf, nameOf, pathOf } from './names.ts';
import { mirrorInto } from './place.ts';
import { activeSpot, type Spot } from './spot.ts';

export const LINK_TRIGGER = /\[\[([^[\]]*)$/;
export const TAG_TRIGGER = /(?:^|[\s(])(#[\p{L}\p{N}_:-]*)$/u;
export const AT_TRIGGER = /(?:^|[\s(])@([^\s@][^@]{0,40}|)$/;

const hide = () => suggest.get().items.length && suggest.set({ items: [] });
/** The text that the open list was made for. */
let madeFor = { key: '', id: '', field: 'text' as TextField, text: '', at: 0, leave: undefined as (() => void) | undefined };
/**
 * What is picked goes to a place in that text. When it changes in another way, by an undo or on another device, or the caret
 * goes somewhere else, the list is over.
 */
export function checkSuggest() {
  if (!suggest.get().items.length || suggest.get().box) return;
  const spot = activeSpot();
  const caret = spot && caretIn(spot.el);
  const isElsewhere = caret && (spot.row.key !== madeFor.key || spot.field !== madeFor.field || caret.start !== madeFor.at || caret.end !== madeFor.at);
  if (outline.get(madeFor.id)?.[madeFor.field] !== madeFor.text) return hide();
  if (isElsewhere) {
    const leave = spot.row.key !== madeFor.key && !suggest.get().chosen && madeFor.leave;
    hide();
    if (leave) leave();
  }
}
let stopSpelling: (() => void) | undefined;
let checkingLookUps: Promise<void> | undefined;
let contacts: typeof import('../contacts.ts') | undefined;

/** The commands besides those of the strips that leave the caret where it is and show what they did only to the eye. */
const QUIET = ['star', 'board', 'table', 'expand', 'collapse'];

/** This runs for every letter; bullets are replaced when they change, so what was read stays true. */
const read = new WeakMap<Node, string[]>();
function tagsOf(node: Node): string[] {
  let tags = read.get(node);
  if (!tags) read.set(node, (tags = [...tagsIn(node.text), ...tagsIn(node.note)]));
  return tags;
}

export function countTags(sign: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const node of sign === '@' ? outline.walkMarked() : outline.walkTagged()) {
    for (const tag of tagsOf(node)) if (tag.startsWith(sign)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return counts;
}

export const matchingTags = (typed: string, counts: Map<string, number>) => {
  const want = fold(typed);
  return [...counts].filter(([t]) => fold(t).startsWith(want) && t !== typed).sort((a, b) => b[1] - a[1]).slice(0, 7);
};

/** Leave a name like Tom to its owner. The new mention itself is already in the counts. */
function isName(word: string): boolean {
  const want = fold(word);
  for (const sign of ['@', '#']) {
    for (const [tag, count] of countTags(sign)) {
      if ((count > 1 || tag !== `@${word}`) && fold(tag.slice(1)) === want) return true;
    }
  }
  // While the first contacts are on their way, leave the word as typed.
  if (!hasContacts()) return false;
  const people = known.get().contacts;
  return !people || people.some(({ name }) => fold(mentionOf(name).slice(1)).split('_').includes(want));
}

export function updateSuggest(spot: Spot | null, { linkUndoKey, spaced = !linkUndoKey, finishDate = false }: { linkUndoKey?: symbol; spaced?: boolean; finishDate?: boolean } = {}) {
  stopSpelling?.();
  stopSpelling = undefined;
  if (!spot) return suggest.get().box ? undefined : hide();
  const { el, row, field } = spot;
  const caret = caretIn(el);
  if (!caret || caret.start !== caret.end) return hide();
  const text = outline.get(row.cid)?.[field] ?? '';
  const before = text.slice(0, caret.start);
  const at = caret.start;
  const put = (from: number, insert: string) => () => outline.oneUndo(() => replaceText(row, field, from, at, insert, { spaced }), linkUndoKey);
  const pickDate = (start: number) => ui.set({ datePicker: { key: row.key, field, seen: text, start, end: at, date: null, repeat: null } });
  let items: Suggestion[] = [];
  /** What the list has in it after this. */
  let shown: Suggestion[] | undefined;
  let m: RegExpMatchArray | null;
  // After a complete tag or a bare slash, Enter starts a bullet unless an arrow chose a suggestion.
  let complete = false;
  let leave: (() => void) | undefined;

  if ((m = before.match(LINK_TRIGGER)) || (field === 'text' && (m = before.match(/\(\(([^()]*)$/)))) {
    const from = m.index!;
    const mirror = m[0].startsWith('((');
    const find = (words: string) => findingBullets(outline, words, 8, (n) => n.id !== row.cid && (!mirror || !outline.isInside(row.id, n.id)));
    const offer = (n: Node) => ({
      label: nameOf(n.id), detail: pathOf(n.id),
      pick: mirror ? () => mirrorHere(row, from, at, n.id)
        : put(from, link(labelOf(n.id), nodeLink(n.id))),
    });
    const found = finish(find(m[1]!));
    items = found.map(offer);
    if (m[0] === '[[') checkingLookUps ??= askForLookUps()?.finally(() => { checkingLookUps = undefined; });
    // Code has [[ too, and what begins with a space is no name.
    const name = m[1]!.trim();
    if (!mirror && outline.get(row.cid)!.kind !== 'code' && /^\S.{0,79}$/.test(m[1]!)) {
      // Agents read the notes. What is written on the private page keeps its names there.
      const list = outline.isInside(row.cid, PRIVATE) ? PRIVATE : NOTES;
      if ((list !== NOTES || !notesInTrash()) && !items.some((i) => fold(i.label) === fold(name))) {
        items.push({
          label: `New page “${name}”`, icon: Plus, detail: nameOf(list),
          pick: () => {
            // Another device can delete Notes while the suggestions are open.
            if (list === NOTES && notesInTrash()) return toast(RESTORE_NOTES);
            const { drafts, ids } = addTo(outline, list, [{ text: name, children: [] }]);
            outline.oneUndo(() => replaceText(row, field, from, at, link(name, nodeLink(ids[0]!)), { first: drafts, spaced }), linkUndoKey);
          },
        });
      }
      let rest = items;
      const withFind = () => {
        const apps = lookUps();
        return !apps.length ? rest : [...rest, {
          label: `Find “${name}”`, detail: `in ${apps.map((id) => LOOK_UPS[id]).join(', ')}`,
          pick: () => void import('./lookUp.ts').then((it) => it.lookUp(spot, before, name, apps, (link) => put(from, link)()), () => toast('Can’t reach the server')),
        }];
      };
      items = withFind();
      // On a large outline this can finish later. Leave an explicit choice made with the arrows alone.
      function* corrected() {
        const instead = yield* respelling(outline, name, row.cid);
        return instead ? yield* find(instead) : [];
      }
      if (!found.length) stopSpelling = inPieces(corrected(), (matches) => {
        if (!matches.length || (shown && (suggest.get().items !== shown || suggest.get().chosen))) return;
        rest = [...matches.map(offer), ...rest];
        items = withFind();
        if (shown) suggest.set({ items: shown = items });
      });
      // The answer can come after the last letter, and say something else than last time. Only change the list that is still open,
      // and take nothing away: Enter would then do something else than what was chosen.
      void checkingLookUps?.then(() => {
        const now = withFind();
        if (suggest.get().items === shown && now !== rest && now.at(-1)!.detail !== items.at(-1)?.detail) suggest.set({ items: shown = now });
      });
    }
  } else if ((m = before.match(TAG_TRIGGER))) {
    const typed = m[1]!;
    const counts = countTags('#');
    complete = counts.get(typed)! > 1;
    items = matchingTags(typed, counts).map(([tag, n]) => ({ label: tag, detail: String(n), pick: put(at - typed.length, tag) }));
  // Before the dates, which can have spaces in them: "@every friday 9am /priority".
  } else if ((m = before.match(/(?:^|\s)\/(?!\s)([a-z0-9 -]{0,16})$/i))) {
    const typed = m[1]!.toLowerCase();
    complete = !typed;
    const from = at - typed.length - 1;
    // A command may finish later, when a date or a place is chosen.
    const undoKey = Symbol();
    items = commandsFor([row], undoKey)
      .filter((c) => !c.current && (field === 'text' || c.id === 'date' || c.id === 'file'))
      .filter((c) => c.label.toLowerCase().includes(typed.trim()) || c.words?.includes(typed.trim()))
      .sort((a, b) => Number(b.label.toLowerCase().startsWith(typed)) - Number(a.label.toLowerCase().startsWith(typed)))
      .slice(0, typed ? 8 : 30)
      .map((c) => ({
        label: c.label, icon: c.icon, detail: matchMedia('(pointer: coarse)').matches ? undefined : c.keys,
        pick: () => outline.oneUndo(() => {
          if (field === 'note' && c.id === 'date') return pickDate(from);
          const v = at === text.length ? text.slice(0, from).replace(/ $/, '') : text.slice(0, from) + text.slice(at);
          if (!run([{ t: 'text', id: row.cid, f: field, base: text, v }], { id: row.id, key: row.key, field, at: Math.min(from, v.length) })) return;
          c.run([row]);
          if (c.strip || QUIET.includes(c.id)) say(c.label);
        }, undoKey),
      }));
    if ('time'.startsWith(typed.trim())) {
      const time = { label: 'Time', pick: () => replaceText(row, field, from, at, describeTime(formatDate(new Date(), true))) };
      if (typed.length > 1) items.unshift(time);
      else items.push(time);
    }
  } else if ((m = before.match(AT_TRIGGER))) {
    const typed = m[1]!;
    const from = at - typed.length - 1;
    const now = new Date();
    const dates = typed ? [typed] : ['today', 'tomorrow', 'next week'];
    // The space after @friday finishes the day. Another after 5pm can still add a time.
    const finished = finishDate && /^(?:\d{4}-\d\d-\d\d )?\S+\s$/.test(typed);
    for (const d of dates) {
      let word = d.trimEnd();
      let value = parseDue(word, now);
      // Keep punctuation in the sentence unless it belongs to the time, as in 5p.m.
      if (!value && finished) {
        word = word.replace(/[.,!?;:)\]}…'’"”]+$/, '');
        value = parseDue(word, now);
      }
      if (!value || value === word) continue;
      if (finished) {
        const code = outline.get(row.cid)?.kind === 'code' || before.split('`').length % 2 === 0;
        if (!code && !isName(word)) replaceText(row, field, from, at, `@${value}${typed.slice(word.length)}`, { spaced: false });
        return hide();
      }
      // Leaving for another bullet finishes a newly typed date without moving focus back.
      if (finishDate && /^\S+$/.test(typed) && !/^\S/.test(text.slice(at)) && before.split('`').length % 2) leave = () => {
        if (el.isConnected && !outline.isDeleted(row.cid) && outline.get(row.cid)?.kind !== 'code' && !isName(word)) {
          run([{ t: 'text', id: row.cid, f: field, base: text, v: text.slice(0, from) + '@' + value + text.slice(at) }]);
        }
      };
      items.push({ label: describeDue(value, now), detail: splitDue(value).date, pick: put(from, `@${value}`) });
    }
    if (!typed) items.push({ label: 'Pick a date…', pick: () => pickDate(from) });
    const counts = countTags('@');
    complete = counts.get(`@${typed}`)! > 1;
    if (!typed.includes(' ')) items.push(...matchingTags(`@${typed}`, counts).map(([tag, n]) => ({ label: tag, detail: String(n), pick: put(from, tag) })));
    if (typed && hasContacts()) {
      const found = contacts?.offers(typed, items);
      const toItem = (it: { label: string; detail?: string }): Suggestion => ({ ...it, isPerson: true, pick: put(from, it.label) });
      if (found) {
        complete ||= found.isWhole;
        items.push(...found.people.map(toItem));
      // The first time they come a moment later. The list may be closed or another one by then, and the caret somewhere else.
      } else void import('../contacts.ts').then(async (it) => {
        contacts = it;
        if (!await it.ready() || activeSpot()?.el !== el || caretIn(el)?.start !== at || outline.get(row.cid)?.[field] !== text) return;
        const { items: open, chosen } = suggest.get();
        if (open !== shown) return;
        // What was chosen with the arrows stays where it is, and they come below it.
        if (chosen && open.length) suggest.set({ items: [...open, ...it.offers(typed, open)!.people.map(toItem)] });
        else updateSuggest(spot, { finishDate });
      }).catch(() => {});
    }
  }
  if (items.length) {
    const rect = caretRect(el);
    madeFor = { key: row.key, id: row.cid, field, text, at, leave };
    suggest.set({ box: undefined, items, index: complete ? -1 : 0, chosen: false, x: rect.left, y: rect.bottom, top: rect.top });
  } else hide();
  shown = suggest.get().items;
}

function mirrorHere(row: Row, from: number, to: number, source: string) {
  const text = outline.get(row.cid)!.text;
  const rest = (text.slice(0, from) + text.slice(to)).trim();
  mirrorInto(row, rest, source);
}

/**
 * Says which of them Enter would take, while the caret stays in the text. That one is a text field and cannot become a
 * combobox for a while: a role is not to change, and only a combobox can say that it is open.
 */
export function pointTo(index: number): (() => void) | undefined {
  const el = suggest.get().box ?? activeSpot()?.el;
  if (!el) return;
  const tie = { 'aria-autocomplete': 'list', 'aria-controls': 'suggestions', ...(index >= 0 && { 'aria-activedescendant': `suggestion-${index}` }) };
  for (const [name, value] of Object.entries(tie)) el.setAttribute(name, value);
  return () => { for (const name of Object.keys(tie)) el.removeAttribute(name); };
}

/** Lets the list react to a key first. Returns whether it did. */
export function suggestKey(key: string): boolean {
  const { items, index } = suggest.get();
  if (!items.length) return false;
  if (key === 'ArrowDown') suggest.set({ index: (index + 1) % items.length, chosen: true });
  else if (key === 'ArrowUp') suggest.set({ index: index <= 0 ? items.length - 1 : index - 1, chosen: true });
  else if (key === 'Enter' && index < 0) {
    hide();
    return false;
  } else if (key === 'Enter' || key === 'Tab') {
    hide();
    items[Math.max(index, 0)]!.pick();
  } else if (key === 'Escape') hide();
  else {
    if (key === 'ArrowLeft' || key === 'ArrowRight') hide();
    return false;
  }
  return true;
}
