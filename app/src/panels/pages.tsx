import { useState } from 'react';
import { datesIn, describeDate, formatDate, parseInline, plainText, purge, type Node } from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { restoreFromTrash, undo } from '../outline/actions.ts';
import { reveal, toast } from '../ui.ts';
import { useOutlineVersion } from './chrome.tsx';

const withoutDates = (text: string) => parseInline(text).map((s) => (s.syntax || s.date ? '' : s.text)).join('').replace(/\s+/g, ' ').trim();
const pathOf = (n: Node) => outline.ancestors(n.id).map((a) => plainText(a.text) || '…').join(' › ');

/** Every open bullet with a date, soonest first. */
export function Agenda() {
  useOutlineVersion();
  const today = formatDate(new Date());
  const entries: { node: Node; at: string }[] = [];
  for (const node of outline.walk()) {
    if (node.done !== null || node.mirrorOf) continue;
    for (const at of new Set([...datesIn(node.text), ...datesIn(node.note)])) entries.push({ node, at });
  }
  entries.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const groups = new Map<string, typeof entries>();
  for (const e of entries) {
    const day = e.at.slice(0, 10);
    const name = day < today ? 'Overdue' : describeDate(day);
    groups.set(name, [...(groups.get(name) ?? []), e]);
  }
  const finish = (id: string) => {
    outline.run([{ t: 'set', id, f: 'done', v: Date.now() }]);
    toast('Completed', { label: 'Undo', run: undo });
  };
  return (
    <div className="page">
      <h1>Dates</h1>
      {!entries.length && <p className="empty">Bullets with a date show up here. Type @ in a bullet to add one, like @tomorrow 5pm.</p>}
      {[...groups].map(([name, list]) => (
        <section key={name} className={name === 'Overdue' ? 'overdue' : ''}>
          <h2>{name}</h2>
          {list.map(({ node, at }) => (
            <div className="entry" key={node.id + at}>
              <button className="check" role="checkbox" aria-checked={false} aria-label={`Complete ${plainText(node.text)}`} onClick={() => finish(node.id)}>
                <svg viewBox="0 0 12 12" aria-hidden><path d="m2.5 6.5 2.5 2.5 4.5-6" /></svg>
              </button>
              <button className="what" onClick={() => reveal(node.id)}>
                <span>{withoutDates(node.text) || 'Untitled'}</span>
                <small>{[name === 'Overdue' ? describeDate(at) : at.length > 10 ? describeDate(at).replace(name, '').trim() : '', pathOf(node)].filter(Boolean).join('  ·  ')}</small>
              </button>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

export function Trash() {
  useOutlineVersion();
  const [sure, setSure] = useState<string | null>(null);
  const items = outline.trash();
  const forever = (ids: string[]) => {
    for (const id of ids) if (outline.get(id)) outline.run(purge(outline, id), { undo: false });
    setSure(null);
  };
  const ask = (key: string, label: string, act: () => void) => sure === key
    ? <button className="danger" onClick={act} onBlur={() => setSure(null)}>Really delete forever</button>
    : <button onClick={() => setSure(key)}>{label}</button>;
  return (
    <div className="page">
      <h1>Trash</h1>
      {items.length === 0 ? <p className="empty">Deleted bullets wait here until you restore them or delete them for good.</p>
        : <div className="page-actions">{ask('all', 'Empty trash', () => forever(outline.trash(true).map((n) => n.id)))}</div>}
      {items.map((n) => {
        const shown = outline.content(n.id) ?? n;
        const inside = n.mirrorOf ? 0 : [...outline.walk(n.id)].length;
        return (
          <div className="entry" key={n.id}>
            <div className="what">
              <span>{plainText(shown.text) || 'Empty bullet'}{n.mirrorOf && ' (mirror)'}</span>
              <small>{[inside && `${inside} inside`, new Date(n.deleted!).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })].filter(Boolean).join('  ·  ')}</small>
            </div>
            <button onClick={() => { restoreFromTrash(n.id); toast('Restored', { label: 'Show', run: () => reveal(n.id) }); }}>Restore</button>
            {ask(n.id, 'Delete forever', () => forever([n.id]))}
          </div>
        );
      })}
    </div>
  );
}
