import { Plus } from 'lucide-react';
import type { BoardColumn, Row } from '@swanflowy/core';
import { live } from '../screen.ts';
import { addChild } from './actions.ts';
import { useGrid } from './Grid.tsx';
import { nameOf } from './names.ts';
import { GridParts, useNode } from './RowView.tsx';

/** Its name says in which column a card is. */
function Column({ row: column, cards, lookOf }: BoardColumn & { lookOf: (row: Row) => string }) {
  useNode(column.cid);
  const { draw, more } = useGrid(cards);
  return (
    <section className="column" role="group" aria-label={nameOf(column.cid)} data-column={column.key}>
      <div className={`row column-title${lookOf(column)}`} data-key={column.key}>
        <GridParts row={{ ...column, hasChildren: false }} />
      </div>
      <div className="cards">
        {draw((card, _, props) => (
          <div className={`row card${lookOf(card)}`} key={card.key} {...props} data-key={card.key}>
            <GridParts row={card} count />
          </div>
        ))}
      </div>
      {more}
      <button className="add" aria-label={`Add a card to ${nameOf(column.cid)}`} onClick={() => addChild(column, column.cid, 'last')}><Plus size={15} />Card</button>
    </section>
  );
}

/** A bullet's children as columns, and theirs as cards. */
export function Board({ row, cid, lookOf }: { row: Row | null; cid: string; lookOf: (row: Row) => string }) {
  const columns = live.layout.boards.get(row?.key ?? '') ?? [];
  return (
    <div className="board" {...(row && { role: 'listitem', 'aria-level': row.depth + 2 })} style={{ '--depth': row?.depth ?? -1 } as React.CSSProperties}>
      {columns.map((column) => <Column key={column.row.key} {...column} lookOf={lookOf} />)}
      <button className="add add-column" onClick={() => addChild(row, cid, 'last')}><Plus size={15} />Column</button>
    </div>
  );
}
