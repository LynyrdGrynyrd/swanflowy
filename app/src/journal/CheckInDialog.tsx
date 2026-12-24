import { useState } from 'react';
import { addTo, CHECK_INS, checkIns, newKey, noteOf, remove, type CheckIn, type CheckKind, type Draft, type Goal } from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { undo } from '../outline/actions.ts';
import { Veil } from '../panels/overlays.tsx';
import { run } from '../screen.ts';
import { useStore } from '../store.ts';
import { toast, ui } from '../ui.ts';

const KINDS: [CheckKind, string, string][] = [
  ['yes', 'Yes or no', 'Walk'], ['count', 'Count', 'Glasses of water'], ['number', 'Number', 'Sleep'], ['faces', 'Five faces', 'Mood'],
];

/** Adds something that can be checked in, or changes it. */
export function saveCheckIn(c: Pick<CheckIn, 'name' | 'kind' | 'unit' | 'goal'>, old?: CheckIn): Draft[] {
  const node = old && outline.get(old.id);
  const note = noteOf({ ...c, key: old?.key ?? newKey(outline, c.name) });
  if (!node) return addTo(outline, CHECK_INS, [{ text: c.name, note, children: [] }], 'last').drafts;
  return [
    ...(c.name === old!.name ? [] : [{ t: 'text', id: node.id, f: 'text', base: node.text, v: c.name } as const]),
    ...(note === node.note ? [] : [{ t: 'text', id: node.id, f: 'note', base: node.note, v: note } as const]),
  ];
}

export function CheckInDialog() {
  const request = useStore(ui, (s) => s.checkIn);
  return request && <Form old={checkIns(outline).find((c) => c.id === request.id)} />;
}

function Form({ old }: { old?: CheckIn }) {
  const [kind, setKind] = useState<CheckKind>(old?.kind ?? 'yes');
  const [aim, setAim] = useState(old?.goal ? (old.goal.most ? 'most' : 'least') : '');
  const close = () => ui.set({ checkIn: null });
  const save = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (field: string) => String(data.get(field) ?? '').trim();
    const goal: Goal | null = aim && kind !== 'faces' ? { most: aim === 'most', n: Number(text('n')), per: kind === 'yes' ? 'week' : (text('per') as Goal['per']) } : null;
    run(saveCheckIn({ name: text('name'), kind, unit: kind === 'number' ? text('unit') : '', goal }, old));
    close();
  };
  const drop = () => {
    run(remove(outline, [old!.id]));
    close();
    toast(`Removed ${old!.name}. What you checked in stays in your days.`, { label: 'Undo', run: undo });
  };
  return (
    <Veil close={close}>
      <div className="dialog check-in" role="dialog" aria-label={old ? `Change ${old.name}` : 'New check-in'}>
        <form className="stack" onSubmit={save}>
          <label>Name<input name="name" required maxLength={60} autoFocus={!old} autoComplete="off" autoCapitalize="sentences" defaultValue={old?.name} placeholder={KINDS.find(([k]) => k === kind)![2]} /></label>
          <div className="kinds" role="radiogroup" aria-label="Kind">
            {KINDS.map(([k, label]) => <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}>{label}</button>)}
          </div>
          {kind === 'number' && <label>In<input name="unit" maxLength={20} autoComplete="off" autoCapitalize="none" defaultValue={old?.unit} placeholder="h, km, kg…" /></label>}
          {kind !== 'faces' && (
            <div className="goal" role="group" aria-label="Goal">
              <select aria-label="Goal" value={aim} onChange={(e) => setAim(e.target.value)}>
                <option value="">No goal</option><option value="least">At least</option><option value="most">At most</option>
              </select>
              {aim && <input name="n" type="number" required min={0} step={kind === 'number' ? 'any' : 1} max={kind === 'yes' ? 7 : undefined} aria-label="How many" defaultValue={old?.goal?.n} />}
              {aim && (kind === 'yes' ? <span>days a week</span> : (
                <select name="per" aria-label="How often" defaultValue={old?.goal?.per ?? 'day'}><option value="day">a day</option><option value="week">a week</option></select>
              ))}
            </div>
          )}
          <div className="actions">
            {old && <button type="button" className="drop" onClick={drop}>Remove</button>}
            <button type="button" onClick={close}>Cancel</button>
            <button className="primary">{old ? 'Save' : 'Add'}</button>
          </div>
        </form>
      </div>
    </Veil>
  );
}
