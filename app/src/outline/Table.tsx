import { Plus } from 'lucide-react';
import type { Row } from '@swanflowy/core';
import { live, widthOf, type Place } from '../screen.ts';
import { addChild, goToCell, insertColumn } from './actions.ts';
import { useGrid } from './Grid.tsx';
import { nameOf } from './names.ts';
import { GridParts, useNode } from './RowView.tsx';

/** A change to the first cell or the heading also changes what the other cells are called. */
function Contents({ rows, at, column, cell }: Place & { cell: Row }) {
  const first = rows[0]!;
  const item = useNode(rows[at]!.row.cid);
  const heading = useNode((column ? first.cells[column - 1] : first.row)?.cid ?? '');
  const what = item?.text.trim() ? nameOf(item.id) : `Row ${at + 1}`;
  const where = heading?.text.trim() ? nameOf(heading.id) : `Column ${column + 1}`;
  const name = at ? `${what} · ${where}` : `Header of column ${column + 1}`;
  return <GridParts row={{ ...cell, hasChildren: false }} count={column > 0} cell={{ name, show: at > 0 && column > 0 }} />;
}

/** A bullet's children as rows. The text of a row is its first cell, and what is in it are the others. The first row is the header. */
export function Table({ row, cid, lookOf }: { row: Row | null; cid: string; lookOf: (row: Row) => string }) {
  const rows = live.layout.tables.get(row?.key ?? '') ?? [];
  const columns = Array.from({ length: widthOf(rows) }, (_, i) => i);
  const { draw, more } = useGrid(rows, columns.length);
  return (
    <div className="table" {...(row && { role: 'listitem', 'aria-level': row.depth + 2 })} style={{ '--depth': row?.depth ?? -1 } as React.CSSProperties}>
      {rows.length > 0 && (
        <div className="cells">
          <table aria-rowcount={rows.length}>
            <tbody>
              {draw(({ row: line, cells }, at, props) => (
                <tr key={line.key} {...props} aria-rowindex={at + 1}>
                  {columns.map((column) => {
                    const Cell = at ? 'td' : 'th';
                    const cell = column ? cells[column - 1] : line;
                    return cell ? (
                      <Cell key={column} className={`row cell${lookOf(cell)}`} data-key={cell.key}>
                        <Contents key={cell.key} rows={rows} at={at} column={column} cell={cell} />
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
        {rows.length > 0 && <button className="add" onClick={() => insertColumn(rows)}><Plus size={15} />Column</button>}
        {more}
      </div>
    </div>
  );
}
