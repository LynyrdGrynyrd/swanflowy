import { describeMoment, link, LOOK_UPS, parseDate, type FoundThing, type LookUpId } from '@swanflowy/core';
import { api, outline } from '../data/engine.ts';
import { suggest, type Suggestion } from '../screen.ts';
import { toast } from '../ui.ts';
import { caretIn } from './caret.ts';
import { activeSpot, type Spot } from './spot.ts';

const namesOf = (apps: Iterable<LookUpId>) => [...apps].map((id) => LOOK_UPS[id]);

/** Fills the list with what is found, from each app as soon as it answers, unless somebody closed it or went on typing meanwhile. */
export async function lookUp({ row, field }: Spot, before: string, words: string, apps: LookUpId[], insert: (link: string) => void) {
  const waiting = new Set(apps);
  const found: Suggestion[] = [];
  const problems: { app: string; message: string }[] = [];
  let items: Suggestion[] = [];
  const show = () => {
    const looking = { label: `Looking in ${namesOf(waiting).join(', ')}…`, pick: show };
    items = waiting.size ? [...found, looking] : found;
    // What was chosen stays where it is: the others come below it.
    suggest.set({ items, index: Math.max(0, Math.min(suggest.get().index, items.length - 1)) });
  };
  const isOver = () => {
    const spot = activeSpot();
    return spot?.row.key !== row.key || spot.field !== field || outline.get(row.cid)?.[field].slice(0, caretIn(spot.el)?.end) !== before;
  };
  // This file may have come late.
  if (suggest.get().items.length || isOver()) return;
  suggest.set({ index: 0 });
  show();
  await Promise.all(apps.map(async (id) => {
    const answer = await api.json<FoundThing[]>(`/api/services/documents?${new URLSearchParams({ in: id, q: words.slice(0, 500) })}`).catch((error: Error) => error);
    if (suggest.get().items !== items) return;
    if (isOver()) return suggest.set({ items: [] });
    waiting.delete(id);
    if (answer instanceof Error) problems.push({ app: LOOK_UPS[id], message: answer.message });
    else {
      found.push(...answer.map(({ title, created, url }) => ({
        label: title, detail: [apps.length > 1 && LOOK_UPS[id], created && describeMoment(parseDate(created).getTime(), false)].filter(Boolean).join('  ·  '), pick: () => insert(link(title, url)),
      })));
    }
    show();
    if (waiting.size) return;
    // What is wrong with all of them, such as no connection, is said once.
    const isShared = problems.length === apps.length && problems.every((it) => it.message === problems[0]!.message);
    if (problems.length) return toast(isShared ? problems[0]!.message : problems.map(({ app, message }) => `${app}: ${message}`).join('. '));
    if (found.length) return;
    const hint = !apps.includes('paperless') || words.includes('*') ? '' : ` ${apps.length > 1 ? 'Paperless' : 'It'} looks for whole words; ${words.split(' ')[0]}* finds what begins like that.`;
    toast(`Nothing for “${words}” in ${new Intl.ListFormat('en', { type: 'disjunction' }).format(namesOf(apps))}.${hint}`);
  }));
}
