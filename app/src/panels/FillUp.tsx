import { useRef, useState } from 'react';
import { addTo, cars, contradicts, describeDate, formatDate, listNamed, ROOT, writeFillUp } from '@swanflowy/core';
import { openBullet } from '../address.ts';
import { outline } from '../data/engine.ts';
import { nameOf } from '../outline/names.ts';
import { run } from '../screen.ts';
import { useStore } from '../store.ts';
import { toast, ui } from '../ui.ts';
import { Veil } from '../Veil.tsx';

const close = () => ui.set({ fillUp: null });
const miles = (n: number) => `${n.toLocaleString()} mi`;

/** At the pump: a few numbers, which become a line in the list of the car. */
export function FillUpBox() {
  const request = useStore(ui, (s) => s.fillUp);
  return request && <Box at={request.car} />;
}

function Box({ at }: { at?: string }) {
  const [all] = useState(() => cars(outline));
  // The one of last time. Empty is for a car that has no list yet.
  const [id, choose] = useState(at ?? all[0]?.id ?? '');
  const [question, ask] = useState('');
  const typed = useRef(false);
  const car = all.find((c) => c.id === id);
  const last = car?.fillUps[0];
  const today = formatDate(new Date());

  const save = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const number = (field: string) => Number(String(data.get(field)).replace(/[$\s]/g, '').replace(',', '.'));
    const day = String(data.get('day'));
    // The tenths of a mile are left out.
    const odometer = Math.floor(Number(String(data.get('odometer')).replace(/[,\s]/g, '')));
    const odd = !question && car && contradicts(car, { day, odometer });
    if (odd) return ask(`Another fill-up has ${miles(odd.odometer)} (${describeDate(odd.day)}). Is ${miles(odometer)} right?`);
    const line = { text: writeFillUp({ day, odometer, gallons: number('gallons'), cost: number('cost'), isFull: data.get('full') !== null }), children: [] };
    const name = String(data.get('name') ?? '').trim();
    const list = id || listNamed(outline, name);
    const { drafts, ids } = list ? addTo(outline, list, [line], 'first') : addTo(outline, ROOT, [{ text: name, children: [line] }]);
    run(drafts);
    close();
    if (list) toast(`Added to ${nameOf(list)}`, { label: 'Show', run: () => openBullet(list) }, 4000);
    // The page of a new car, like any other page that is added.
    else openBullet(ids[0]!);
  };

  return (
    // At the pump it is easy to tap beside the box.
    <Veil close={() => typed.current || close()} escape={close}>
      <div className="dialog check-in" role="dialog" aria-label="Fill-up">
        <form className="stack" onSubmit={save} onChange={() => { typed.current = true; ask(''); }}>
          {all.length > 0 && (
            <label>Car
              <select value={id} onChange={(e) => choose(e.target.value)}>
                {all.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                <option value="">Another car…</option>
              </select>
            </label>
          )}
          {!id && <label>Name of the car<input name="name" required maxLength={60} autoFocus autoComplete="off" autoCapitalize="words" placeholder="Civic" /></label>}
          <label>Odometer<input name="odometer" required inputMode="decimal" pattern="([0-9]{1,3}([, ][0-9]{3})+|[0-9]{1,9})([.][0-9]*)?" title="Miles, such as 41,200" autoFocus={!!id} autoComplete="off" placeholder={last && `${last.odometer.toLocaleString()} last time`} /></label>
          <div className="pair">
            <label>Gallons<input name="gallons" required inputMode="decimal" pattern="[0-9]{1,4}([.,][0-9]{1,3})?" title="A number, such as 11.3" autoComplete="off" /></label>
            <label>Price paid<input name="cost" required inputMode="decimal" pattern="[$]? ?[0-9]{1,5}([.,][0-9]{1,2})?" title="Dollars, such as 38.00" autoComplete="off" /></label>
          </div>
          <div className="pair">
            <label>Day<input name="day" type="date" required min="1980-01-01" max={today} defaultValue={today} /></label>
            <label className="tick"><input name="full" type="checkbox" defaultChecked />Filled up</label>
          </div>
          {question && <p className="error" role="alert">{question}</p>}
          <div className="actions">
            <button type="button" onClick={close}>Cancel</button>
            <button className="primary">{question ? 'Add anyway' : 'Add'}</button>
          </div>
        </form>
      </div>
    </Veil>
  );
}
