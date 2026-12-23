import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Flag } from 'lucide-react';
import { describeDue, describeRepeat, dueIn, findBullets, formatDate, parseDate, parseDue, plainText, ROOT, type Node } from '@swanflowy/core';
import { outline } from '../data/engine.ts';
import { replaceText } from '../outline/actions.ts';
import { commandsFor, type Command } from '../outline/commands.ts';
import { isMac } from '../outline/editor.ts';
import { selectedRows } from '../outline/OutlineView.tsx';
import { mirrorTo, moveInto } from '../outline/place.ts';
import { suggest } from '../outline/suggest.ts';
import { useStore } from '../store.ts';
import { focusLater, openBullet, reveal, rowOf, ui } from '../ui.ts';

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

/**
 * Covers the page behind a dialog or menu. It closes on the click, not on the press before it: otherwise the click of a
 * tap would land on whatever is underneath.
 */
export function Veil({ close, clear, children }: { close: () => void; clear?: boolean; children: React.ReactNode }) {
  const pressed = useRef(false);
  return (
    <div className={`veil${clear ? ' clear' : ''}`} onPointerDown={(e) => { pressed.current = e.target === e.currentTarget; }}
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
    <div className="popup suggest" ref={ref} role="listbox">
      {items.map((item, i) => (
        <button
          key={i} role="option" aria-selected={i === index}
          // Without this the bullet would lose the caret before the choice is applied.
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => { suggest.set({ items: [] }); item.pick(); }}
        >
          <span>{item.label}</span>{item.detail && <small>{item.detail}</small>}
        </button>
      ))}
    </div>
  );
}

export function ContextMenu() {
  const menu = useStore(ui, (s) => s.menu);
  const ref = usePlacement(menu?.x ?? 0, menu?.y ?? 0, menu?.y ?? 0, [menu], true);
  useEffect(() => {
    if (menu) ref.current?.querySelector<HTMLElement>('button:not(.flags *)')?.focus({ preventScroll: true });
  }, [menu]);
  if (!menu) return null;
  const row = rowOf(menu.key);
  if (!row) return null;
  const selected = selectedRows();
  const rows = selected.some((r) => r.key === row.key) ? selected : [row];
  const node = outline.get(row.cid)!;
  const commands = commandsFor(rows);
  const plain = commands.filter((c) => c.priority === undefined);
  const close = () => ui.set({ menu: null });
  const choose = (c: Command) => {
    close();
    c.run(rows);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const buttons = [...ref.current!.querySelectorAll('button')];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') buttons[(at + 1) % buttons.length]?.focus();
    else if (e.key === 'ArrowUp') buttons[(at - 1 + buttons.length) % buttons.length]?.focus();
    else if (e.key === 'Escape') {
      close();
      focusLater({ id: row.id, key: row.key });
    } else return;
    e.preventDefault();
  };
  return (
    <Veil close={close} clear>
      <div className="popup menu" ref={ref} role="menu" onKeyDown={onKeyDown}>
        <div className="flags">
          {commands.filter((c) => c.priority !== undefined).map((c) => (
            <button key={c.id} role="menuitem" className={c.id} data-command={c.id} title={c.label} aria-label={c.label} onClick={() => choose(c)}><Flag size={17} /></button>
          ))}
        </div>
        {plain.map((c, i) => (
          <button key={c.id} role="menuitem" className={i && plain[i - 1]!.group !== c.group ? 'split' : ''} data-command={c.id} onClick={() => choose(c)}>
            <span>{c.label}</span>{c.keys && <kbd>{c.keys}</kbd>}
          </button>
        ))}
        <p>{node.by && `Added by ${node.by}. `}Changed {new Date(node.updated).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</p>
      </div>
    </Veil>
  );
}

const pathOf = (n: Node) => outline.ancestors(n.id).map((a) => plainText(a.text) || '…').join(' › ');

/** Find a bullet by name: to go there, or as the target for moving and mirroring. */
export function Picker() {
  const request = useStore(ui, (s) => s.picker);
  const [text, setText] = useState('');
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { setText(''); setIndex(0); }, [request]);
  const found = useMemo((): (Node | null)[] => {
    if (!request) return [];
    const moving = new Set(request.ids.map((id) => outline.contentId(id)));
    const nodes = findBullets(outline, text, 40, (n) => ![...moving].some((id) => outline.isInside(n.id, id)));
    return 'home'.startsWith(text.trim().toLowerCase()) ? [null, ...nodes] : nodes;
  }, [request, text]);
  useEffect(() => void list.current?.children[index]?.scrollIntoView({ block: 'nearest' }), [index]);
  if (!request) return null;
  const close = () => ui.set({ picker: null });
  const choose = (node: Node | null) => {
    close();
    const id = node?.id ?? ROOT;
    if (request.mode === 'add') ui.set({ capture: { ...ui.get().capture!, to: id } });
    else if (request.mode === 'move') moveInto(request.ids, id);
    else if (request.mode === 'mirror') mirrorTo(request.ids, id);
    else if (!node || outline.children(node.id).length) openBullet(id);
    else reveal(id);
  };
  const label = { add: 'Add to…', jump: 'Go to…', move: 'Move to…', mirror: 'Mirror to…' }[request.mode];
  return (
    <Veil close={close}>
      <div className="dialog picker" role="dialog" aria-label={label}>
        <input
          autoFocus placeholder={label} value={text} aria-label={label}
          onChange={(e) => { setText(e.target.value); setIndex(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') setIndex((i) => Math.min(i + 1, found.length - 1));
            else if (e.key === 'ArrowUp') setIndex((i) => Math.max(i - 1, 0));
            else if (e.key === 'Enter' && index < found.length) choose(found[index]!);
            else if (e.key === 'Escape') close();
            else return;
            e.preventDefault();
          }}
        />
        <div className="results" ref={list}>
          {found.map((n, i) => (
            <button key={n?.id ?? ROOT} aria-selected={i === index} onClick={() => choose(n)}>
              <span className={n?.done ? 'struck' : ''}>{n ? plainText(n.text) : 'Home'}</span>
              {n && <small>{pathOf(n)}</small>}
            </button>
          ))}
          {!found.length && <p>No bullet has that name.</p>}
        </div>
      </div>
    </Veil>
  );
}

export function DatePicker() {
  const target = useStore(ui, (s) => s.datePicker);
  return target ? <DateDialog key={`${target.key}${target.start}`} target={target} /> : null;
}

function DateDialog({ target }: { target: NonNullable<ReturnType<typeof ui.get>['datePicker']> }) {
  const now = new Date();
  const [value, setValue] = useState(target.value ?? formatDate(now));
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
    const read = dueIn({ text: `@${due}`, note: '' })!;
    setValue(read.date);
    setRepeat(read.repeat ?? '');
    const d = parseDate(read.date);
    setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
  };
  // Reading it once more finds the first day that fits: "every weekday" does not start on a Sunday.
  const due = repeat ? (parseDue(`${value} ${repeat}`, now) ?? value) : value;
  const apply = (v = due) => {
    ui.set({ datePicker: null });
    const text = target.seen;
    const lead = target.start > 0 && !/\s$/.test(text.slice(0, target.start)) ? ' ' : '';
    replaceText(row, target.field, target.start, target.end, `${lead}@${v}`, true, text);
  };
  const clear = () => {
    ui.set({ datePicker: null });
    replaceText(row, target.field, target.start, target.end, '', false, target.seen);
  };
  const day = value.slice(0, 10);
  const time = value.slice(11);
  // The week starts on whatever day it does where the user lives.
  const locale = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
  const firstDay = (locale.getWeekInfo?.() ?? locale.weekInfo ?? { firstDay: 7 }).firstDay % 7;
  const offset = (month.getDay() - firstDay + 7) % 7;
  const days = Array.from({ length: 42 }, (_, i) => new Date(month.getFullYear(), month.getMonth(), 1 - offset + i));
  const guess = parseDue(typed, now);
  const repeats = ['every day', 'every weekday', 'every week', 'every 2 weeks', 'every month', 'every year'];
  if (repeat && !repeats.includes(repeat)) repeats.push(repeat);
  return (
    <Veil close={close}>
      <form className="dialog dates" role="dialog" aria-label="Date" onSubmit={(e) => { e.preventDefault(); apply(guess ?? due); }}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
        <input autoFocus={!matchMedia('(pointer: coarse)').matches} placeholder="tomorrow 5pm, every fri, 3 jan…" value={typed} aria-label="Type a date"
          onChange={(e) => { setTyped(e.target.value); const v = parseDue(e.target.value, now); if (v) show(v); }} />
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
                onClick={() => setValue(time ? `${v} ${time}` : v)}>{d.getDate()}</button>
            );
          })}
        </div>
        <label className="time">Remind me at
          <input type="time" value={time} onChange={(e) => setValue(e.target.value ? `${day} ${e.target.value}` : day)} />
        </label>
        <label className="time">Repeat
          <select value={repeat} onChange={(e) => setRepeat(e.target.value)}>
            <option value="">Never</option>
            {repeats.map((r) => <option key={r} value={r}>{describeRepeat(r).replace(/^e/, 'E')}</option>)}
          </select>
        </label>
        <div className="actions">
          {target.value && <button type="button" onClick={clear}>Remove</button>}
          <button type="button" onClick={close}>Cancel</button>
          <button className="primary">{describeDue(guess ?? due, now)}</button>
        </div>
      </form>
    </Veil>
  );
}

const KEYS: [string, [string, string][]][] = (() => {
  const M = isMac ? '⌘' : 'Ctrl';
  const A = isMac ? '⌥' : 'Alt';
  const shift = isMac ? `${M}/${A} ⇧` : 'Alt Shift';
  return [
    ['Write', [['Enter', 'New bullet'], ['Shift Enter', 'Note'], ['Tab / Shift Tab', 'Indent / outdent'], [`${shift} ↑ ↓`, 'Move bullet'],
      [`${M} J`, 'Quick add'], [`${M} Enter`, 'Complete'], [`${M} D`, 'Duplicate'], [`${M} Shift Backspace`, 'Delete'], [`${M} Z / ${M} Shift Z`, 'Undo / redo']]],
    ['Look around', [[`${M} ↑ ↓`, 'Collapse / expand'], [`${A} → ←`, 'Open bullet / go up'], [`${M} K`, 'Go to a bullet'], [`${M} F`, 'Search'],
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
      <div className="dialog help" role="dialog" aria-label="Keyboard and search help" tabIndex={-1} ref={(el) => el?.focus()} onKeyDown={(e) => e.key === 'Escape' && close()}>
        {KEYS.map(([name, keys]) => (
          <section key={name}>
            <h2>{name}</h2>
            <dl>{keys.map(([k, what]) => <div key={k}><dt>{k}</dt><dd>{what}</dd></div>)}</dl>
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
    <div className="toast" role="status">
      <span>{toast.text}</span>
      {toast.action && <button onPointerDown={(e) => e.preventDefault()} onClick={() => { ui.set({ toast: null }); toast.action!.run(); }}>{toast.action.label}</button>}
    </div>
  );
}
