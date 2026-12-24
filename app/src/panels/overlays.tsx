import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Ellipsis, X } from 'lucide-react';
import { blankNode, CHECK_INS, compareTexts, describeDue, describeMoment, describeRepeat, findBullets, finish, formatDate, indexing, joinDue, JOURNAL, LIST_FOR, MOMENTS, moveDue, parseDate, parseDue, respelling, ROOT, splitDue, titleOf, type FileRef, type Node, type Version } from '@swanflowy/core';
import { go, openBullet, placeFor, reveal } from '../address.ts';
import { messageOf } from '../data/api.ts';
import { api, outline, syncNow } from '../data/engine.ts';
import { useFileUrl } from '../data/files.ts';
import { ALT, MOD, MOVE } from '../keys.ts';
import { firstDayOfWeek } from '../locale.ts';
import { replaceText, undo } from '../outline/actions.ts';
import { keepPlace } from '../outline/caret.ts';
import { commandsFor, FIRST, type Command } from '../outline/commands.ts';
import { nameOf, pathOf } from '../outline/names.ts';
import { mirrorTo, moveInto } from '../outline/place.ts';
import { suggest } from '../outline/suggest.ts';
import { inPieces } from '../pieces.ts';
import { permissionState, type Permission } from '../reminders.ts';
import { focusLater, isTitle, rowOf, selectedRows } from '../screen.ts';
import { useStore } from '../store.ts';
import { toast, ui } from '../ui.ts';
import { pinch } from './pinch.ts';
import { PLACES, type Place } from './places.ts';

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

/** The boxes that are open, the top one last. */
const veils: { box: HTMLElement; goBack: () => void }[] = [];
const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select, textarea';

/**
 * Covers the page behind a dialog or menu. It closes on the click, not on the press before it: otherwise the click of a
 * tap would land on whatever is underneath.
 */
export function Veil({ close, escape = close, clear, children }: { close: () => void; escape?: () => void; clear?: boolean; children: React.ReactNode }) {
  const pressed = useRef(false);
  const latest = useRef(escape);
  latest.current = escape;
  const box = useRef<HTMLDivElement>(null);
  // Before anything inside takes the focus. When this one takes the place of another, that one knows where to go back to.
  const [goBack] = useState(() => keepPlace(veils.at(-1)?.goBack));
  // Wherever the focus is. What is inside may want the key first.
  useEffect(() => {
    const me = { box: box.current!, goBack };
    veils.push(me);
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || veils.at(-1) !== me) return;
      if (e.key === 'Escape') latest.current();
      else if (e.key === 'Tab') {
        const inside = [...me.box.querySelectorAll<HTMLElement>(FOCUSABLE)];
        const [end, start] = e.shiftKey ? [inside[0], inside.at(-1)] : [inside.at(-1), inside[0]];
        const at = document.activeElement as HTMLElement;
        // Before a title that only was given the focus, there is nothing but the page behind.
        if (me.box.contains(at) && at !== end && !(e.shiftKey && at.tabIndex < 0)) return;
        start?.focus();
      } else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      veils.splice(veils.indexOf(me), 1);
      goBack();
      document.removeEventListener('keydown', onKey);
    };
  }, []);
  return (
    <div className={`veil${clear ? ' clear' : ''}`} ref={box} onPointerDown={(e) => { pressed.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (pressed.current && e.target === e.currentTarget) close(); }}
      onContextMenu={clear ? (e) => { e.preventDefault(); close(); } : undefined}>
      {children}
    </div>
  );
}

export function SuggestList() {
  const { items, index, x, y, top } = useStore(suggest, (s) => s);
  const ref = usePlacement(x, top, y, [items, x, y]);
  useEffect(() => void ref.current?.children[index]?.scrollIntoView({ block: 'nearest' }), [index]);
  if (!items.length) return null;
  return (
    <div className="popup suggest" ref={ref} role="listbox" aria-label="Suggestions">
      {items.map((item, i) => (
        <button
          key={i} role="option" aria-selected={i === index}
          // Without this the bullet would lose the caret before the choice is applied.
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => { suggest.set({ items: [] }); item.pick(); }}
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
  if (!menu) return null;
  const row = rowOf(menu.key);
  if (!row) return null;
  const selected = selectedRows();
  const rows = selected.some((r) => r.key === row.key) ? selected : [row];
  const node = outline.get(row.cid)!;
  const commands = commandsFor(rows);
  const short = rows.length === 1 && !menu.all;
  const more: Command = { id: 'more', icon: Ellipsis, group: 3, label: 'More…', run: () => ui.set({ menu: { ...menu, all: true } }) };
  const plain = short ? FIRST.flatMap((id) => [...commands, more].filter((c) => c.id === id && !c.current && (id !== 'share' || isTitle(row)))) : commands.filter((c) => !c.strip);
  const close = () => ui.set({ menu: null });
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
  const strip = (name: Command['strip'], label: string) => (
    <div className="strip" role="group" aria-label={label}>
      {commands.filter((c) => c.strip === name).map((c) => (
        <button key={c.id} role="menuitemradio" aria-checked={c.current} className={c.id} data-command={c.id} onClick={() => choose(c)}><c.icon size={18} /><small>{c.label}</small></button>
      ))}
    </div>
  );
  return (
    <Veil close={close} clear>
      <div className="popup menu" ref={ref} role="menu" aria-label="Actions" onKeyDown={onKeyDown}>
        <strong>{rows.length > 1 ? `${rows.length} bullets` : titleOf(node.text) || nameOf(row.cid)}</strong>
        {strip('priority', 'Priority')}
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

/** Find a bullet by name: to go there, or as the target for moving and mirroring. */
export function Picker() {
  const request = useStore(ui, (s) => s.picker);
  const [text, setText] = useState('');
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { setText(''); setIndex(0); }, [request]);
  useEffect(() => (request ? inPieces(indexing(outline), () => {}) : undefined), [request]);
  const found = useMemo((): (Node | Place)[] => {
    if (!request) return [];
    const typed = text.trim().toLowerCase();
    const moving = new Set(request.ids.map((id) => outline.contentId(id)));
    // Nothing goes next to the people whose moments are kept, only to one of them.
    const fits = (n: Node) => !outline.isInside(n.id, CHECK_INS) && !(n.id === MOMENTS && request.mode !== 'jump') && ![...moving].some((id) => outline.isInside(n.id, id));
    const find = (name: string) => findBullets(outline, name, 40, (n) => fits(n) && !(n.id === JOURNAL && request.mode === 'jump'));
    const forgiving = (name: string) => {
      const exact = find(name);
      return exact.length ? exact : find(finish(respelling(outline, name)) ?? name);
    };
    // For something new the lists come first; typing finds any bullet.
    const nodes = request.mode === 'add' && !typed ? outline.children(ROOT).flatMap((id) => (id === MOMENTS ? outline.children(id) : [id])).flatMap((id) => outline.content(id) ?? []).filter((n) => n.text && n.done === null)
      : forgiving(text);
    // These can be chosen before there is anything in them.
    const lists = request.mode === 'jump' ? [] : Object.values(LIST_FOR).map((id) => outline.content(id) ?? blankNode(id, ROOT, '', { text: nameOf(id) }))
      .filter((n) => n.text.toLowerCase().startsWith(typed) && fits(n));
    // The first two letters are more likely to be the start of a bullet.
    const places = request.mode === 'jump' && typed.length > 2 ? Object.values(PLACES) : [PLACES.outline];
    return [...places.filter((p) => p.name.toLowerCase().startsWith(typed)), ...lists, ...nodes.filter((n) => !lists.some((l) => l.id === n.id))];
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
    else if (outline.children(id).length) openBullet(id);
    else reveal(id);
  };
  const label = { add: 'Add to…', jump: 'Go to…', move: 'Move to…', mirror: 'Mirror to…' }[request.mode];
  return (
    <Veil close={close}>
      <div className="dialog picker" role="dialog" aria-label={label}>
        <input
          autoFocus placeholder={request.mode === 'add' ? 'A list, or any bullet by name' : label} value={text} aria-label={label} role="combobox" aria-expanded aria-controls="results" aria-activedescendant={`result-${index}`}
          onChange={(e) => { setText(e.target.value); setIndex(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') setIndex((i) => Math.min(i + 1, found.length - 1));
            else if (e.key === 'ArrowUp') setIndex((i) => Math.max(i - 1, 0));
            else if (e.key === 'Enter' && index < found.length) choose(found[index]!);
            else return;
            e.preventDefault();
          }}
        />
        <div className="results" ref={list} id="results" role="listbox" aria-label="Found">
          {found.map((n, i) => 'to' in n ? (
            <button key={n.to} id={`result-${i}`} role="option" tabIndex={-1} aria-selected={i === index} onClick={() => choose(n)}><span><n.icon size={16} />{n.name}</span></button>
          ) : (
            <button key={n.id} id={`result-${i}`} role="option" tabIndex={-1} aria-selected={i === index} onClick={() => choose(n)}>
              <span className={n.done ? 'struck' : ''}>{nameOf(n.id)}</span>
              <small>{pathOf(n.id)}</small>
            </button>
          ))}
          {!found.length && <p>No bullet has that name.</p>}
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
  const [value, setValue] = useState(target.date ?? formatDate(now));
  const [repeat, setRepeat] = useState(target.repeat ?? '');
  const [typed, setTyped] = useState('');
  const [month, setMonth] = useState(() => { const d = parseDate(value); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const row = rowOf(target.key);
  if (!row) return null;
  const close = () => {
    ui.set({ datePicker: null });
    focusLater({ id: row.id, key: row.key, field: target.field, at: target.end });
  };
  const show = (due: string) => {
    const read = splitDue(due);
    setValue(read.date);
    setRepeat(read.repeat ?? '');
    const d = parseDate(read.date);
    setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
  };
  const dueOn = (date: string) => {
    if (!repeat) return date;
    if (target.date && repeat === target.repeat) return moveDue(joinDue(target.date, repeat), date);
    // Reading it once more finds the first day that fits: "every weekday" does not start on a Sunday.
    return parseDue(joinDue(date, repeat), now) ?? date;
  };
  const due = dueOn(value);
  const apply = (v = due) => {
    ui.set({ datePicker: null });
    const text = target.seen;
    const lead = target.start > 0 && !/\s$/.test(text.slice(0, target.start)) ? ' ' : '';
    replaceText(row, target.field, target.start, target.end, `${lead}@${v}`, true, text);
    // On the other pages the bullet may go out of sight.
    if (ui.get().page !== 'outline') toast(describeDue(v, now), { label: 'Undo', run: undo });
  };
  const clear = () => {
    ui.set({ datePicker: null });
    replaceText(row, target.field, target.start, target.end, '', false, target.seen);
  };
  const { day, time } = splitDue(value);
  const offset = (month.getDay() - firstDayOfWeek() + 7) % 7;
  const days = Array.from({ length: 42 }, (_, i) => new Date(month.getFullYear(), month.getMonth(), 1 - offset + i));
  const guess = parseDue(typed, now);
  const soon = [['Today', 'today'], ['Tomorrow', 'tomorrow'], ['Weekend', 'saturday'], ['Next week', 'next week']].map(([name, when]) => [name!, parseDue(when!, now)!] as const);
  const repeats = ['every day', 'every weekday', 'every week', 'every 2 weeks', 'every month', 'every year'];
  if (repeat && !repeats.includes(repeat)) repeats.push(repeat);
  return (
    <Veil close={close}>
      <div className="dialog dates" role="dialog" aria-label="Date"><form onSubmit={(e) => { e.preventDefault(); apply(guess ?? due); }}>
        <input autoFocus={!matchMedia('(pointer: coarse)').matches} placeholder="tomorrow 5pm, every fri, 3 jan…" value={typed} aria-label="Type a date"
          onChange={(e) => { setTyped(e.target.value); const v = parseDue(e.target.value, now); if (v) show(v); }} />
        <div className="soon">
          {soon.map(([name, date]) => (
            <button type="button" key={name} aria-pressed={!!target.date && date === day} onClick={() => apply(dueOn(joinDue(date, time)))}>
              {name}<small>{parseDate(date).toLocaleDateString(undefined, { weekday: 'short' })}</small>
            </button>
          ))}
        </div>
        <div className="month">
          <button type="button" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button>
          <strong>{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</strong>
          <button type="button" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button>
        </div>
        <div className="grid">
          {days.slice(0, 7).map((d) => <span key={d.getDay()}>{d.toLocaleDateString(undefined, { weekday: 'narrow' })}</span>)}
          {days.map((d) => {
            const v = formatDate(d);
            return (
              <button type="button" key={v} aria-pressed={v === day} className={`${d.getMonth() === month.getMonth() ? '' : 'other'}${v === formatDate(now) ? ' today' : ''}`}
                onClick={() => setValue(joinDue(v, time))}>{d.getDate()}</button>
            );
          })}
        </div>
        <label className="time">Remind me at
          <input type="time" className={time ? '' : 'none'} value={time} onChange={(e) => setValue(joinDue(day, e.target.value))} />
        </label>
        <label className="time">Repeat
          <select value={repeat} onChange={(e) => setRepeat(e.target.value)}>
            <option value="">Never</option>
            {repeats.map((r) => <option key={r} value={r}>{describeRepeat(r).replace(/^e/, 'E')}</option>)}
          </select>
        </label>
        <p className="chosen">{describeDue(guess ?? due, now)}{splitDue(guess ?? due).time && <Silent />}</p>
        <div className="actions">
          {target.date && <button type="button" onClick={clear}>Remove</button>}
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

export function History() {
  const id = useStore(ui, (s) => s.history);
  return id ? <HistoryDialog key={id} id={id} /> : null;
}

/** What the bullet said before, with the words marked that it does not have any more. */
function HistoryDialog({ id }: { id: string }) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    // What was typed just now is not on the server yet.
    void syncNow().then(() => api.json<Version[]>(`/api/versions/${id}`)).then(setVersions, (error) => setProblem(messageOf(error)));
  }, []);
  const node = outline.get(id);
  if (!node) return null;
  const close = () => ui.set({ history: null });
  const restore = (v: Version) => {
    close();
    outline.run((['text', 'note'] as const).map((f) => ({ t: 'text', id, f, base: node[f], v: v[f] })));
    toast('Restored', { label: 'Undo', run: undo });
  };
  const earlier = versions?.filter((v) => v.text !== node.text || v.note !== node.note);
  const marked = (text: string, now: string) => compareTexts(text, now).map((part, i) => (part.gone ? <mark key={i}>{part.text}</mark> : part.text));
  return (
    <Veil close={close}>
      <div className="dialog history" role="dialog" aria-label="History" tabIndex={-1} ref={(el) => el?.focus()}>
        <h2>History</h2>
        {earlier?.map((v, i) => (
          <section key={i}>
            <header><small>{describeMoment(v.at)}</small><button onClick={() => restore(v)}>Restore</button></header>
            {v.text && <p>{marked(v.text, node.text)}</p>}
            {v.note && <p className="note">{marked(v.note, node.note)}</p>}
          </section>
        ))}
        {(problem || !earlier?.length) && <p className="none">{problem || (earlier ? 'No earlier versions yet.' : 'Looking…')}</p>}
      </div>
    </Veil>
  );
}

const KEYS: [string, [string, string][]][] = (() => {
  const [M, A] = [MOD, ALT].map((k) => k.replace('+', ''));
  return [
    ['Write', [['Enter', 'New bullet'], ['Shift Enter', 'Note'], ['Tab / Shift Tab', 'Indent / outdent'], [`${MOVE} ↑ ↓`, 'Move bullet'],
      [`${M} J`, 'Quick add'], [`${M} Enter`, 'Complete'], [`${M} D`, 'Duplicate'], [`${M} Shift M`, 'Move to…'], [`${M} Shift Backspace`, 'Delete'], [`${M} Z / ${M} Shift Z`, 'Undo / redo']]],
    ['Look around', [[`${M} ↑ ↓`, 'Collapse / expand'], [`${A} → ←`, 'Open bullet / go up'], [`${M} K`, 'Go to a bullet or page'], [`${M} F`, 'Search'],
      ['Shift ↑ ↓', 'Select bullets'], [`${M} Shift O`, 'Show or hide completed']]],
    ['Format', [[`${M} B / I / E`, 'Bold / italic / code'], [`${M} Shift X / H`, 'Strike / highlight'], ['# @', 'Tag, person or date'],
      ['[[', 'Link to a bullet'], ['((', 'Mirror a bullet'], ['/', 'All actions']]],
    ['Search for', [['#tag  -word  "a phrase"', 'Tags, exclusions, phrases'], ['this OR that', 'Either'], ['is:done  is:todo  is:idea  is:starred', 'State'], ['priority:1  by:agent', 'Priority, author'],
      ['has:note  has:file  has:date', 'Contents'], ['date:today  date:week  date:overdue', 'Dates'], ['before:jan_5  after:fri', 'Date range'], ['changed:2d  created:1w', 'Recent work']]],
  ];
})();

export function Help() {
  const open = useStore(ui, (s) => s.help);
  if (!open) return null;
  const close = () => ui.set({ help: false });
  return (
    <Veil close={close}>
      <div className="dialog help" role="dialog" aria-label="Keyboard and search help" tabIndex={-1} ref={(el) => el?.focus()}>
        {KEYS.map(([name, keys]) => (
          <section key={name}>
            <h2>{name}</h2>
            <dl>{keys.map(([k, what]) => <div key={k}><dt>{what}</dt><dd>{name === 'Search for' ? <code>{k}</code> : k.split(' ').map((part, i) => (part === '/' && k !== '/' ? ' / ' : <kbd key={i}>{part}</kbd>))}</dd></div>)}</dl>
          </section>
        ))}
      </div>
    </Veil>
  );
}

export function Toast() {
  const toast = useStore(ui, (s) => s.toast);
  if (!toast) return null;
  return (
    <div className="toast" role="status" key={toast.text}>
      <span>{toast.text}</span>
      {toast.action && <button onPointerDown={(e) => e.preventDefault()} onClick={() => { ui.set({ toast: null }); toast.action!.run(); }}>{toast.action.label}</button>}
    </div>
  );
}
