import { Plus } from 'lucide-react';
import type { Row } from '@swanflowy/core';
import { live } from '../screen.ts';
import { addChild } from './actions.ts';
import { nameOf } from './names.ts';
import { RowParts, useNode } from './RowView.tsx';

/** Its name says in which column a card is. */
function Column({ row, children }: { row: Row; children: React.ReactNode }) {
  useNode(row.cid);
  return <section className="column" role="group" aria-label={nameOf(row.cid)} data-column={row.key}>{children}</section>;
}

/** A bullet's children as columns, and theirs as cards. */
export function Board({ row, cid, selected }: { row: Row | null; cid: string; selected: ReadonlySet<string> }) {
  const columns = live.layout.boards.get(row?.key ?? '') ?? [];
  return (
    <div className="board" {...(row && { role: 'listitem', 'aria-level': row.depth + 2 })} style={{ '--depth': row?.depth ?? -1 } as React.CSSProperties}>
      {columns.map(({ row: column, cards }) => (
        <Column key={column.key} row={column}>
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
          <button className="add" aria-label={`Add a card to ${nameOf(column.cid)}`} onClick={() => addChild(column, column.cid, 'last')}><Plus size={15} />Card</button>
        </Column>
      ))}
      <button className="add add-column" onClick={() => addChild(row, cid, 'last')}><Plus size={15} />Column</button>
    </div>
  );
}
