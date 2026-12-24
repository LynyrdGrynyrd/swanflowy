import { useState } from 'react';
import { addTo, CHECK_INS, checkIns, newKey, noteOf, remove, type CheckIn, type CheckKind, type Draft, type Goal } from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { undo } from '../outline/actions.ts';
import { Veil } from '../panels/overlays.tsx';
import { run } from '../screen.ts';
import { useStore } from '../store.ts';
import { toast, ui } from '../ui.ts';
import { STARTERS, type Starter } from './starters.ts';

const KINDS: { kind: CheckKind; label: string; about: string; such: string }[] = [
  { kind: 'yes', label: 'Did it', about: 'One tap on the days that you did it.', such: 'Walk' },
  { kind: 'count', label: 'How many', about: 'A number that goes up with each tap.', such: 'Glasses of water' },
  { kind: 'number', label: 'How much', about: 'A number that you type, such as hours or minutes.', such: 'Sleep' },
  { kind: 'faces', label: 'How it was', about: 'Five faces, from awful to great.', such: 'Mood' },
  { kind: 'words', label: 'In words', about: 'A question that you answer in a line, or by voice.', such: 'Grateful for' },
];
/** One that is in use can go from one of these to another. What a face or an answer means as a number, nobody knows. */
const MEASURES: readonly CheckKind[] = ['yes', 'count', 'number'];

/** Adds something that can be checked in, or changes it. */
export function saveCheckIn(c: Starter, old?: CheckIn): Draft[] {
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
  return request && <Dialog old={checkIns(outline).find((c) => c.id === request.id)} />;
}

const close = () => ui.set({ checkIn: null });

function Dialog({ old }: { old?: CheckIn }) {
  const [from, begin] = useState<Starter | undefined>(old);
  const names = new Set(checkIns(outline).map((c) => c.name));
  const more = old ? [] : STARTERS.filter((s) => !names.has(s.name));
  return (
    <Veil close={close}>
      <div className="dialog check-in" role="dialog" aria-label={old ? `Change ${old.name}` : 'New check-in'}>
        {more.length > 0 && (
          <div className="chips" role="group" aria-label="To begin with">
            {more.map((s) => <button key={s.name} aria-pressed={s === from} onClick={() => begin(s)}>{s.name}</button>)}
          </div>
        )}
        <Form key={from?.name} from={from} old={old} />
      </div>
    </Veil>
  );
}

function Form({ from, old }: { from?: Starter; old?: CheckIn }) {
  const [kind, setKind] = useState<CheckKind>(from?.kind ?? 'yes');
  const [aim, setAim] = useState(from?.goal ? (from.goal.most ? 'most' : 'least') : '');
  const kinds = !old ? KINDS : MEASURES.includes(old.kind) ? KINDS.filter((k) => MEASURES.includes(k.kind)) : [];
  const { about, such } = KINDS.find((k) => k.kind === kind)!;
  /** How often something was done is only known by the week. */
  const isDone = kind === 'yes' || kind === 'words';
  const save = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (field: string) => String(data.get(field) ?? '').trim();
    const goal: Goal | null = aim && kind !== 'faces' ? { most: aim === 'most', n: Number(text('n')), per: isDone ? 'week' : (text('per') as Goal['per']) } : null;
    run(saveCheckIn({ name: text('name'), kind, unit: text('unit'), question: text('question').replace(/\s+/g, ' '), goal }, old));
    close();
  };
  const drop = () => {
    run(remove(outline, [old!.id]));
    close();
    toast(`Removed ${old!.name}. What you checked in stays in your days.`, { label: 'Undo', run: undo });
  };
  return (
    <form className="stack" onSubmit={save}>
      <label>Name<input name="name" required maxLength={60} autoFocus={!old} autoComplete="off" autoCapitalize="sentences" defaultValue={from?.name} placeholder={such} /></label>
      {kinds.length > 0 && (
        <div>
          <div className="kinds" role="radiogroup" aria-label="Kind">
            {kinds.map(({ kind: k, label }) => <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}>{label}</button>)}
          </div>
          <p>{about}</p>
        </div>
      )}
      {kind === 'number' && <label>In<input name="unit" maxLength={20} autoComplete="off" autoCapitalize="none" defaultValue={from?.unit} placeholder="h, min, km…" /></label>}
      {kind === 'words' && <label>Question<textarea name="question" required rows={3} maxLength={300} autoCapitalize="sentences" defaultValue={from?.question} placeholder="What went well today?" /></label>}
      {kind !== 'faces' && (
        <div className="goal" role="group" aria-label="Goal">
          <select aria-label="Goal" value={aim} onChange={(e) => setAim(e.target.value)}>
            <option value="">No goal</option><option value="least">At least</option><option value="most">At most</option>
          </select>
          {aim && <input name="n" type="number" required min={0} step={kind === 'number' ? 'any' : 1} max={isDone ? 7 : undefined} aria-label="How many" defaultValue={from?.goal?.n} />}
          {aim && (isDone ? <span>days a week</span> : (
            <select name="per" aria-label="How often" defaultValue={from?.goal?.per ?? 'day'}><option value="day">a day</option><option value="week">a week</option></select>
          ))}
        </div>
      )}
      <div className="actions">
        {old && <button type="button" className="drop" onClick={drop}>Remove</button>}
        <button type="button" onClick={close}>Cancel</button>
        <button className="primary">{old ? 'Save' : 'Add'}</button>
      </div>
    </form>
  );
}
