import { useEffect, useState } from 'react';
import { addTo, cars, connectCar, JOURNAL, listNamed, MOMENTS, PRIVATE, ROOT, vehicleLink, type LubeLoggerSettings, type Services } from '@swanflowy/core';
import { api, outline } from '../data/engine.ts';
import { run } from '../screen.ts';
import { fail, toast } from '../ui.ts';
import { useOutlineVersion } from './chrome.tsx';
import { Part } from './Part.tsx';

type Vehicle = LubeLoggerSettings['vehicles'][number];

/** Where fill-ups are handed on to. A server before version 0.14 has no such thing, and then neither has this page. */
export function LubeLogger() {
  const [now, setNow] = useState<LubeLoggerSettings>();
  const [changing, change] = useState(false);
  useEffect(() => void api.json<Services>('/api/services').then((s) => setNow(s.lubelogger), () => {}), []);
  if (!now) return null;
  const send = (lubelogger: { url: string; key?: string } | null, done: string) => void api.json<Services>('/api/services', { json: { lubelogger } }).then((s) => {
    setNow(s.lubelogger);
    change(false);
    toast(done);
  }, fail);
  const save = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const { url, key } = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    send({ url: url!, ...(key ? { key } : {}) }, 'Connected');
  };
  return (
    <Part title="LubeLogger" now={now.url ? new URL(now.url).host : 'Off'}>
      {() => (
        <>
          <p>LubeLogger is a logbook for cars that you run yourself. When you add a fill-up here, your server hands it on. The line then says <i>In LubeLogger</i>, and what you change in it after that stays here.</p>
          {now.url && now.problem && <p className="error">Last time: {now.problem}</p>}
          {now.url && !changing ? (
            <>
              <Vehicles all={now.vehicles} address={now.url} />
              <div className="buttons"><button onClick={() => change(true)}>Change</button><button onClick={() => send(null, 'Turned off')}>Turn off</button></div>
            </>
          ) : (
            <form className="stack" onSubmit={save}>
              <label>Address<input name="url" type="url" required autoFocus={changing} defaultValue={now.url} placeholder="http://192.168.1.20:8080" /></label>
              <label>Key<input name="key" type="password" autoComplete="off" placeholder={now.hasKey ? 'Saved on your server' : ''} /></label>
              <p>Make one in LubeLogger, under <i>Profile</i> and <i>Manage API Keys</i>, with the role <i>Editor</i>. If it has no sign-in, leave this empty. The key stays on your server.</p>
              <div className="buttons">
                <button className="primary">Connect</button>
                {changing && <button type="button" onClick={() => change(false)}>Cancel</button>}
              </div>
            </form>
          )}
        </>
      )}
    </Part>
  );
}

/** Which list goes with which car. That is a link in the note of the list, so that there is nothing else to keep. */
function Vehicles({ all, address }: { all: Vehicle[]; address: string }) {
  useOutlineVersion();
  // Nothing goes out from the other ones.
  const lists = cars(outline).filter(({ id }) => ![PRIVATE, JOURNAL, MOMENTS].some((page) => outline.isInside(id, page)));
  const connect = (vehicle: Vehicle, to: string) => {
    const list = to === 'new' ? listNamed(outline, vehicle.name) : to || null;
    run(list === undefined
      ? [...connectCar(outline, vehicle, address, null), ...addTo(outline, ROOT, [{ text: vehicle.name, note: vehicleLink(vehicle, address), children: [] }]).drafts]
      : connectCar(outline, vehicle, address, list));
  };
  if (!all.length) return <p>There is no car in LubeLogger yet. Add one there, then choose <i>Change</i> and <i>Connect</i> here.</p>;
  return (
    <div className="stack">
      {all.map((vehicle) => (
        <label key={vehicle.id}>{vehicle.name}
          <select value={lists.find((c) => c.vehicle === vehicle.id)?.id ?? ''} onChange={(e) => connect(vehicle, e.target.value)}>
            <option value="">Not connected</option>
            {lists.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="new">A new list…</option>
          </select>
        </label>
      ))}
      <p>Choose the list that has the fill-ups of each car. Those that are in it already are handed on too, unless LubeLogger has them.</p>
    </div>
  );
}
