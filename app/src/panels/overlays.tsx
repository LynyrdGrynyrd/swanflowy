import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Ellipsis, X } from 'lucide-react';
import { blankNode, CHECK_INS, describeMoment, findingBullets, indexing, JOURNAL, LIST_FOR, MOMENTS, respelling, ROOT, searchOf, type FileRef, type Node } from '@swanflowy/core';
import { go, openBullet, placeFor, reveal } from '../address.ts';
import { outline } from '../data/engine.ts';
import { useFileUrl } from '../data/files.ts';
import { commandsFor, FIRST, type Command } from '../outline/commands.ts';
import { labelOf, nameOf, pathOf } from '../outline/names.ts';
import { mirrorTo, moveInto } from '../outline/place.ts';
import { pointTo } from '../outline/suggest.ts';
import { inPieces } from '../pieces.ts';
import { PLACES, type Place } from '../places.ts';
import { focusLater, isTitle, selectedRows, suggest } from '../screen.ts';
import { useStore } from '../store.ts';
import { said, ui, type PickerRequest } from '../ui.ts';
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
