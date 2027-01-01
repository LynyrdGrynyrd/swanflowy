import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { X } from 'lucide-react';
import { addDays, deadlineIn, deadlineInWords, describeDue, describeRepeat, formatDate, joinDue, moveDue, parseDate, parseDue, schedule, splitDue, withDeadline, type Draft } from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { firstDayOfWeek } from '../locale.ts';
import { replaceText, undo } from '../outline/actions.ts';
import { permissionState, type Permission } from '../reminders.ts';
import { focusLater, run } from '../screen.ts';
import { useStore } from '../store.ts';
import { say, toast, ui } from '../ui.ts';
import { useRowOf, Veil } from '../Veil.tsx';
import './dialogs.css';

export function DatePicker() {
  const target = useStore(ui, (s) => s.datePicker);
  return target ? <DateDialog key={`${target.key}${target.start}`} target={target} /> : null;
}

function DateDialog({ target }: { target: NonNullable<ReturnType<typeof ui.get>['datePicker']> }) {
  const now = new Date();
  const row = useRowOf(target.key, () => ui.set({ datePicker: null }));
  /** As it was when the box opened. What another device writes meanwhile is merged with the change. */
  const [note] = useState(() => (row ? outline.get(row.cid)!.note : ''));
  const [value, setValue] = useState(target.date ?? formatDate(now));
  const [repeat, setRepeat] = useState(target.repeat ?? '');
  const [typed, setTyped] = useState('');
  /** Without one, a new deadline does not bring a day to work on it along. */
  const [chosen, setChosen] = useState(!!target.date);
  const [end, setEnd] = useState<string | null>(null);
  const [month, setMonth] = useState(() => { const d = parseDate(value); return new Date(d.getFullYear(), d.getMonth(), 1); });
  /** The day in the grid that Tab stops at. The arrow keys go on from there. */
  const [at, setAt] = useState(splitDue(value).day);
  if (!row) return null;
  const focus = { id: row.id, key: row.key, field: target.field, at: target.end };
  const close = () => {
    ui.set({ datePicker: null });
    focusLater(focus);
  };
  const show = (due: string) => {
    const read = splitDue(due);
    setChosen(true);
    setValue(read.date);
    setRepeat(read.repeat ?? '');
    look(parseDate(read.date));
  };
  const look = (d: Date) => {
    setAt(formatDate(d));
    setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
  };
  const dueOn = (date: string) => {
    if (!repeat) return date;
    if (target.date && repeat === target.repeat) return moveDue(joinDue(target.date, repeat), date);
    // Reading it once more finds the first day that fits: "every weekday" does not start on a Sunday.
    return parseDue(joinDue(date, repeat), now) ?? date;
  };
  const due = dueOn(value);
  const ids = target.ids;
  const { kind } = outline.get(row.cid)!;
  const details = note.split('\n').filter((s) => /^Takes \d+ \w+$/.test(s)).join(' · ');
  const before = deadlineIn({ note })?.date ?? '';
  const deadline = end ?? before;
  const canHave = !ids && (kind === 'todo' || !!before);
  const changed = canHave && deadline !== before;
  const withIt = (v: string) => withDeadline(v, deadline || null);
  // One step for Undo, and the date can be in the note as well.
  const newDeadline: Draft[] = changed ? [{ t: 'text', id: row.cid, f: 'note', base: note, v: withIt(note) }] : [];
  const both = !changed ? {} : target.field === 'note' ? { also: withIt } : { first: newDeadline };
  const guess = parseDue(typed, now);
  const work = guess ?? (chosen || !(changed || target.atDeadline) ? due : null);
  const inWords = (v: string | null, by = deadline) => [v && describeDue(v, now), (changed || !v) && (by ? deadlineInWords(by, now) : 'No deadline')].filter(Boolean).join(' · ');
  const apply = (v: string | null) => outline.oneUndo(() => {
    /** Without a new day only the deadline changes, and the "@" that opened the box goes. */
    const isMoved = v ? v !== (target.date && joinDue(target.date, target.repeat)) : target.end > target.start;
    if (!isMoved && !changed) return close();
    ui.set({ datePicker: null });
    if (ids && v) {
      const drafts = ids.flatMap((id) => {
        const node = outline.get(id);
        return node?.kind === 'todo' && node.done === null && !outline.isDeleted(id) ? [schedule(node, v)] : [];
      });
      if (run(drafts.filter((d) => d.t !== 'text' || d.v !== d.base))) toast(describeDue(v, now), { label: 'Undo', run: undo });
      else toast(drafts.length ? 'Already scheduled for that day' : 'None of those to-dos are still open');
      return;
    }
    const [text, old] = [target.seen, outline.get(row.cid)];
    const lead = target.start > 0 && !/\s$/.test(text.slice(0, target.start)) ? ' ' : '';
    if (!(isMoved ? replaceText(row, target.field, target.start, target.end, v ? `${lead}@${v}` : '', { spaced: !!v, text, ...both }) : run(newDeadline, focus))) return;
    // Another device can have chosen a later one meanwhile, and that stays. Without a change, Undo would take back something else.
    const node = outline.get(row.cid)!;
    if (node === old) return;
    const said = inWords(isMoved ? v : null, deadlineIn(node)?.date ?? '');
    // On the other pages the bullet may go out of sight.
    if (ui.get().page !== 'outline') toast(said, { label: 'Undo', run: undo });
    else say(said);
  }, target.undoKey);
  const clear = () => outline.oneUndo(() => {
    ui.set({ datePicker: null });
    replaceText(row, target.field, target.start, target.end, '', { spaced: false, text: target.seen, ...both });
  }, target.undoKey);
  const { day, time } = splitDue(value);
  const offset = (month.getDay() - firstDayOfWeek() + 7) % 7;
  const days = Array.from({ length: 42 }, (_, i) => new Date(month.getFullYear(), month.getMonth(), 1 - offset + i));
  const stop = days.some((d) => formatDate(d) === at) ? at : formatDate(month);
  const move = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!by) return;
    e.preventDefault();
    const grid = e.currentTarget;
    flushSync(() => look(addDays(parseDate(stop), by)));
    grid.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  };
  const soon = [['Today', 'today'], ['Tomorrow', 'tomorrow'], ['Weekend', 'saturday'], ['Next week', 'next week']].map(([name, when]) => [name!, parseDue(when!, now)!] as const);
  const repeats = ['every day', 'every weekday', 'every week', 'every 2 weeks', 'every month', 'every year'];
  if (repeat && !repeats.includes(repeat)) repeats.push(repeat);
  return (
    <Veil close={close}>
      <div className="dialog dates" role="dialog" aria-label="Date"><form onSubmit={(e) => { e.preventDefault(); apply(work); }}>
        {ids ? <p>Schedule {ids.length} open {ids.length === 1 ? 'to-do' : 'to-dos'}. Times and repeats stay the same.</p> : details && <p>{details}</p>}
        {!ids && <input autoFocus={!target.atDeadline && !matchMedia('(pointer: coarse)').matches} placeholder="tomorrow 5pm, every fri, 3 jan…" value={typed} aria-label="Type a date"
          onChange={(e) => { setTyped(e.target.value); const v = parseDue(e.target.value, now); if (v) show(v); else if (!e.target.value) setChosen(!!target.date); }} />}
        <div className="soon">
          {soon.map(([name, date]) => (
            <button type="button" key={name} aria-pressed={!!target.date && date === day} onClick={(e) => e.currentTarget.form!.reportValidity() && apply(dueOn(joinDue(date, time)))}>
              {name}<small>{parseDate(date).toLocaleDateString(undefined, { weekday: 'short' })}</small>
            </button>
          ))}
        </div>
        <div className="month">
          <button type="button" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button>
          <strong>{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</strong>
          <button type="button" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button>
        </div>
        <div className="grid" onKeyDown={move}>
          {days.slice(0, 7).map((d) => <span key={d.getDay()} aria-hidden>{d.toLocaleDateString(undefined, { weekday: 'narrow' })}</span>)}
          {days.map((d) => {
            const v = formatDate(d);
            return (
              <button type="button" key={v} aria-label={d.toLocaleDateString(undefined, { dateStyle: 'full' })} aria-pressed={!!work && v === day} aria-current={v === formatDate(now) ? 'date' : undefined}
                className={d.getMonth() === month.getMonth() ? '' : 'other'} tabIndex={v === stop ? 0 : -1} onClick={() => { setChosen(true); setValue(joinDue(v, time)); setAt(v); }}>{d.getDate()}</button>
            );
          })}
        </div>
        {!ids && <><label className="time">Remind me at
          <input type="time" className={time ? '' : 'none'} value={time} onChange={(e) => { setChosen(true); setValue(joinDue(day, e.target.value)); }} />
        </label>
        <label className="time">Repeat
          <select value={repeat} onChange={(e) => { setChosen(true); setRepeat(e.target.value); }}>
            <option value="">Never</option>
            {repeats.map((r) => <option key={r} value={r}>{describeRepeat(r).replace(/^e/, 'E')}</option>)}
          </select>
        </label></>}
        {canHave && (
          <div className="time"><label htmlFor="deadline">Deadline</label>
            <span>
              {deadline && <button type="button" className="icon" aria-label="Remove deadline" title="Remove deadline" onClick={(e) => { setEnd(''); (e.currentTarget.nextElementSibling as HTMLElement).focus(); }}><X size={16} /></button>}
              <input id="deadline" type="date" min="1980-01-01" max="2999-12-31" autoFocus={target.atDeadline} className={deadline ? '' : 'none'} value={deadline} onChange={(e) => setEnd(e.target.value)} />
            </span>
          </div>
        )}
        <p className="chosen" role="status">{inWords(work)}{work && splitDue(work).time && <Silent />}</p>
        <div className="actions">
          {target.date && <button type="button" onClick={(e) => e.currentTarget.form!.reportValidity() && clear()}>Remove date</button>}
          <button type="button" onClick={close}>Cancel</button>
          <button className="primary">Save</button>
        </div>
      </form></div>
    </Veil>
  );
}

/** For a date with a time, when nothing will happen at that time. */
function Silent() {
  const [state, setState] = useState<Permission>('unknown');
  useEffect(() => void permissionState().then(setState), []);
  return ['ask', 'denied', 'unavailable'].includes(state) && <small>Notifications are off, so this device will not remind you. See Settings.</small>;
}
