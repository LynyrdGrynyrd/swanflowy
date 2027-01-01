import { useMemo, useState } from 'react';
import { addTo, cars, contradicts, describeDate, formatDate, NOTES, writeFillUp } from '@swanflowy/core';
import { openBullet } from '../address.ts';
import { outline, useOutlineVersion } from '../data/engine.ts';
import { nameOf } from '../outline/names.ts';
import { run } from '../screen.ts';
import { useStore } from '../store.ts';
import { toast, ui } from '../ui.ts';
import { Veil } from '../Veil.tsx';
import { useFormDraft } from './DraftRecovery.tsx';
import { carList, notesInTrash, RESTORE_NOTES } from './notesDestination.ts';

const close = () => ui.set({ fillUp: null });
const miles = (n: number) => `${n.toLocaleString()} mi`;

/** At the pump: a few numbers, which become a line in the list of the car. */
export function FillUpBox() {
  const request = useStore(ui, (s) => s.fillUp);
  return request && <Box at={request.car} />;
}

function Box({ at }: { at?: string }) {
  // A fresh set of fields on Continue or Discard also resets any mileage confirmation.
  const writing = useFormDraft('fill-up', () => {});
  const cancel = () => { writing.forget(false); close(); };
  return (
    <Veil close={() => !writing.value.fillUp && close()} escape={cancel} form>
      <div className="dialog check-in" role="dialog" aria-label="Fill-up">
        <Form key={writing.value.id} at={at} writing={writing} cancel={cancel} />
      </div>
    </Veil>
  );
}

function Form({ at, writing, cancel }: { at?: string; writing: ReturnType<typeof useFormDraft>; cancel: () => void }) {
  const version = useOutlineVersion();
  const all = useMemo(() => cars(outline), [version]);
  const today = formatDate(new Date());
  // The most recent car may have changed since Back. Empty means a new car.
  const [initial] = useState(() => ({ car: at ?? all[0]?.id ?? '', day: today }));
  const draft = writing.value.fillUp;
  const [id, choose] = useState(draft?.car ?? initial.car);
  const [review, setReview] = useState(!!(draft && at && draft.car !== at));
  const [question, ask] = useState('');
  const car = all.find((c) => c.id === id);
  const missing = !!id && !car;
  const needsCar = missing || review;
  const last = car?.fillUps[0];

  const remember = (e: React.FormEvent<HTMLFormElement>) => {
    ask('');
    const data = new FormData(e.currentTarget);
    const next = {
      car: String(data.get('car') ?? id), name: String(data.get('name') ?? draft?.name ?? ''),
      odometer: String(data.get('odometer')), gallons: String(data.get('gallons')), cost: String(data.get('cost')),
      day: String(data.get('day')), full: data.has('full'),
    };
    const changed = next.car !== initial.car || next.name || next.odometer || next.gallons || next.cost || next.day !== initial.day || !next.full;
    writing.update({ fillUp: changed ? next : undefined });
  };

  const save = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (needsCar) return;
    const data = new FormData(e.currentTarget);
    const number = (field: string) => Number(String(data.get(field)).replace(/[$\s]/g, '').replace(',', '.'));
    const day = String(data.get('day'));
    // The tenths of a mile are left out.
    const odometer = Math.floor(Number(String(data.get('odometer')).replace(/[,\s]/g, '')));
    const odd = car && contradicts(car, { day, odometer });
    if (odd) {
      // A second device can change the mileage while the question is open.
      const check = `Another fill-up has ${miles(odd.odometer)} (${describeDate(odd.day)}). Is ${miles(odometer)} right?`;
      if (check !== question) return ask(check);
    }
    const line = { text: writeFillUp({ day, odometer, gallons: number('gallons'), cost: number('cost'), isFull: data.get('full') !== null }), children: [] };
    const name = String(data.get('name') ?? '').trim();
    const list = id || carList(name);
    if (!list && notesInTrash()) return toast(RESTORE_NOTES);
    if (list && outline.isDeleted(list)) return toast('This car is no longer listed. Choose another car.');
    const { drafts, ids } = list ? addTo(outline, list, [line], 'first') : addTo(outline, NOTES, [{ text: name, children: [line] }]);
    if (!run(drafts)) return;
    writing.forget();
    close();
    if (list) toast(`Added to ${nameOf(list)}`, { label: 'Show', run: () => openBullet(list) }, 4000);
    // The page of a new car, like any other page that is added.
    else openBullet(ids[0]!);
  };

  return (
    <form className="stack" onSubmit={save} onChange={remember}>
      {missing ? <p className="error" role="alert">This car is no longer listed. Choose another car.</p>
        : review && <p role="alert">You started a fill-up for {car?.name || draft?.name || 'another car'}. Choose a car to continue.</p>}
      {(all.length > 0 || needsCar) && (
        <label>Car
          <select name="car" value={needsCar ? 'choose' : id} onChange={(e) => { choose(e.target.value); setReview(false); }}>
            {needsCar && <option value="choose" disabled>Choose a car…</option>}
            {all.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="">Another car…</option>
          </select>
        </label>
      )}
      {!id && <label>Name of the car<input name="name" defaultValue={draft?.name} required pattern=".*\S.*" maxLength={60} autoFocus autoComplete="off" autoCapitalize="words" placeholder="Civic" /></label>}
      <label>Odometer<input name="odometer" defaultValue={draft?.odometer} required inputMode="decimal" pattern="([0-9]{1,3}([, ][0-9]{3})+|[0-9]{1,9})([.][0-9]*)?" title="Miles, such as 41,200" autoFocus={!!id} autoComplete="off" placeholder={last && `${last.odometer.toLocaleString()} last time`} /></label>
      <div className="pair">
        <label>Gallons<input name="gallons" defaultValue={draft?.gallons} required inputMode="decimal" pattern="[0-9]{1,4}([.,][0-9]{1,3})?" title="A number, such as 11.3" autoComplete="off" /></label>
        <label>Price paid<input name="cost" defaultValue={draft?.cost} required inputMode="decimal" pattern="[$]? ?[0-9]{1,5}([.,][0-9]{1,2})?" title="Dollars, such as 38.00" autoComplete="off" /></label>
      </div>
      <div className="pair">
        <label>Day<input name="day" type="date" required min="1980-01-01" max={today} defaultValue={draft?.day ?? today} /></label>
        <label className="tick"><input name="full" type="checkbox" defaultChecked={draft?.full ?? true} />Filled up</label>
      </div>
      {writing.note}
      {question && !needsCar && <p className="error" role="alert">{question}</p>}
      <div className="actions">
        <button type="button" onClick={cancel}>Cancel</button>
        <button className="primary" disabled={needsCar}>{question ? 'Add anyway' : 'Add'}</button>
      </div>
    </form>
  );
}
