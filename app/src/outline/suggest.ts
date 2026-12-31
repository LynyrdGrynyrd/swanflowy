import { Plus } from 'lucide-react';
import {
  addTo, describeDue, findBullets, fold, link, LOOK_UPS, nodeLink, NOTES, parseDue, PRIVATE, splitDue, tagsIn, type Node, type Row, type TextField,
} from '@swanflowy/core';
import { hasContacts } from '../appointments.ts';
import { outline } from '../data/engine.ts';
import { askForLookUps, lookUps } from '../lookups.ts';
import { run, suggest, type Suggestion } from '../screen.ts';
import { say, toast, ui } from '../ui.ts';
import { replaceText } from './actions.ts';
import { caretIn, caretRect } from './caret.ts';
import { commandsFor } from './commands.ts';
import { labelOf, nameOf, pathOf } from './names.ts';
import { mirrorInto } from './place.ts';
import { activeSpot, type Spot } from './spot.ts';

const hide = () => suggest.get().items.length && suggest.set({ items: [] });
/** The text that the open list was made for. */
let madeFor = { key: '', id: '', field: 'text' as TextField, text: '', at: 0 };
/**
 * What is picked goes to a place in that text. When it changes in another way, by an undo or on another device, or the caret
 * goes somewhere else, the list is over.
 */
export function checkSuggest() {
  if (!suggest.get().items.length) return;
  const spot = activeSpot();
  const caret = spot && caretIn(spot.el);
  const isElsewhere = caret && (spot.row.key !== madeFor.key || spot.field !== madeFor.field || caret.start !== madeFor.at || caret.end !== madeFor.at);
  if (isElsewhere || outline.get(madeFor.id)?.[madeFor.field] !== madeFor.text) hide();
}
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

function countTags(sign: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const node of sign === '@' ? outline.walkMarked() : outline.walkTagged()) {
    for (const tag of tagsOf(node)) if (tag.startsWith(sign)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return counts;
}

const matchingTags = (typed: string, counts: Map<string, number>) => {
  const want = fold(typed);
  return [...counts].filter(([t]) => fold(t).startsWith(want) && t !== typed).sort((a, b) => b[1] - a[1]).slice(0, 7);
};

export function updateSuggest(spot: Spot | null) {
  if (!spot) return hide();
  const { el, row, field } = spot;
  const caret = caretIn(el);
  if (!caret || caret.start !== caret.end) return hide();
  const text = outline.get(row.cid)?.[field] ?? '';
  const before = text.slice(0, caret.start);
  const at = caret.start;
  const put = (from: number, insert: string) => () => replaceText(row, field, from, at, insert);
  let items: Suggestion[] = [];
  /** What the list has in it after this. */
  let shown: Suggestion[];
  let m: RegExpMatchArray | null;
  // After a complete tag or a bare slash, Enter starts a bullet unless an arrow chose a suggestion.
  let complete = false;

  if ((m = before.match(/\[\[([^[\]]*)$/)) || (m = before.match(/\(\(([^()]*)$/))) {
    const from = m.index!;
    const mirror = m[0].startsWith('((');
    items = findBullets(outline, m[1]!, 8, (n) => n.id !== row.cid && (!mirror || !outline.isInside(row.id, n.id))).map((n) => ({
      label: nameOf(n.id), detail: pathOf(n.id),
      pick: mirror ? () => mirrorHere(row, field, from, at, n.id)
        : put(from, link(labelOf(n.id), nodeLink(n.id))),
    }));
    if (m[0] === '[[') checkingLookUps ??= askForLookUps()?.finally(() => { checkingLookUps = undefined; });
    // Code has [[ too, and what begins with a space is no name.
    const name = m[1]!.trim();
    if (!mirror && outline.get(row.cid)!.kind !== 'code' && /^\S.{0,79}$/.test(m[1]!)) {
      // Agents read the notes. What is written on the private page keeps its names there.
      const list = outline.isInside(row.cid, PRIVATE) ? PRIVATE : NOTES;
      if (!items.some((i) => fold(i.label) === fold(name))) {
        items.push({
          label: `New page “${name}”`, icon: Plus, detail: nameOf(list),
          pick: () => {
            const { drafts, ids } = addTo(outline, list, [{ text: name, children: [] }]);
            replaceText(row, field, from, at, link(name, nodeLink(ids[0]!)), { first: drafts });
          },
        });
      }
      const rest = items;
      const withFind = () => {
        const apps = lookUps();
        return !apps.length ? rest : [...rest, {
          label: `Find “${name}”`, detail: `in ${apps.map((id) => LOOK_UPS[id]).join(', ')}`,
          pick: () => void import('./lookUp.ts').then((it) => it.lookUp(spot, before, name, apps, (link) => put(from, link)()), () => toast('Can’t reach the server')),
        }];
      };
      items = withFind();
      // The answer can come after the last letter, and say something else than last time. Only change the list that is still open,
      // and take nothing away: Enter would then do something else than what was chosen.
      void checkingLookUps?.then(() => {
        const now = withFind();
        if (suggest.get().items === shown && now !== rest && now.at(-1)!.detail !== items.at(-1)?.detail) suggest.set({ items: now });
      });
    }
  } else if ((m = before.match(/(?:^|[\s(])(#[\p{L}\p{N}_:-]*)$/u))) {
    const typed = m[1]!;
    const counts = countTags('#');
    complete = counts.get(typed)! > 1;
    items = matchingTags(typed, counts).map(([tag, n]) => ({ label: tag, detail: String(n), pick: put(at - typed.length, tag) }));
  // Before the dates, which can have spaces in them: "@every friday 9am /priority".
  } else if (field === 'text' && (m = before.match(/(?:^|\s)\/(?!\s)([a-z0-9 -]{0,16})$/i))) {
    const typed = m[1]!.toLowerCase();
    complete = !typed;
    const from = at - typed.length - 1;
    // A command may finish later, when a date or a place is chosen.
    const undoKey = Symbol();
    items = commandsFor([row], undoKey)
      .filter((c) => !c.current)
      .filter((c) => c.label.toLowerCase().includes(typed.trim()) || c.words?.includes(typed.trim()))
      .sort((a, b) => Number(b.label.toLowerCase().startsWith(typed)) - Number(a.label.toLowerCase().startsWith(typed)))
      .slice(0, typed ? 8 : 30)
      .map((c) => ({
        label: c.label, icon: c.icon, detail: matchMedia('(pointer: coarse)').matches ? undefined : c.keys,
        pick: () => outline.oneUndo(() => {
          const v = (text.slice(0, from) + text.slice(at)).trimEnd();
          if (!run([{ t: 'text', id: row.cid, f: 'text', base: text, v }], { id: row.id, key: row.key, at: from })) return;
          c.run([row]);
          if (c.strip || QUIET.includes(c.id)) say(c.label);
        }, undoKey),
      }));
  } else if ((m = before.match(/(?:^|[\s(])@([^\s@][^@]{0,40}|)$/))) {
    const typed = m[1]!;
    const from = at - typed.length - 1;
    const now = new Date();
    const dates = typed ? [typed] : ['today', 'tomorrow', 'next week'];
    if (!/^\d{4}-\d{2}-\d{2}/.test(typed) || / every/.test(typed)) {
      for (const d of dates) {
        const value = parseDue(d, now);
        if (value && value !== typed) items.push({ label: describeDue(value, now), detail: splitDue(value).date, pick: put(from, `@${value}`) });
      }
      if (!typed) items.push({ label: 'Pick a date…', pick: () => ui.set({ datePicker: { key: row.key, field, seen: outline.get(row.cid)![field], start: from, end: at, date: null, repeat: null } }) });
    }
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
        else updateSuggest(spot);
      }).catch(() => {});
    }
  }
  if (items.length) {
    const rect = caretRect(el);
    madeFor = { key: row.key, id: row.cid, field, text, at };
    suggest.set({ items, index: complete ? -1 : 0, chosen: false, x: rect.left, y: rect.bottom, top: rect.top });
  } else hide();
  shown = suggest.get().items;
}

function mirrorHere(row: Row, field: TextField, from: number, to: number, source: string) {
  if (field !== 'text') return toast('Mirrors go in a bullet of their own, not in a note');
  const text = outline.get(row.cid)!.text;
  const rest = (text.slice(0, from) + text.slice(to)).trim();
  mirrorInto(row, rest, source);
}

/**
 * Says which of them Enter would take, while the caret stays in the text. That one is a text field and cannot become a
 * combobox for a while: a role is not to change, and only a combobox can say that it is open.
 */
export function pointTo(index: number): (() => void) | undefined {
  const el = activeSpot()?.el;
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
