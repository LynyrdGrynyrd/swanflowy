import { useState } from 'react';
import { nameOf, pathOf } from '../outline/names.ts';
import { fieldKey, type ReviewedField } from './reviewEdits.ts';
import './Change.css';

export const count = (n: number, word: string) => n + ' ' + word + (n === 1 ? '' : 's');

interface Props {
  row: ReviewedField;
  start: number;
  changed?: boolean;
  checked?: boolean;
  check?: (on: boolean) => void;
  highlight?: { before: number; after: number };
}

/** Show the change even if the match is at the end of a long note. */
export function Change({ row, start, checked, check, changed = true, highlight }: Props) {
  const [expanded, setExpanded] = useState(false);
  const long = Math.max(row.before.length, row.after.length) > 300;
  const excerpt = (text: string, length?: number) => {
    if (!text) return <i>Empty {row.field === 'note' ? 'note' : 'title'}</i>;
    const cut = long && !expanded;
    const first = cut ? Math.max(0, start - 70) : 0;
    const end = cut ? first + 180 : text.length;
    return <>
      {first > 0 && '…'}
      {length ? <>{text.slice(first, start)}<mark>{text.slice(start, Math.min(end, start + length))}</mark>{text.slice(start + length, end)}</> : text.slice(first, end)}
      {end < text.length && '…'}
    </>;
  };
  const path = [pathOf(row.id), row.field === 'note' ? nameOf(row.id) + ' · Note' : ''].filter(Boolean).join(' › ');
  const Wrapper = check ? 'label' : 'div';
  return <div className="change">
    <Wrapper>
      {check && <input type="checkbox" data-return={fieldKey(row)} checked={checked} onChange={(e) => check(e.target.checked)} />}
      <span>
        {path && <small>{path}</small>}
        <span>{excerpt(row.before, highlight?.before)}</span>
        {changed && <span className="after">→ {excerpt(row.after, highlight?.after)}</span>}
      </span>
    </Wrapper>
    {long && <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? 'Show less' : 'Show in full · ' + count(row.count, 'occurrence')}
    </button>}
  </div>;
}
