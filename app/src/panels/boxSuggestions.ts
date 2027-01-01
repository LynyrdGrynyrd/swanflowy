import { describeDue, findBullets, link, nodeLink, parseDue, splitDue } from '@swanflowy/core';
import { hasContacts } from '../appointments.ts';
import { outline } from '../data/engine.ts';
import { labelOf, nameOf, pathOf } from '../outline/names.ts';
import { AT_TRIGGER, countTags, LINK_TRIGGER, matchingTags, suggestKey, TAG_TRIGGER } from '../outline/suggest.ts';
import { suggest, type Suggestion } from '../screen.ts';

/** The same list as in a bullet, but a choice here can only write into the field. */
export function attach(el: HTMLInputElement | HTMLTextAreaElement, id: string | undefined, signal: AbortSignal, composing: () => boolean, changed: boolean) {
  const search = el.type === 'search';
  let waiting: (() => void) | undefined;
  let current: (() => boolean) | undefined;
  const ours = () => suggest.get().box === el;
  const close = () => {
    current = waiting = undefined;
    if (ours()) suggest.set({ box: undefined, items: [] });
  };

  function update() {
    if (waiting) return;
    const text = el.value;
    const at = el.selectionStart;
    if (document.activeElement !== el || at === null || el.selectionEnd !== at || el.readOnly) return close();
    const same = () => current === same && document.activeElement === el && el.value === text && el.selectionStart === at && el.selectionEnd === at;
    current = same;
    const put = (from: number, value: string) => () => {
      const insert = () => {
        if (!same()) return close();
        close();
        el.setSelectionRange(from, at);
        // The browser keeps this in its Undo history. The normal input handler keeps the draft.
        document.execCommand('insertText', false, value + (/^\s/.test(text.slice(at)) ? '' : ' '));
      };
      // A phone keyboard can still be building the very word we are replacing.
      if (composing()) waiting = insert;
      else insert();
    };

    const before = text.slice(text.lastIndexOf('\n', at - 1) + 1, at);
    const items: Suggestion[] = [];
    let complete = false;
    const show = (choices: Suggestion[]) => {
      const { left, top, bottom } = el.getBoundingClientRect();
      suggest.set({ box: el, items: choices, index: complete ? -1 : 0, chosen: false, x: left, y: bottom, top });
    };
    const page = !search && before.match(LINK_TRIGGER);
    const mention = before.match(AT_TRIGGER);
    // A date can span several words, including the beginning of a new tag.
    const tag = before.match(TAG_TRIGGER)?.[1] ?? (mention && '@' + mention[1]);
    if (page) {
      for (const n of findBullets(outline, page[1]!, 8, (n) => n.id !== id)) {
        items.push({ label: nameOf(n.id), detail: pathOf(n.id), pick: put(at - page[0].length, link(labelOf(n.id), nodeLink(n.id))) });
      }
    } else if (tag) {
      const from = at - tag.length;
      const typed = tag.slice(1);
      if (!search && tag.startsWith('@')) {
        const now = new Date();
        for (const word of typed ? [typed] : ['today', 'tomorrow', 'next week']) {
          const due = parseDue(word, now);
          if (due && due !== word.trimEnd()) items.push({ label: describeDue(due, now), detail: splitDue(due).date, pick: put(from, '@' + due) });
        }
      }
      if (!tag.includes(' ')) {
        const counts = countTags(tag[0]!);
        complete = counts.has(tag);
        for (const [label, n] of matchingTags(tag, counts)) items.push({ label, detail: String(n), pick: put(from, label) });
      }
      if (typed && tag.startsWith('@') && !typed.includes(' ') && hasContacts()) {
        void import('../contacts.ts').then(async (contacts) => {
          if (!same() || !await contacts.ready() || !same() || suggest.get().items !== items) return;
          const found = contacts.offers(typed, items);
          if (!found) return;
          const more = found.people.map((it): Suggestion => ({ ...it, isPerson: true, pick: put(from, it.label) }));
          if (suggest.get().chosen) suggest.set({ items: [...items, ...more] });
          else {
            complete ||= found.isWhole;
            show([...items, ...more]);
          }
        }).catch(() => {});
      }
    }
    if (page || tag) show(items);
    else close();
  }

  const check = () => { if (current && !current()) close(); };
  const field: HTMLElement = el;
  // Let React's onChange read the new value first. Publishing suggestions on
  // the field can flush a pending draft render that restores the previous text.
  document.addEventListener('input', (event) => { if (event.target === field) update(); }, { signal });
  field.addEventListener('compositionend', () => {
    if (waiting) setTimeout(waiting);
    else update();
  }, { signal });
  field.addEventListener('keydown', (e) => {
    if (composing() || e.isComposing || e.keyCode === 229) return e.stopPropagation();
    check();
    if (ours() && suggestKey(e.key)) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, { signal });
  field.addEventListener('beforeinput', (e) => {
    if (!ours() || composing() || e.isComposing || !e.cancelable || !['insertParagraph', 'insertLineBreak'].includes(e.inputType)) return;
    const { items, index } = suggest.get();
    if (!items.length || index < 0) return;
    e.preventDefault();
    setTimeout(() => { if (ours() && suggest.get().items === items) suggestKey('Enter'); });
  }, { signal });
  field.addEventListener('selectionchange', check, { signal });
  field.addEventListener('blur', close, { signal });
  signal.addEventListener('abort', close);
  if (changed) update();
}
