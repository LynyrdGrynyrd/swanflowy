import { hiddenFrom, isMadeAlike, isPage, moveTo, NEVER, ROOT, type Draft, type Node, type Outline } from '@swanflowy/core';

// What of the log of the agents can still be undone, and how. It only looks at the outline and at the lines, and changes nothing but their times.

/** When something was changed last: before an agent did something to it, and after. */
type Times = [was: number, at: number];
/** What undoes something, with the times of that part of the bullet, and of all that is in it. Lines from before 0.17.0 have none. */
export type Undo = Draft & { part?: Times; whole?: Times };
/** Something that an agent did, and what undoes it. */
export interface Entry { n: number; at: number; agent: string; drafts: Undo[] }
/** What of it is still so, what is left of it for later, and all the bullets that it was about. */
export type Left = Entry & { rest: Undo[]; ids: Set<string> };

/** A line of an older version has no times. Then somebody may have been in that bullet before it. */
const foundBy = (d: Undo, of: 'part' | 'whole', at: number): Times => d[of] ?? [of === 'whole' ? Number.MAX_SAFE_INTEGER : 0, at];

const partOf = (d: Draft) => `${d.id} ${d.t === 'set' ? d.f : d.t}`;
/** When that part of a bullet was changed last. */
const changedAt = (node: Node | undefined, d: Draft) => (d.t === 'set' ? node?.st[d.f] : d.t === 'move' ? node?.st.move : node?.updated) ?? 0;
/** When anybody did anything with it. That it is folded says nothing. */
const touchedAt = (node: Node | undefined) => {
  if (!node) return 0;
  const { collapsed, ...st } = node.st;
  return Math.max(node.updated, ...Object.values(st));
};
/** What undoes something, and what it found and left. */
export const withTimes = (d: Draft, was: Node | undefined, now: Node | undefined) =>
  ({ ...d, part: [changedAt(was, d), changedAt(now, d)], whole: [touchedAt(was), touchedAt(now)] }) satisfies Undo;
/** Both, and what they are called by. */
const timesOf = (node: Node | undefined, d: Draft) => [['part', partOf(d), changedAt(node, d)], ['whole', d.id, touchedAt(node)]] as const;
export const isDeleting = (d: Draft) => d.t === 'set' && d.f === 'deleted' && d.v !== null;
const isRestoring = (d: Draft) => d.t === 'set' && d.f === 'deleted' && d.v === null;

/**
 * Only what is still as the agent left it. What was moved, set or deleted again since then was the owner, and stays so. What
 * is on a page that agents do not see also stays there when somebody wrote in it since, or moved what it is in. And what
 * was changed again later by an agent waits for that to be undone.
 */
export function asLeft(o: Outline, lines: Entry[], isAsked: (e: Entry) => boolean, isCareful: boolean): Left[] {
  const asked = new Set(lines.filter(isAsked));
  const since = lines.slice(0, lines.findLastIndex((e) => asked.has(e)) + 1);
  const ids = new Set([...asked].flatMap(({ drafts }) => drafts.map(({ id }) => id)));

  // Back through what agents did. What one of them found has to be what the one before it left, or somebody else was there in between.
  const byOthers = { part: new Set<Undo>(), whole: new Set<Undo>() };
  const goBack = (found: Map<string, number>, e: Entry) => {
    const before = e.drafts.flatMap((d) => timesOf(o.get(d.id), d).map(([of, key, now]) => {
      const [was, at] = foundBy(d, of, e.at);
      // Whoever did something else with that bullet went on with it, also when it was another agent.
      if (of === 'whole' && !asked.has(e)) return null;
      if ((found.get(key) ?? now) <= at) return [key, was] as const;
      byOthers[of].add(d);
      return [key, Infinity] as const;
    }));
    for (const it of before) if (it) found.set(...it);
  };
  const all = new Map<string, number>();
  for (const e of since) goBack(all, e);
  const wentOn = (d: Undo) => isDeleting(d) && !byOthers.part.has(d) && byOthers.whole.has(d);
  const kept = new Set(isCareful ? [...asked].flatMap(({ drafts }) => drafts.filter(wentOn).map(({ id }) => id)) : []);

  // How it was before what is looked at: the times, what of the later things stands, and what is in another place by then.
  const found = new Map<string, number>();
  const later = new Map<string, Undo[]>();
  const places = new Map<string, string>();
  const guests = new Map<string, string[]>();
  const back: Draft[] = [];
  const placeOf = (id: string) => places.get(id) ?? o.get(id)?.parent;
  const pathOf = (id: string) => {
    const path = new Set<string>();
    for (let at: string | undefined = id; at !== undefined && !path.has(at); at = placeOf(at)) path.add(at);
    return [...path];
  };
  const insideOf = (id: string) => {
    const inside = new Set([id, ...o.deletedInside(id)]);
    for (const at of inside) for (const kid of [...o.children(at), ...guests.get(at) ?? []]) if (placeOf(kid) === at) inside.add(kid);
    return [...inside].slice(1).map((kid) => o.get(kid)!);
  };
  const isOut = (id: string) => isPage(id, hiddenFrom({ journal: false }));
  /** What it is in on a hidden page, when this takes it out of there. Where the page itself is says nothing about what is in it. */
  const leaves = (d: Undo & { t: 'move' }) => {
    const [path, to] = [pathOf(d.id).slice(1), pathOf(d.parent)];
    // From the private page to the journal is out as well: there are agents that see the journal.
    const isHidden = [(id: string) => isPage(id, NEVER), isOut].find((is) => path.some(is) && !to.some(is));
    return isHidden ? path.slice(0, path.findLastIndex(isHidden)) : null;
  };
  /** Whether that shows agents what somebody did there since. */
  const wouldShow = (d: Undo & { t: 'move' }, { at }: Entry) => {
    const around = leaves(d);
    if (!around) return false;
    const isNewer = (key: string, now: number) => (found.get(key) ?? now) > at;
    // What came into it later says so by its number, whatever the clocks say. After an undo, its own number is no longer from the move.
    const seq = o.get(d.id)?.seq ?? 0;
    const isLater = (n: Node) => !ids.has(n.id) && (n.seq > seq || (d.whole?.[1] ?? 0) > at);
    return byOthers.whole.has(d) || [...around, ...pathOf(d.parent)].some((id) => isNewer(`${id} move`, o.get(id)?.st.move ?? 0))
      || insideOf(d.id).some((n) => isNewer(n.id, touchedAt(n)) || isLater(n));
  };
  const isBuiltOn = (d: Undo) => (d.t === 'set' || d.t === 'move' ? later.has(partOf(d))
    : d.t === 'text' && !!later.get(partOf(d))?.some((l) => l.t === 'text' && l.base === d.v && l.v === d.base));
  /** What agents put in the trash, and still is there. */
  const trashed = since.flatMap(({ drafts }) => drafts.filter((d) => isRestoring(d) && o.get(d.id)?.deleted).map(({ id }) => id));
  /** It has no place to go back to, or would leave something without one. */
  const isInTheWay = (d: Undo) => {
    if (d.t === 'set' && d.f !== 'deleted') return false;
    const path = pathOf(d.t === 'move' ? d.parent : d.id);
    // An agent took that place itself out of a hidden page since.
    const cameOut = !path.some(isOut) && path.some((id) => later.get(`${id} move`)?.some((m) => m.t === 'move' && pathOf(m.parent).some(isOut)));
    if (cameOut || isRestoring(d)) return cameOut;
    return [...path, ...isDeleting(d) ? trashed.filter((id) => o.isInside(id, d.id)) : []].some((id) => o.get(id)?.deleted && later.has(`${id} deleted`))
      || (d.t === 'move' ? [...path.includes(d.id) ? path : [], ...leaves(d) ?? []] : isDeleting(d) ? o.children(d.id) : []).some((id) => later.has(`${id} move`));
  };
  return since.flatMap((entry) => {
    const rest: Undo[] = [];
    const drafts: Undo[] = [];
    for (const d of entry.drafts) {
      if (asked.has(entry) && (d.t === 'set' || d.t === 'move') && byOthers.part.has(d)) continue;
      // It was there before the agents, and one of them took it out of the trash again: a log line can go back there, the words of the owner can't.
      if (isCareful && isDeleting(d) && d.part?.[0] && !isMadeAlike(d.id)) continue;
      // The list that it was in is gone for good, and maybe that was in the journal.
      if (isRestoring(d) && o.get(d.id)?.deleted && (o.get(d.id)!.st.move ?? 0) > Math.max(o.get(d.id)!.st.deleted!, d.whole?.[1] ?? 0)) continue;
      // The words of a to-do that repeats have its date, and wait together with the rest of it.
      if (!asked.has(entry) || (kept.has(d.id) && !isRestoring(d)) || isBuiltOn(d) || isInTheWay(d) || (d.t === 'text' && rest.some(({ id }) => id === d.id))) {
        rest.push(d);
        later.set(partOf(d), later.get(partOf(d)) ?? []);
        later.get(partOf(d))!.push(d);
      } else if (d.t !== 'move' || !(wouldShow(d, entry) || pathOf(d.parent).includes(d.id) || isGone(o, d.parent, [...back, ...entry.drafts]))) {
        drafts.push(d);
        if (isRestoring(d)) back.push(d);
        if (d.t !== 'move') continue;
        places.set(d.id, d.parent);
        guests.set(d.parent, guests.get(d.parent) ?? []);
        guests.get(d.parent)!.push(d.id);
      }
    }
    goBack(found, entry);
    if (!asked.has(entry)) return [];
    // What is not undone is still there.
    for (const d of entry.drafts) if (!drafts.includes(d)) found.set(d.id, Infinity);
    // What stays gets no mirror in its old place either. What only waits does, later.
    const isMirrorOf = (moves: readonly Undo[]) => (d: Draft) => isRestoring(d) && moves.some((m) => m.t === 'move' && m.id === o.get(d.id)?.mirrorOf);
    const isWaiting = isMirrorOf(rest);
    const isLost = isMirrorOf(entry.drafts.filter((d) => !drafts.includes(d)));
    return {
      ...entry, ids: new Set(entry.drafts.map((d) => d.id)), rest: [...rest, ...drafts.filter(isWaiting)], drafts: drafts.filter((d) => !isLost(d)),
    };
  });
}

/** Whether that is in the trash, and these don't take it out again. */
function isGone(o: Outline, id: string, drafts: Draft[]): boolean {
  return id !== ROOT && [...o.ancestors(id), o.get(id)].some((n) => !n || (n.deleted !== null && !drafts.some((d) => isRestoring(d) && d.id === n.id)));
}

/** Words and places bring back what is in the trash. The owner put it there, unless this takes it out again. */
export function withoutReviving(o: Outline, drafts: Draft[]): Draft[] {
  return drafts.filter((d) => d.t === 'set' || !isGone(o, d.t === 'move' ? d.parent : d.id, drafts));
}

/**
 * What others have put into bullets that are about to go stays, in their place. One that was in the trash before goes there
 * with all that came back with it. When there is no such place, because the owner deleted all of it, the bullets stay with it.
 */
export function moveOut(o: Outline, drafts: Draft[], { at, ids }: Left): Draft[] {
  const cameBack = (kid: Node) => !ids.has(kid.id) && o.get(kid.parent)!.st.deleted !== undefined && (kid.st.move ?? kid.created) <= at;
  const going = new Set(drafts.filter(isDeleting).map((d) => d.id));
  const staying = new Set<string>();
  const moves = [...going].flatMap((id) => {
    const others = o.children(id).filter((kid) => !going.has(kid) && !cameBack(o.get(kid)!));
    if (!others.length) return [];
    const path = [o.get(id)!];
    while (going.has(path[0]!.parent)) path.unshift(o.get(path[0]!.parent)!);
    const [top] = path;
    if (!isGone(o, top!.parent, drafts)) return moveTo(o, others, top!.parent, top!.id);
    for (const n of path) staying.add(n.id);
    return [];
  });
  return [...moves, ...drafts.filter((d) => !isDeleting(d) || !staying.has(d.id))];
}

/**
 * After an undo, or after the server itself added something, the times in the log still meet, as if what is `gone` had never
 * been. `before` is how the bullets were. Returns the lines that are different by that.
 */
export function closeUp(o: Outline, before: ReadonlyMap<string, Node | undefined>, lines: readonly Entry[], gone: ReadonlySet<Undo>): Set<Entry> {
  const changed = new Set<Entry>();
  // Back through them, by part: up to where the times meet, and what stays right after that.
  const met = new Map<string, { until: number; next: Undo[] }>();
  for (const line of lines) {
    const about = line.drafts.filter(({ id }) => before.has(id));
    for (const isUndone of [true, false]) {
      const then: typeof met = new Map();
      for (const d of about) {
        if (gone.has(d) !== isUndone) continue;
        const now = timesOf(o.get(d.id), d);
        for (const [i, [of, key, last]] of timesOf(before.get(d.id), d).entries()) {
          const [was, at] = foundBy(d, of, line.at);
          const { until, next } = met.get(key) ?? { until: last, next: [] };
          if (isUndone) {
            if (until <= at) for (const n of next) n[of] = [was, n[of]![1]];
            then.set(key, { until: until <= at ? was : Infinity, next });
          } else {
            d[of] = [was, until <= at && !next.length ? now[i]![2] : at];
            then.set(key, { until: was, next: [...then.get(key)?.next ?? [], d] });
            changed.add(line);
          }
        }
      }
      for (const it of then) met.set(...it);
    }
  }
  return changed;
}
