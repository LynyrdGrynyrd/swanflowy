import { useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { checkedOn, checkIn, checkIns, isAnswer, isWeather, isYesOrNo, nodeLink, questions, readDay, readNumber, titleOf, toFace, type CheckIn, type Node } from '@swanflowy/core';
import { linkProps } from '../address.ts';
import { outline, useOutlineVersion } from '../data/engine.ts';
import { run } from '../screen.ts';
import { openCapture } from '../ui.ts';
import { WeatherSource } from './WeatherSource.tsx';

const FACES = ['awful', 'bad', 'okay', 'good', 'great'];
const MOUTHS = ['M8 16.5q4-4 8 0', 'M8.5 15.8q3.5-2 7 0', 'M8.5 15h7', 'M8.5 14.2q3.5 2 7 0', 'M8 13.5q4 4.5 8 0'];

/** With `filled` it has the color of the mood. */
export const Face = ({ value, size = 22, filled }: { value: number; size?: number; filled?: boolean }) => (
  <svg className={filled ? 'filled' : undefined} data-mood={toFace(value)} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" role="img" aria-label={faceOf(value)}>
    <circle cx="12" cy="12" r="9.5" />
    <path d={MOUTHS[toFace(value) - 1]} />
    <path d="M9 9.5h.01M15 9.5h.01" strokeWidth="2.4" />
  </svg>
);
export const faceOf = (value: number) => FACES[toFace(value) - 1]!;

/** A name in the middle of a sentence. One like "TV" stays as it is. */
export const inside = (name: string) => (/^\p{Lu}(?!\p{Lu})/u.test(name) ? name[0]!.toLowerCase() + name.slice(1) : name);

/** What was checked in, in words: "good", "walk", "2 coffee", "7.5 h sleep". */
export function inWords({ name, kind, unit }: CheckIn, value: number): string {
  if (kind === 'faces') return faceOf(value);
  if (isYesOrNo(kind)) return value ? inside(name) : `no ${inside(name)}`;
  return [value, unit, inside(name)].filter((part) => part !== '').join(' ');
}

/** Everything that was checked in on a day: "good, walk, 2 coffee". */
export function DayInWords({ day }: { day: string }) {
  const { values } = readDay(outline, day);
  const words = checkIns(outline).filter((c) => values.has(c.key)).map((c) => inWords(c, values.get(c.key)!));
  return words.length > 0 && <p className="hint">{words.join(', ')}</p>;
}

/** Everything that can be checked in, for one day. */
export function CheckLine({ day }: { day: string }) {
  useOutlineVersion();
  // The server adds the weather when the day is over. Until then there is nothing to tap.
  const all = checkIns(outline).filter((c) => c.kind !== 'words' && (!isWeather(c) || checkedOn(outline, day, c) !== null));
  if (!all.length) return null;
  return (
    <div className="check-line" role="group" aria-label="Check-ins">
      {all.map((c) => {
        const Control = CONTROLS[c.kind as keyof typeof CONTROLS];
        return <Control key={`${day}:${c.id}`} c={c} value={checkedOn(outline, day, c)} set={(v) => run(checkIn(outline, day, c, v))} />;
      })}
      {all.some(isWeather) && <WeatherSource />}
    </div>
  );
}

interface Control {
  c: CheckIn;
  value: number | null;
  /** With null it is as if it was never checked in. */
  set: (value: number | null) => void;
}

const Faces = ({ c, value, set }: Control) => (
  <span className="faces" role="group" aria-label={c.name}>
    {FACES.map((face, i) => (
      <button key={face} data-mood={value === i + 1 ? i + 1 : undefined} aria-pressed={value === i + 1} aria-label={`${c.name}: ${face}`} title={`${c.name}: ${face}`} onClick={() => set(value === i + 1 ? null : i + 1)}><Face value={i + 1} /><small>{face}</small></button>
    ))}
  </span>
);

const YesOrNo = ({ c, value, set }: Control) => <button className="pill" aria-pressed={!!value} onClick={() => set(value ? null : 1)}>{c.name}</button>;

const Count = ({ c, value, set }: Control) => {
  const [n, of] = c.goal?.per === 'day' ? [value ?? 0, `of ${c.goal.n} `] : [value || null, ''];
  return (
    <span className={`pill${value ? ' on' : ''}`}>
      {!!value && <button aria-label={`One less: ${c.name}`} onClick={() => set(value > 1 ? value - 1 : null)}><Minus size={15} /></button>}
      <button aria-label={`One more: ${n === null ? c.name : `${n} ${of}${inside(c.name)}`}`} onClick={() => set((value ?? 0) + 1)}>
        {n === null ? c.name : <span><b>{n}</b> {of}{inside(c.name)}</span>}
        <Plus size={15} />
      </button>
    </span>
  );
};

function Amount({ c, value, set }: Control) {
  const [editing, setEditing] = useState<{ before: number | null; last: number | null; group: symbol; incoming: number }>();
  /** It was ended with a key, and the focus goes back to the button. */
  const byKey = useRef(false);
  const what = `${c.unit ? `${c.unit} ` : ''}${inside(c.name)}`;
  if (!editing) return <button className="pill" autoFocus={byKey.current} aria-pressed={value !== null} onClick={() => setEditing({ before: value, last: value, group: Symbol(), incoming: outline.incomingSearchVersion })}>{value === null ? c.name : <span><b>{value}</b> {what}</span>}</button>;
  return (
    <label className="pill">
      <input
        autoFocus inputMode="decimal" size={4} defaultValue={editing.before ?? ''} aria-label={c.unit ? `${c.name} in ${c.unit}` : c.name} onFocus={(e) => { byKey.current = false; e.target.select(); }}
        onChange={(e) => {
          // Keep the typing, like "7," or "7:3", in the field. Save each number as soon as it makes sense.
          const v = readNumber(e.currentTarget.value);
          if (v === undefined || v === value) return;
          const edit = editing.last === value ? editing : { before: value, group: Symbol(), incoming: outline.incomingSearchVersion };
          setEditing({ ...edit, last: v });
          outline.oneUndo(() => set(v), edit.group);
        }}
        onBlur={() => setEditing(undefined)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' && e.key !== 'Enter') return;
          // Escape takes back what was typed here, leaving a newer check-in from another device alone.
          if (e.key === 'Escape' && editing.last === value) {
            const canceled = editing.incoming === outline.incomingSearchVersion && outline.cancelUndo(editing.group);
            if (!canceled && value !== editing.before) outline.oneUndo(() => set(editing.before), editing.group);
          }
          // Or the same Enter would press the button.
          e.preventDefault();
          byKey.current = true;
          e.currentTarget.blur();
        }}
      />
      {what}
    </label>
  );
}

const CONTROLS = { faces: Faces, yes: YesOrNo, count: Count, number: Amount };

/** What was written on a day, as plain lines. An answer has the name of its question above it. */
export function Written({ nodes, most }: { nodes: readonly Node[]; most: number }) {
  const asked = questions(outline);
  const names = nodes.map((n) => asked.find((c) => isAnswer(n, c))?.name);
  return (
    <>
      {nodes.slice(0, most).map((n, i) => (
        <p key={n.id}>{names[i] && names[i] !== names[i - 1] && <small className="asked">{names[i]}</small>}{titleOf(n.text) || n.files[0]?.name || '…'}</p>
      ))}
      {nodes.length > most && <p className="rest">and {nodes.length - most} more</p>}
    </>
  );
}

/** The questions that have no answer yet on a day. */
export function Questions({ day }: { day: string }) {
  useOutlineVersion();
  const { written } = readDay(outline, day);
  return questions(outline).filter((c) => !written.some((n) => isAnswer(n, c)))
    .map((c) => {
      const question = c.question || c.name;
      return <button key={c.id} className="jot" onClick={() => openCapture({ as: 'note', to: day, answers: { key: c.key, question } })}>{question}</button>;
    });
}

/** The part of the page of today that is not about what has to be done. */
export function AboutToday({ day }: { day: string }) {
  useOutlineVersion();
  const { written } = readDay(outline, day);
  // Today already lists to-dos with their checkboxes.
  const lines = written.filter((n) => n.kind !== 'todo');
  return (
    <div className="about">
      <CheckLine day={day} />
      {lines.length > 0 && <a className="written" {...linkProps(nodeLink(day))}><Written nodes={lines} most={3} /></a>}
      <Jot day={day} more={lines.length > 0} />
    </div>
  );
}

export const Jot = ({ day, more }: { day: string; more?: boolean }) => (
  <>
    <Questions day={day} />
    <button className="jot" onClick={() => openCapture({ as: 'note', to: day })}>{more ? 'Write more about today…' : 'Write about today…'}</button>
  </>
);
