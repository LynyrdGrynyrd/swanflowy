import { useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react';
import { nameOf } from '../outline/names.ts';
import { PLACES, type Page } from '../places.ts';
import { say, ui } from '../ui.ts';
import { Veil } from '../Veil.tsx';
import './MenuOrder.css';

const close = () => ui.set({ reorder: false });
const label = (id: string) => id === 'starred' ? 'Starred' : PLACES[id as Page]?.name ?? nameOf(id);

interface Props {
  order: string[];
  visible: string[];
  defaults: string[];
  change: (next: string[]) => void;
}

export function MenuOrder({ order, visible, defaults, change }: Props) {
  const [next, setNext] = useState(order);
  const [drag, setDrag] = useState<{ id: string; to?: string }>();
  const rows = next.filter((id) => visible.includes(id));
  const move = (id: string, to?: string, button?: HTMLButtonElement) => {
    if (!to || id === to || !rows.includes(id) || !rows.includes(to)) return;
    const moved = [...next];
    moved.splice(next.indexOf(id), 1);
    moved.splice(next.indexOf(to), 0, id);
    setNext(moved);
    say(`${label(id)}, ${rows.indexOf(to) + 1} of ${rows.length}`);
    // Moving the button in the document can take the focus from it.
    if (button === document.activeElement) requestAnimationFrame(() => button.focus());
  };
  const target = (e: React.PointerEvent) => document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-place]')?.dataset.place;
  return (
    <Veil close={close}>
      <div className="dialog menu-order" role="dialog" aria-label="Reorder menu">
        <h2>Reorder menu</h2>
        <p>Drag or use the arrows. This changes the menu on this device.</p>
        <ol>
          {rows.map((id, i) => {
            const name = label(id);
            const edge = drag?.to === id && drag.id !== id ? (rows.indexOf(drag.id) > i ? 'before' : 'after') : undefined;
            return (
              <li key={id} data-place={id} data-edge={edge} data-dragging={drag?.id === id || undefined}>
                <span className="grip" aria-hidden="true"
                  onPointerDown={(e) => {
                    if (e.button !== 0 || !e.isPrimary) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDrag({ id });
                  }}
                  onPointerMove={(e) => { if (drag?.id === id) setDrag({ id, to: target(e) }); }}
                  onPointerUp={(e) => { if (drag?.id === id) move(id, target(e)); }}
                  onLostPointerCapture={() => setDrag(undefined)}>
                  <GripVertical size={19} />
                </span>
                <span>{name}</span>
                <button className="icon" aria-label={`Move ${name} up`} aria-disabled={i === 0} onClick={(e) => move(id, rows[i - 1], e.currentTarget)}><ArrowUp size={18} /></button>
                <button className="icon" aria-label={`Move ${name} down`} aria-disabled={i === rows.length - 1} onClick={(e) => move(id, rows[i + 1], e.currentTarget)}><ArrowDown size={18} /></button>
              </li>
            );
          })}
        </ol>
        <div className="actions">
          <button onClick={() => setNext(defaults)}>Reset order</button>
          <button className="primary" onClick={() => { change(next); close(); }}>Done</button>
        </div>
      </div>
    </Veil>
  );
}
