import { useRef, useState } from 'react';
import { Fuel, Heart, ListTodo } from 'lucide-react';
import { addTo, agenda, cars, MOMENTS, nodeLink, openList, PRIVATE, remove, ROOT, type Tree } from '@swanflowy/core';
import { go } from '../address.ts';
import { outline } from '../data/engine.ts';
import { ADDED, FIXED, PLACES } from '../places.ts';
import { run } from '../screen.ts';
import { useStore } from '../store.ts';
import { toast, ui } from '../ui.ts';
import { nameOf } from '../outline/names.ts';
import { Veil } from '../Veil.tsx';
import { HEADINGS } from './AboutPage.tsx';
import { useFormDraft } from './DraftRecovery.tsx';
import { READY } from './ready.ts';
import './dialogs.css';

const close = () => ui.set({ addPage: false });

const BEGINNING = HEADINGS.map((text) => ({ text, kind: 'h2' as const, children: [{ text: '', children: [] }] }));

function addList(id: string) {
  // One that was deleted comes back with what was in it.
  run(outline.get(id) || id === PRIVATE ? openList(outline, id) : addTo(outline, id, BEGINNING).drafts);
  close();
  go(nodeLink(id));
  const leave = () => {
    run(remove(outline, [id]));
    go(PLACES.today.to);
  };
  toast(`${nameOf(id)} is in the menu now`, { label: 'Undo', run: leave });
}

function addIn(list: string, page: Tree[]) {
  const { drafts, ids } = addTo(outline, list, page);
  if (!run(drafts)) return false;
  close();
  go(nodeLink(ids[0]!));
  // What comes up some day should be no surprise then.
  const planned = agenda(outline).later.flatMap(({ tasks }) => tasks).filter(({ node }) => ids.some((id) => outline.isInside(node.id, id))).length;
  if (planned) toast(planned > 1 ? `${planned} to-dos of it have dates` : 'One to-do of it has a date', { label: 'Show', run: () => go(PLACES.upcoming.to) });
  return true;
}

/** Pages that not everybody wants. */
export function AddPage() {
  const open = useStore(ui, (s) => s.addPage);
  return open && <Box />;
}

function Box() {
  const person = useRef<HTMLInputElement>(null);
  const [firstCar] = useState(() => !cars(outline).length);
  const { value, update, forget, note } = useFormDraft('moments', () => person.current?.focus());
  const addMoments = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const text = value.text.trim();
    if (text && addIn(MOMENTS, [{ text, children: [] }])) forget();
  };
  return (
    <Veil close={() => !value.text && close()} escape={() => { forget(false); close(); }}>
      <div className="dialog add-page" role="dialog" aria-label="Add a page">
        {ADDED.filter((id) => !outline.children(ROOT).includes(id)).map((id) => {
          const { icon: Icon, about } = FIXED[id]!;
          return <button key={id} onClick={() => addList(id)}><Icon size={20} /><span><b>{nameOf(id)}</b><small>{about}</small></span></button>;
        })}
        {firstCar && (
          <button onClick={() => ui.set({ addPage: false, fillUp: {} })}><Fuel size={20} /><span><b>Fill-ups</b><small>A line for each time at the pump, in a list for your car. LubeLogger gets them too, if you have that.</small></span></button>
        )}
        <form onSubmit={addMoments}>
          <Heart size={20} />
          <div>
            <label><b>Moments</b><small>Little things about someone to keep for later, with photos and your voice: a child, a partner, a friend. Everyone gets a page.</small>
              <span><input ref={person} name="name" required maxLength={60} autoComplete="off" autoCapitalize="words" placeholder="Their name"
                value={value.text} onChange={(e) => update({ text: e.target.value })} /><button className="primary">Add</button></span>
            </label>
            {note}
          </div>
        </form>
        <div>
          <ListTodo size={20} />
          <span><b>Ready to fill in</b><small>Pages that ask what is worth writing down. They go into {nameOf(PRIVATE)}. To give one to somebody, choose <i>Share as a file</i> in its menu.</small>
            <span className="chips">{READY.map(({ name, page }) => <button key={name} onClick={() => addIn(PRIVATE, page())}>{name}</button>)}</span>
          </span>
        </div>
      </div>
    </Veil>
  );
}
