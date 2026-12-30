import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Ellipsis, X } from 'lucide-react';
import { addDays, blankNode, CHECK_INS, deadlineIn, deadlineInWords, describeDue, describeMoment, describeRepeat, findingBullets, formatDate, indexing, joinDue, JOURNAL, LIST_FOR, MOMENTS, moveDue, parseDate, parseDue, respelling, ROOT, schedule, searchOf, splitDue, withDeadline, type Draft, type FileRef, type Node } from '@swanflowy/core';
import { go, openBullet, placeFor, reveal } from '../address.ts';
import { outline } from '../data/engine.ts';
import { useFileUrl } from '../data/files.ts';
import { firstDayOfWeek } from '../locale.ts';
import { replaceText, undo } from '../outline/actions.ts';
import { commandsFor, FIRST, type Command } from '../outline/commands.ts';
import { labelOf, nameOf, pathOf } from '../outline/names.ts';
import { mirrorTo, moveInto } from '../outline/place.ts';
import { pointTo } from '../outline/suggest.ts';
import { inPieces } from '../pieces.ts';
import { PLACES, type Place } from '../places.ts';
import { permissionState, type Permission } from '../reminders.ts';
import { focusLater, isTitle, run, selectedRows, suggest } from '../screen.ts';
import { useStore } from '../store.ts';
import { said, say, toast, ui, type PickerRequest } from '../ui.ts';
import { useRowOf, Veil } from '../Veil.tsx';
import { pinch } from './pinch.ts';

/**
 * Keeps a floating box inside the part of the screen that the keyboard leaves free. With `cover` it may lie over the
 * place it belongs to; otherwise it goes above or below it.
 */
function usePlacement(x: number, top: number, bottom: number, deps: unknown[], cover = false) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const vv = window.visualViewport;
    const [w, h] = [vv?.width ?? innerWidth, (vv?.height ?? innerHeight) + (vv?.offsetTop ?? 0)];
    const space = (cover ? h : Math.max(h - bottom, top)) - 16;
    el.style.maxHeight = `${Math.max(120, space)}px`;
    const box = el.getBoundingClientRect();
    const below = bottom + box.height + 8 <= h || h - bottom >= top;
    el.style.left = `${Math.max(8, Math.min(x, w - box.width - 8))}px`;
    el.style.top = `${cover ? Math.max(8, Math.min(bottom + 4, h - box.height - 8)) : below ? bottom + 4 : Math.max(8, top - box.height - 4)}px`;
  }, deps);
  return ref;
}

export function SuggestList() {
  const { items, index, x, y, top } = useStore(suggest, (s) => s);
  const ref = usePlacement(x, top, y, [items, x, y]);
  const pressed = useRef<HTMLElement>(null);
  useEffect(() => void ref.current?.children[index]?.scrollIntoView({ block: 'nearest' }), [index]);
  useLayoutEffect(() => (items.length ? pointTo(index) : undefined), [items, index]);
  if (!items.length) return null;
  return (
    <div className="popup suggest" ref={ref} id="suggestions" role="listbox" aria-label="Suggestions">
      {items.map((item, i) => (
        <button
          // Another line in its place is another button. When a line comes or moves under a finger that is down already, nothing is chosen.
          key={`${i} ${item.label} ${item.detail}`} id={`suggestion-${i}`} role="option" tabIndex={-1} aria-selected={i === index}
          // Without this the bullet would lose the caret before the choice is applied.
          onPointerDown={(e) => { e.preventDefault(); pressed.current = e.currentTarget; }}
          onPointerCancel={() => { pressed.current = null; }}
          onClick={(e) => {
            const isOther = pressed.current && pressed.current !== e.currentTarget;
            pressed.current = null;
            if (isOther) return;
            suggest.set({ items: [] });
            item.pick();
          }}
        >
          {item.icon && <item.icon size={16} />}<span>{item.label}</span>{item.detail && <small>{item.detail}</small>}
        </button>
      ))}
    </div>
  );
}

export function ContextMenu() {
  const menu = useStore(ui, (s) => s.menu);
  const ref = usePlacement(menu?.x ?? 0, menu?.y ?? 0, menu?.y ?? 0, [menu], true);
  useEffect(() => {
    if (menu) ref.current?.querySelector<HTMLElement>('button:not(.strip *)')?.focus({ preventScroll: true });
  }, [menu]);
  const close = () => ui.set({ menu: null });
  const row = useRowOf(menu?.key, close);
  if (!menu || !row) return null;
  const selected = selectedRows();
  const rows = selected.some((r) => r.key === row.key) ? selected : [row];
  const node = outline.get(row.cid)!;
  const commands = commandsFor(rows);
  const short = rows.length === 1 && !menu.all;
  const more: Command = { id: 'more', icon: Ellipsis, group: 3, label: 'More…', run: () => ui.set({ menu: { ...menu, all: true } }) };
  const plain = short ? FIRST.flatMap((id) => [...commands, more].filter((c) => c.id === id && !c.current && (isTitle(row) || (id !== 'share' && id !== 'quiet')) && (id !== 'star' || node.starred !== null) && (id !== 'copy' || rows === selected))) : commands.filter((c) => !c.strip);
  const choose = (c: Command) => {
    close();
    if (!c.current) c.run(rows);
    // The menu took the keyboard of a phone away. After a priority or a kind, the writing goes on.
    if (c.strip) menu.back?.();
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const buttons = [...ref.current!.querySelectorAll('button')];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step) {
      // Up and down go to the next line, left and right along it.
      const line = (b?: HTMLElement) => b?.offsetTop;
      const along = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
      const order = buttons.map((_, i) => buttons[(at + step * (i + 1) + 2 * buttons.length) % buttons.length]!);
      order.find((b) => (line(b) === line(buttons[at])) === along)?.focus();
    } else if (e.key === 'Escape') {
      close();
      focusLater({ id: row.id, key: row.key });
    } else return;
    e.preventDefault();
  };
  const strip = (name: Command['strip'], label: string) => commands.some((c) => c.strip === name) && (
    <div className="strip" role="group" aria-label={label}>
      {commands.filter((c) => c.strip === name).map((c) => (
        <button key={c.id} role="menuitemradio" aria-checked={c.current} className={c.id} data-command={c.id} onClick={() => choose(c)}><c.icon size={18} /><small>{c.label}</small></button>
      ))}
    </div>
  );
  return (
    <Veil close={close} clear>
      <div className="popup menu" ref={ref} role="menu" aria-label="Actions" onKeyDown={onKeyDown}>
        <strong>{rows.length > 1 ? `${rows.length} bullets` : labelOf(row.cid)}</strong>
        {/* For what is no to-do, it is among the rest. */}
        {(!short || node.kind === 'todo' || node.priority) && strip('priority', 'Priority')}
        {menu.all && strip('kind', 'Kind')}
        <div className="list">
          {plain.map((c, i) => (
            <button key={c.id} role="menuitem" className={!short && i && plain[i - 1]!.group !== c.group ? 'split' : ''} data-command={c.id} onClick={() => choose(c)}>
              <c.icon size={16} /><span>{c.label}</span>{c.keys && <kbd>{c.keys}</kbd>}
            </button>
          ))}
        </div>
        <p>{node.by && `Added by ${node.by}. `}Changed {describeMoment(node.updated)}</p>
      </div>
    </Veil>
  );
}

function* choices(request: PickerRequest, text: string) {
  const typed = text.trim().toLowerCase();
  const moving = new Set(request.ids.map((id) => outline.contentId(id)));
  // Nothing goes next to the people whose moments are kept, only to one of them.
  const fits = (n: Node) => !outline.isInside(n.id, CHECK_INS) && !(n.id === MOMENTS && request.mode !== 'jump') && ![...moving].some((id) => outline.isInside(n.id, id));
  const find = (name: string) => findingBullets(outline, name, 40, (n) => fits(n) && !(n.id === JOURNAL && request.mode === 'jump'));
  // For something new the lists come first; typing finds any bullet.
  let nodes = request.mode === 'add' && !typed ? outline.children(ROOT).flatMap((id) => (id === MOMENTS ? outline.children(id) : [id])).flatMap((id) => outline.content(id) ?? []).filter((n) => n.text && n.done === null)
    : yield* find(text);
  if (!nodes.length && typed) {
    const instead = yield* respelling(outline, text);
    if (instead) nodes = yield* find(instead);
  }
  // These can be chosen before there is anything in them.
  const lists = request.mode === 'jump' ? [] : Object.values(LIST_FOR).map((id) => outline.content(id) ?? blankNode(id, ROOT, '', { text: nameOf(id) }))
    .filter((n) => n.text.toLowerCase().startsWith(typed) && fits(n));
  // The first two letters are more likely to be the start of a bullet.
  const places = request.mode === 'jump' && typed.length > 2 ? Object.values(PLACES) : [PLACES.outline];
  return [...places.filter((p) => p.name.toLowerCase().startsWith(typed)), ...lists, ...nodes.filter((n) => !lists.some((l) => l.id === n.id))];
}

const nextChoice = (i: number, key: string, length: number) => Math.max(0, Math.min(i + (key === 'ArrowDown' ? 1 : -1), length - 1));

/** Find a bullet by name: to go there, or as the target for moving and mirroring. */
export function Picker() {
  const request = useStore(ui, (s) => s.picker);
  const [text, setText] = useState('');
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const [found, setFound] = useState<(Node | Place)[]>([]);
  const [busy, setBusy] = useState(true);
  const press = useRef<(key: string) => void>(() => {});
  useEffect(() => { setText(''); setIndex(0); }, [request]);
  // Once there is input, the lookup itself reads every title.
  useEffect(() => (request && !text && !busy ? inPieces(indexing(outline), () => {}) : undefined), [request, text, busy]);
  useLayoutEffect(() => {
    setBusy(true);
    if (!request) {
      press.current = () => {};
      setFound((items) => items.length ? [] : items);
      return;
    }
    // Keys pressed during a long lookup belong to this input only. A new letter cancels them along with the lookup.
    const pressed: string[] = [];
    press.current = (key) => pressed.push(key);
    return inPieces(choices(request, text), (items) => {
      setBusy(false);
      setFound(items);
      let at = 0;
      press.current = (key) => {
        if (key === 'Enter') {
          const item = items[at];
          if (item) choose(item);
        } else {
          at = nextChoice(at, key, items.length);
          setIndex(at);
        }
      };
      for (const key of pressed) {
        press.current(key);
        if (key === 'Enter') break;
      }
    });
  }, [request, text]);
  useEffect(() => void list.current?.children[index]?.scrollIntoView({ block: 'nearest' }), [index]);
  if (!request) return null;
  const close = () => ui.set({ picker: null });
  const choose = (to: Node | Place) => {
    close();
    const node = 'id' in to ? to : null;
    const id = placeFor(node?.id ?? ROOT);
    if (request.mode === 'add') ui.set({ capture: { ...ui.get().capture!, to: id } });
    else if (request.mode === 'move') moveInto(request.ids, id);
    else if (request.mode === 'mirror') mirrorTo(request.ids, id);
    else if ('to' in to) go(to.to);
    else if (searchOf(to.text)) go(searchOf(to.text)!);
    else if (outline.children(id).length) openBullet(id);
    else reveal(id);
  };
  const label = { add: 'Add to…', jump: 'Go to…', move: 'Move to…', mirror: 'Mirror to…' }[request.mode];
  return (
    <Veil close={close}>
      <div className="dialog picker" role="dialog" aria-label={label}>
        <input
          autoFocus placeholder={request.mode === 'add' ? 'A list, or any bullet by name' : label} value={text} aria-label={label} role="combobox" aria-expanded aria-controls="results" aria-activedescendant={!busy && found[index] ? `result-${index}` : undefined}
          onChange={(e) => { setText(e.target.value); setIndex(0); }}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') return;
            if (e.nativeEvent.isComposing) return;
            press.current(e.key);
            e.preventDefault();
          }}
        />
        <div className="results" ref={list} id="results" role="listbox" aria-label="Found" aria-busy={busy} inert={busy}>
          {found.map((n, i) => 'to' in n ? (
            <button key={n.to} id={`result-${i}`} role="option" tabIndex={-1} aria-selected={i === index} onClick={() => choose(n)}><span><n.icon size={16} />{n.name}</span></button>
          ) : (
            <button key={n.id} id={`result-${i}`} role="option" tabIndex={-1} aria-selected={i === index} onClick={() => choose(n)}>
              <span className={n.done ? 'struck' : ''}>{nameOf(n.id)}</span>
              <small>{pathOf(n.id)}</small>
            </button>
          ))}
          {!found.length && <p>{busy ? 'Searching…' : 'No bullet has that name.'}</p>}
        </div>
      </div>
    </Veil>
  );
}

/** A picture over the whole screen. Two fingers make it larger, and a tap anywhere closes it. */
export function Enlarged() {
  const file = useStore(ui, (s) => s.picture);
  return file && <Large file={file} />;
}

function Large({ file }: { file: FileRef }) {
  const { url, error } = useFileUrl(file);
  const close = () => ui.set({ picture: null });
  return (
    <Veil close={close}>
      <figure className="enlarged" ref={pinch} role="dialog" aria-label={file.name} onClick={close}>
        {url ? <img src={url} alt={file.name} /> : <span>{error ?? 'Loading…'}</span>}
        <button aria-label="Close" autoFocus><X size={20} /></button>
      </figure>
    </Veil>
  );
}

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
  const apply = (v: string | null) => {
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
  };
  const clear = () => {
    ui.set({ datePicker: null });
    replaceText(row, target.field, target.start, target.end, '', { spaced: false, text: target.seen, ...both });
  };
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

export function Toast() {
  const toast = useStore(ui, (s) => s.toast);
  const { text, n } = useStore(said, (s) => s);
  return (
    // It is here all the time, because what comes together with its region is often not read out. Only what is new in it is said.
    <div role="status" aria-atomic="false">
      {text && <span className="unseen" key={n}>{text}</span>}
      {toast && (
        <div className="toast" key={toast.text}>
          <span>{toast.text}</span>
          {toast.action && <button onPointerDown={(e) => e.preventDefault()} onClick={() => { ui.set({ toast: null }); toast.action!.run(); }}>{toast.action.label}</button>}
        </div>
      )}
    </div>
  );
}
