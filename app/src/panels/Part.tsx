import { Fold } from '../outline/Fold.tsx';
import { useStore } from '../store.ts';
import { ui } from '../ui.ts';

/** A part of the settings: one line, which opens. `now` says how it stands, so that there is no need to open it for that. */
export function Part({ title, now, children }: { title: string; now?: React.ReactNode; children: () => React.ReactNode }) {
  const wanted = useStore(ui, (s) => s.part === title);
  return <Fold key={String(wanted)} className="part" unfolded={wanted} title={<><h2>{title}</h2><small>{now}</small></>}>{children}</Fold>;
}
