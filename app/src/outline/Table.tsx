import { Plus } from 'lucide-react';
import type { Row } from '@swanflowy/core';
import { live, widthOf } from '../screen.ts';
import { addChild, goToCell, insertColumn } from './actions.ts';
import { RowParts } from './RowView.tsx';

/** A bullet's children as rows. The text of a row is its first cell, and what is in it are the others. The first row is the header. */
export function Table({ row, cid, lookOf }: { row: Row | null; cid: string; lookOf: (row: Row) => string }) {
  const rows = live.layout.tables.get(row?.key ?? '') ?? [];
  const columns = Array.from({ length: widthOf(rows) }, (_, i) => i);
  return (
    <div className="table" {...(row && { role: 'listitem', 'aria-level': row.depth + 2 })} style={{ '--depth': row?.depth ?? -1 } as React.CSSProperties}>
      {rows.length > 0 && (
        <div className="cells">
          <table>
            <tbody>
              {rows.map(({ row: line, cells }, at) => (
                <tr key={line.key}>
                  {columns.map((column) => {
                    const Cell = at ? 'td' : 'th';
                    const cell = column ? cells[column - 1] : line;
                    return cell ? (
                      <Cell key={column} className={`row cell${lookOf(cell)}`} data-key={cell.key}>
                        <RowParts key={cell.key} row={{ ...cell, hasChildren: false }} count={column > 0} />
                      </Cell>
                    ) : (
                      // Nothing is stored for it until something is written there.
                      <Cell key={column}><button className="blank" aria-label={`Write in column ${column + 1} of row ${at + 1}`} onClick={() => goToCell(rows, at, column)} /></Cell>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="more-cells">
        <button className="add" onClick={() => addChild(row, cid, 'last')}><Plus size={15} />Row</button>
        {rows.length > 0 && <button className="add" onClick={() => insertColumn(cid, rows)}><Plus size={15} />Column</button>}
      </div>
    </div>
  );
}
