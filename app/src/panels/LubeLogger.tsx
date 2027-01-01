import { addTo, cars, connectCar, hiddenFrom, isWithin, NOTES, vehicleLink, type LubeLoggerSettings, type Services } from '@swanflowy/core';
import { outline, useOutlineVersion } from '../data/engine.ts';
import { run } from '../screen.ts';
import { toast } from '../ui.ts';
import { carList, notesInTrash, RESTORE_NOTES } from './notesDestination.ts';
import { Connection, ServerPart, type OnServer } from './Part.tsx';

type Vehicle = LubeLoggerSettings['vehicles'][number];

/** Where fill-ups are handed on to. A server before version 0.14 has no such thing, and then neither has this page. */
export const LubeLogger = ({ now, send }: OnServer<Services>) => (
  <ServerPart title="LubeLogger" value={now && (now.lubelogger ?? false)} now={({ url }) => (url ? new URL(url).host : 'Off')}>
    {({ vehicles, problem, ...kept }) => (
      <>
        <p>LubeLogger is a logbook for cars that you run yourself. When you add a fill-up here, your server hands it on. The line then says <i>In LubeLogger</i>, and what you change in it after that stays here.</p>
        {kept.url && problem && <p className="error">Last time: {problem}</p>}
        <Connection kept={kept} send={(lubelogger) => send({ json: { lubelogger } })} example="http://192.168.1.20:8080" keyName="Key"
          about={<>Make one in LubeLogger, under <i>Profile</i> and <i>Manage API Keys</i>, with the role <i>Editor</i>. If it has no sign-in, leave this empty. The key stays on your server.</>}>
          <Vehicles all={vehicles} address={kept.url} />
        </Connection>
      </>
    )}
  </ServerPart>
);

/** Which list goes with which car. That is a link in the note of the list, so that there is nothing else to keep. */
function Vehicles({ all, address }: { all: Vehicle[]; address: string }) {
  useOutlineVersion();
  // Nothing goes out from the other ones.
  const hidden = hiddenFrom({ journal: false });
  const lists = cars(outline).filter(({ id }) => !isWithin(outline, id, hidden));
  const connect = (vehicle: Vehicle, to: string) => {
    const list = to === 'new' ? carList(vehicle.name) : to || null;
    if (list === undefined && notesInTrash()) return toast(RESTORE_NOTES);
    const target = list === undefined ? NOTES : list;
    if ((list && outline.isDeleted(list)) || (target && isWithin(outline, target, hidden))) return toast('This list can’t connect to LubeLogger. Choose another list.');
    run(list === undefined
      ? [...connectCar(outline, vehicle, address, null), ...addTo(outline, NOTES, [{ text: vehicle.name, note: vehicleLink(vehicle, address), children: [] }]).drafts]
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
