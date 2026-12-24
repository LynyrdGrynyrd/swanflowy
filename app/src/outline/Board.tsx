import { Plus } from 'lucide-react';
import type { Row } from '@swanflowy/core';
import { live } from '../screen.ts';
import { addChild } from './actions.ts';
import { RowParts } from './RowView.tsx';

/** A bullet's children as columns, and theirs as cards. */
export function Board({ row, cid, selected }: { row: Row | null; cid: string; selected: ReadonlySet<string> }) {
  const columns = live.layout.boards.get(row?.key ?? '') ?? [];
  return (
    <div className="board" {...(row && { role: 'listitem', 'aria-level': row.depth + 2 })} style={{ '--depth': row?.depth ?? -1 } as React.CSSProperties}>
      {columns.map(({ row: column, cards }) => (
        <section className="column" key={column.key} data-column={column.key}>
          <div className={`row column-title${selected.has(column.key) ? ' selected' : ''}`} data-key={column.key}>
            <RowParts row={{ ...column, hasChildren: false }} />
          </div>
          <div className="cards">
            {cards.map((card) => (
              <div className={`row card${selected.has(card.key) ? ' selected' : ''}`} key={card.key} data-key={card.key}>
                <RowParts row={card} count />
              </div>
            ))}
          </div>
          <button className="add" onClick={() => addChild(column, column.cid, 'last')}><Plus size={15} />Card</button>
        </section>
      ))}
      <button className="add add-column" onClick={() => addChild(row, cid, 'last')}><Plus size={15} />Column</button>
    </div>
  );
}
