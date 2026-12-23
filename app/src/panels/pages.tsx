import { memo, useState } from 'react';
import { CalendarDays, Lightbulb, Plus, Repeat } from 'lucide-react';
import {
  agenda, DAY, describeDate, describeMoment, describeRepeat, describeTime, formatDate, IDEAS, ideas, ideaToRevisit, INBOX, joinDue, moveTo, openList,
  purge, splitDue, tagsIn, titleOf, withDue, type Draft, type Node, type Task,
} from '@swanflowy/core';
import { reveal } from '../address.ts';
import { outline } from '../data/engine.ts';
import { removeRows, restoreFromTrash, toggleDoneRows, undo } from '../outline/actions.ts';
import { addDate } from '../outline/commands.ts';
import { nameOf, pathOf } from '../outline/names.ts';
import { CheckMark } from '../outline/RowView.tsx';
import { rowOf, run } from '../screen.ts';
import { openCapture, toast, ui } from '../ui.ts';
import { useOutlineVersion } from './chrome.tsx';

/** One bullet outside the outline: check it off, change its date, or go to where it is. */
const Entry = memo(function Entry({ node, when, repeat, detail, path }: { node: Node; when?: string; repeat?: string | null; detail?: string; path: string }) {
  const title = titleOf(node.text) || 'Untitled';
  const menu = (x: number, y: number) => ui.set({ menu: { key: node.id, x, y } });
  const small = [detail, path, node.by && `added by ${node.by}`].filter(Boolean).join('  ·  ');
  return (
    <div className={`entry${node.priority ? ` p${node.priority}` : ''}`} data-id={node.id} onContextMenu={(e) => { e.preventDefault(); menu(e.clientX, e.clientY); }}>
      {node.kind === 'idea' ? <Lightbulb className="idea" size={17} aria-label="Idea" /> : (
        <button className="check" role="checkbox" aria-checked={false} aria-label={`Complete ${title}`} onClick={() => toggleDoneRows([rowOf(node.id)!])}>
          <CheckMark />
        </button>
      )}
      <button className="what" onClick={() => reveal(node.id)}>
        <span>{title}</span>
        {small && <small>{small}</small>}
      </button>
      {node.kind !== 'idea' && (
        <button className="when" title={repeat ? describeRepeat(repeat) : 'Change the date'} aria-label={`Date of ${title}`} onClick={() => addDate(rowOf(node.id)!)}>
          {repeat && <Repeat size={13} aria-label={describeRepeat(repeat)} />}{when || (!repeat && <CalendarDays size={16} />)}
        </button>
      )}
      <button className="more" aria-label={`Actions for ${title}`} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); menu(r.right, r.bottom); }}><i /><i /><i /></button>
    </div>
  );
});

const timeOf = (t: Task) => (t.due ? describeTime(t.due.date) : '');
const entries = (tasks: Task[], when: (t: Task) => string = timeOf) =>
  tasks.map((t) => <Entry key={t.node.id + (t.due?.date ?? '')} node={t.node} path={pathOf(t.node.id)} when={when(t)} repeat={t.due?.repeat} />);
const AddButton = ({ label }: { label: string }) => <button className="start" onClick={() => openCapture()}><Plus size={16} />{label}</button>;

export function Today() {
  useOutlineVersion();
  const marked = [...outline.walkMarked()].sort((a, b) => outline.compare(a.id, b.id));
  const { overdue, today } = agenda(outline, new Date(), marked);
  const catchUp = () => {
    const day = formatDate(new Date());
    run(overdue.map(({ node, due }): Draft => {
      const { field, v } = withDue(node, joinDue(day, splitDue(due!.date).time, due!.repeat));
      return { t: 'text', id: node.id, f: field, base: node[field], v };
    }));
    toast(`Moved ${overdue.length} to today`, { label: 'Undo', run: undo });
  };
  return (
    <div className="page">
      <h1>Today</h1>
      {overdue.length > 0 && (
        <section className="overdue">
          <header><h2>Overdue</h2><button onClick={catchUp}>Move all to today</button></header>
          {entries(overdue, (t) => describeDate(t.due!.date))}
        </section>
      )}
      <section>
        <h2>{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</h2>
        {entries(today)}
        {!today.length && <p className="empty">{overdue.length ? 'Nothing else for today.' : 'Nothing is due today.'}</p>}
      </section>
      <AddButton label="Add to-do" />
    </div>
  );
}

export function Upcoming() {
  useOutlineVersion();
  const { later, undated } = agenda(outline);
  // The list of the rest can be very long, so it is only there while it is open.
  const [open, setOpen] = useState(!later.length);
  return (
    <div className="page">
      <h1>Upcoming</h1>
      {!later.length && <p className="empty">Bullets with a date show up here. Type @ in a bullet to add one, like @tomorrow 5pm or @every monday.</p>}
      {later.map(({ day, tasks }) => (
        <section key={day}>
          <h2>{describeDate(day)}</h2>
          {entries(tasks)}
        </section>
      ))}
      {undated.length > 0 && (
        <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary>To-dos without a date ({undated.length})</summary>
          {open && entries(undated)}
        </details>
      )}
      <AddButton label="Add to-do" />
    </div>
  );
}

const age = (ms: number) => {
  const days = Math.round((Date.now() - ms) / DAY);
  const [n, unit] = days < 60 ? [Math.round(days / 7), 'week'] : days < 700 ? [Math.round(days / 30.4), 'month'] : [Math.round(days / 365), 'year'];
  return n === 1 ? `a ${unit}` : `${n} ${unit}s`;
};

export function Ideas() {
  useOutlineVersion();
  const [tag, setTag] = useState<string | null>(null);
  const all = ideas(outline);
  const counts = new Map<string, number>();
  for (const n of all) for (const t of new Set(tagsIn(n.text))) counts.set(t, (counts.get(t) ?? 0) + 1);
  const shown = tag && counts.has(tag) ? all.filter((n) => tagsIn(n.text).includes(tag)) : all;
  const again = ideaToRevisit(outline);
  const toTask = (n: Node) => {
    const move = n.parent === IDEAS ? [...openList(outline, INBOX), ...moveTo(outline, [n.id], INBOX, null)] : [];
    run([...move, { t: 'set', id: n.id, f: 'kind', v: 'todo' }]);
    toast('It is a to-do now', { label: 'Show', run: () => reveal(n.id) });
  };
  return (
    <div className="page">
      <h1>Ideas</h1>
      {!all.length && <p className="empty">For what you are curious about, not what you have to do: things to read, try, buy, build or look into one day.</p>}
      {again && (
        <section className="again">
          <h2>Still interesting?</h2>
          <button className="what" onClick={() => reveal(again.id)}><span>{titleOf(again.text)}</span></button>
          <p>You left this alone for {age(again.updated)}.</p>
          <div className="buttons">
            <button className="primary" onClick={() => toTask(again)}>Make it a to-do</button>
            <button onClick={() => run([{ t: 'set', id: again.id, f: 'kind', v: 'idea' }])}>Keep it</button>
            <button onClick={() => { removeRows([rowOf(again.id)!]); toast('Let go', { label: 'Undo', run: undo }); }}>Let it go</button>
          </div>
        </section>
      )}
      {counts.size > 0 && (
        <div className="chips" role="group" aria-label="Tags">
          {[...counts].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([t, n]) => (
            <button key={t} aria-pressed={tag === t} onClick={() => setTag(tag === t ? null : t)}>{t} <small>{n}</small></button>
          ))}
        </div>
      )}
      <section>{shown.map((n) => <Entry key={n.id} node={n} detail={inside(n)} path={n.parent === IDEAS ? '' : pathOf(n.id)} />)}</section>
      <AddButton label="Add idea" />
    </div>
  );
}

const inside = (n: Node) => {
  const kids = outline.children(n.id).length;
  return kids ? `${kids} inside` : undefined;
};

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
              <span>{nameOf(shown.id)}{n.mirrorOf && ' (mirror)'}</span>
              <small>{[inside && `${inside} inside`, describeMoment(n.deleted!)].filter(Boolean).join('  ·  ')}</small>
            </div>
            <button onClick={() => { restoreFromTrash(n.id); toast('Restored', { label: 'Show', run: () => reveal(n.id) }); }}>Restore</button>
            {ask(n.id, 'Delete forever', () => forever([n.id]))}
          </div>
        );
      })}
    </div>
  );
}
