import { DAY, hiddenFrom, isMadeAlike, isPage, isShared, isWithin, moveTo, NEVER, Outline, ROOT, undoCheckIns, type Access, type Agent, type AgentRun, type Draft, type LogEntry, type Node, type TextField, type UndoRun } from '@swanflowy/core';
import { allows } from './agents.ts';
import { sha256 } from './auth.ts';
import type { Database } from './db.ts';
import { without } from './private.ts';
import type { Result } from './tools.ts';

/** An agent that did nothing for this long has begun something new. */
const PAUSE = 10 * 60_000;
/** So many stretches of work are shown of each agent, and so many changes of each. */
const RUNS = 100;
/** So many of its latest changes an agent can take back itself. */
const OWN_CHANGES = 100;
/** The same request again within this time is about an answer that got lost. */
const AGAIN = 5 * 60_000;

/** What an agent was last shown of a bullet. */
export type Seen = Map<string, Partial<Record<TextField, string>>>;

/** When something was changed last: before an agent did something to it, and after. */
type Times = [was: number, at: number];
/** What undoes something, with the times of that part of the bullet, and of all that is in it. Lines from before 0.17.0 have none. */
type Undo = Draft & { part?: Times; whole?: Times };
/** Something that an agent did, and what undoes it. */
interface Entry { n: number; at: number; agent: string; drafts: Undo[] }
/** What of it is still so, what is left of it for later, and all the bullets that it was about. */
type Left = Entry & { rest: Undo[]; ids: Set<string> };

/** The same as the agent is told about it, with what undoes it. */
export interface Change { n: number; what: string; node: string | null; undo: Draft[] }
/** What the agent can take back itself: what it needed to be allowed, what it asked for and was told, and how it left everything. */
export interface OwnChange extends Change { by: Agent; at: number; needs: Access; asked: string; answer: Result | null; left: string }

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
/** Both, and what they are called by. */
const timesOf = (node: Node | undefined, d: Draft) => [['part', partOf(d), changedAt(node, d)], ['whole', d.id, touchedAt(node)]] as const;
const isDeleting = (d: Draft) => d.t === 'set' && d.f === 'deleted' && d.v !== null;
const isRestoring = (d: Draft) => d.t === 'set' && d.f === 'deleted' && d.v === null;

/**
 * The outline as agents work on it. It is a device like any other, only inside
 * the server: edits go through the same rules, and show up everywhere at once.
 */
export class Desk {
  private db: Database;
  private outline!: Outline;
  private withJournal!: Outline;
  private withoutJournal!: Outline;
  private seen = new Map<string, Seen>();
  /** The latest last, until the server starts again. */
  private own = new Map<string, OwnChange[]>();

  constructor(db: Database) {
    this.db = db;
    this.begin();
  }

  private begin(): void {
    this.outline = new Outline({ tab: 'server' });
    this.withJournal = without(this.outline, hiddenFrom({ journal: true }));
    this.withoutJournal = without(this.outline, hiddenFrom({ journal: false }));
  }

  /** The outline as it is now, as far as this agent may see it. */
  readFor(agent: Pick<Agent, 'journal'>): Outline {
    this.sync();
    return agent.journal ? this.withJournal : this.withoutJournal;
  }

  /** Whether this is in a page that the agent does not see. The outline that it gets can't tell. */
  hides(agent: Pick<Agent, 'journal'>, id: string): boolean {
    return isWithin(this.outline, id, hiddenFrom(agent));
  }

  /**
   * An agent changes the text that it read, and the owner may have gone on typing since. Starting from what it was
   * shown, its change is merged with theirs instead of replacing it.
   */
  seenBy(agent: string): Seen {
    let seen = this.seen.get(agent);
    if (!seen) this.seen.set(agent, (seen = new Map()));
    return seen;
  }

  /** Makes the edits, and writes down who did what so that it can be undone. Edits that depend on what the agent does not see are worked out here. */
  change(agent: string, what: string, edits: Draft[] | ((whole: Outline) => Draft[]), node: string | null): Change | null {
    const drafts = typeof edits === 'function' ? edits(this.outline) : edits;
    const was = new Map(drafts.map(({ id }) => [id, this.outline.get(id)]));
    // A list or a day stays when the first thing in it goes again: by then there is more in it.
    const undo = this.outline.run(drafts, { undo: false })
      .filter((d) => !(isDeleting(d) && isShared(d.id)));
    let n = 0;
    this.save(() => {
      if (!undo.length) return;
      // By now the bullets have the times that count.
      const noted = undo.map((d) => {
        const [before, now] = [was.get(d.id), this.outline.get(d.id)];
        return { ...d, part: [changedAt(before, d), changedAt(now, d)], whole: [touchedAt(before), touchedAt(now)] } satisfies Undo;
      });
      const at = Math.max(...noted.map((d) => (isDeleting(d) ? d.whole : d.part)[1]!)) || Date.now();
      n = Number(this.db.query('INSERT INTO agent_log (at, agent, what, node, undo) VALUES (?, ?, ?, ?, ?)')
        .run(at, agent, what.slice(0, 300), node, JSON.stringify(noted)).lastInsertRowid);
    });
    return n ? { n, what, node, undo } : null;
  }

  // ---- what an agent takes back itself ----

  /** Keeps a change for the agent that made it: to take it back, and for when the answer does not arrive. */
  keep(by: Agent, change: Change, about: Pick<OwnChange, 'needs' | 'asked' | 'answer'>): void {
    const now = Date.now();
    const own = (this.own.get(by.id) ?? []).slice(1 - OWN_CHANGES);
    for (const c of own) if (now - c.at > AGAIN) c.answer = null;
    const undo = this.withoutReviving(change.undo);
    this.own.set(by.id, [...own, { ...change, undo, by, at: now, ...about, left: this.stateOf(by, undo) }]);
  }

  /** What was answered to the same request a moment ago, unless nothing is left of what it did. */
  answerBefore(agent: Agent, asked: string): Result | null {
    this.sync();
    const o = this.outline;
    const own = this.own.get(agent.id) ?? [];
    const before = own.findLast((c) => c.asked === asked && Date.now() - c.at <= AGAIN);
    // Who went on with it did get the answer, and means it.
    const isOfIt = (d: Draft) => before!.undo.some(({ id }) => id === d.id);
    if (before && own.slice(own.indexOf(before) + 1).some((c) => c.undo.some(isOfIt))) return null;
    const checked = before?.undo.flatMap((d) => (d.t === 'set' && (d.f === 'done' || d.f === 'lastDone') ? [[o.get(d.id)?.[d.f], d.v]] : [])) ?? [];
    const isLeft = checked.length ? checked.some(([is, was]) => is && is !== was) : before?.undo.some((d) => isDeleting(d) && !o.isDeleted(d.id));
    return isLeft ? before!.answer : null;
  }

  /** What this agent can take back now, the latest first. */
  ownChanges(agent: Agent): OwnChange[] {
    this.sync();
    return (this.own.get(agent.id) ?? []).filter((c) => this.isAsItLeft(agent, c)).reverse();
  }

  /** Takes back those of its own changes that it can, each as a whole, and returns them. For the owner that is one more thing it did. */
  takeBackOwn(agent: Agent, numbers: readonly number[]): OwnChange[] {
    this.sync();
    const own = this.own.get(agent.id) ?? [];
    return own.filter(({ n }) => numbers.includes(n)).reverse().filter((c) => {
      if (!this.isAsItLeft(agent, c)) return false;
      this.change(agent.name, `Took back: ${c.what}`, c.undo.map((d) => (d.t === 'text' ? { ...d, base: this.outline.get(d.id)![d.f] } : d)), c.node);
      own.splice(own.indexOf(c), 1);
      // What it writes next starts from what is there now, not from what is gone again.
      for (const d of c.undo) this.seenBy(agent.id).delete(d.id);
      return true;
    });
  }

  /** What the server adds to a bullet by itself, such as the title of a link, is nobody going on with it. */
  tend(id: string, make: () => void): void {
    this.sync();
    const own = [...this.own.values()].flat().filter((c) => c.undo.some((d) => d.id === id) && this.isAsItLeft(c.by, c));
    const changed = this.quietly(this.openLines(), new Set(), (about) => { about([{ id }]); make(); });
    for (const c of own) c.left = this.stateOf(c.by, c.undo);
    this.write(changed);
  }

  /** Whether nothing that taking it back would change is different by now, whoever that was, and nothing went out of its sight. */
  private isAsItLeft(agent: Agent, c: OwnChange): boolean {
    return allows(agent.access, c.needs) && c.undo.length > 0 && this.stateOf(agent, c.undo) === c.left;
  }

  /** All that these edits would replace or put away, and where that is, in short. */
  private stateOf(agent: Agent, undo: readonly Draft[]): string {
    const o = this.outline;
    const isHidden = (id: string) => this.hides(agent, id) || this.hides(agent, o.contentId(id));
    const whole = ({ st, seq, updated, collapsed, ...node }: Node) => [node, o.children(node.id), o.mirrorsOf(node.id)];
    const state = undo.map((d) => {
      const node = o.get(d.id);
      if (!node) return null;
      const is = isDeleting(d) ? whole(node)
        // What was written there since must not come back to where the agent can read it.
        : this.hides({ journal: false }, d.id) ? [node, ...o.walk(d.id)].map(whole)
          : d.t === 'move' ? [node.parent, node.order]
            : d.t === 'set' || d.t === 'text' ? node[d.f] : node.files;
      const to = d.t === 'move' ? [isHidden(d.parent), o.isDeleted(d.parent), o.isInside(d.parent, d.id)] : null;
      return [is, to, isHidden(d.id), node.deleted, node.purged, !o.content(d.id), o.isDeleted(node.parent)];
    });
    // A bullet that never had a priority has none, like one that lost it.
    return sha256(JSON.stringify(state, (_, v) => v ?? undefined));
  }

  // ---- what the owner undoes ----

  /** Whether it changed this before, also when that was undone. */
  hasChanged(agent: string, node: string): boolean {
    return this.db.query('SELECT 1 FROM agent_log WHERE agent = ? AND node = ? LIMIT 1').get(agent, node) !== undefined;
  }

  /** Makes edits for the owner. */
  edit(make: (o: Outline) => Draft[]): void {
    this.sync();
    this.outline.run(make(this.outline), { undo: false });
    this.save();
  }

  log(limit = 100): LogEntry[] {
    return this.db.query('SELECT n, at, agent, what, node, undo IS NOT NULL AS u FROM agent_log ORDER BY n DESC LIMIT ?').all(limit)
      .map(({ u, ...row }) => ({ ...(row as unknown as LogEntry), canUndo: u === 1 }));
  }

  /**
   * The same by stretches of work, so that a hundred changes can be undone at once. All of them count, the latest are named.
   * What an agent did before its latest stretches is in the last one, so that nothing is ever out of reach.
   */
  runs(): AgentRun[] {
    const runs: AgentRun[] = [];
    const current = new Map<string, AgentRun>();
    const begun = new Map<string, number>();
    for (const entry of this.log(-1)) {
      let run = current.get(entry.agent);
      const n = begun.get(entry.agent) ?? 0;
      if (!run || (n < RUNS && run.since - entry.at > PAUSE)) {
        begun.set(entry.agent, n + 1);
        run = { agent: entry.agent, from: entry.n, to: entry.n, since: entry.at, at: entry.at, count: 0, left: 0, log: [] };
        runs.push(run);
        current.set(entry.agent, run);
      }
      Object.assign(run, { from: entry.n, since: entry.at, count: run.count + 1, left: run.left + (entry.canUndo ? 1 : 0) });
      if (run.log.length < RUNS) run.log.push(entry);
    }
    return runs;
  }

  /** The log goes back three months. */
  clearOld(): void {
    this.db.query('DELETE FROM agent_log WHERE at < ?').run(Date.now() - 90 * DAY);
  }

  /** Says why it can't, or nothing. */
  undo(n: number): string | null {
    if (!this.db.query('SELECT 1 FROM agent_log WHERE n = ? AND undo IS NOT NULL').get(n)) return 'That was undone already';
    return this.takeBack((e) => e.n === n) ? null : 'Something that was done later builds on this. Undo that first';
  }

  /** What was added and somebody went on with stays, and can still be undone by itself. Counts the changes of which nothing is left. */
  undoRun({ agent, from, to }: UndoRun): number {
    return this.takeBack((e) => e.agent === agent && e.n >= from && e.n <= to, true);
  }

  /** What can still be undone, the latest first. */
  private openLines(): Entry[] {
    return this.db.query('SELECT n, at, agent, undo FROM agent_log WHERE undo IS NOT NULL ORDER BY n DESC').all()
      .map(({ undo, ...line }) => ({ ...line, drafts: JSON.parse(undo as string) }) as Entry);
  }

  /** The latest first: what came after something was built on it. */
  private takeBack(isAsked: (e: Entry) => boolean, isCareful = false): number {
    this.sync();
    const lines = this.openLines();
    const entries = this.asLeft(lines, isAsked, isCareful);
    // Not half of one that was asked for by itself.
    if (!isCareful && entries.some(({ rest }) => rest.length)) return 0;
    this.save(() => {
      const gone = new Set<Undo>();
      this.write(this.quietly(lines, gone, (about) => {
        for (const entry of entries) {
          const back = this.withoutReviving(entry.drafts);
          for (const d of back) gone.add(d);
          const drafts = this.moveOut(back, entry).map((d) => undoCheckIns(this.outline, d));
          about(drafts);
          this.outline.run(drafts, { undo: false });
        }
      }));
      this.write(entries.map(({ n, rest }) => ({ n, drafts: rest })));
    });
    return entries.filter(({ rest }) => !rest.length).length;
  }

  private write(lines: Iterable<Pick<Entry, 'n' | 'drafts'>>): void {
    const query = this.db.query('UPDATE agent_log SET undo = ? WHERE n = ?');
    for (const { n, drafts } of lines) query.run(drafts.length ? JSON.stringify(drafts) : null, n);
  }

  /**
   * Does what is nobody going on with these bullets: what the server adds by itself, or an undo. Then the times in the log
   * still meet, as if what is `gone` had never been. Returns the lines that are different by that.
   */
  private quietly(lines: readonly Entry[], gone: ReadonlySet<Undo>, make: (about: (all: readonly { id: string }[]) => void) => void): Set<Entry> {
    const before = new Map<string, Node | undefined>();
    make((all) => { for (const { id } of all) if (!before.has(id)) before.set(id, this.outline.get(id)); });
    this.sync();
    const changed = new Set<Entry>();
    // Back through them, by part: up to where the times meet, and what stays right after that.
    const met = new Map<string, { until: number; next: Undo[] }>();
    for (const line of lines) {
      const about = line.drafts.filter(({ id }) => before.has(id));
      for (const isGone of [true, false]) {
        const then: typeof met = new Map();
        for (const d of about) {
          if (gone.has(d) !== isGone) continue;
          const now = timesOf(this.outline.get(d.id), d);
          for (const [i, [of, key, last]] of timesOf(before.get(d.id), d).entries()) {
            const [was, at] = foundBy(d, of, line.at);
            const { until, next } = met.get(key) ?? { until: last, next: [] };
            if (isGone) {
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

  /**
   * Only what is still as the agent left it. What was moved, set or deleted again since then was the owner, and stays so. What
   * is on a page that agents do not see also stays there when somebody wrote in it since, or moved what it is in. And what
   * was changed again later by an agent waits for that to be undone.
   */
  private asLeft(lines: Entry[], isAsked: (e: Entry) => boolean, isCareful: boolean): Left[] {
    const o = this.outline;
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
        } else if (d.t !== 'move' || !(wouldShow(d, entry) || pathOf(d.parent).includes(d.id) || this.isGone(d.parent, [...back, ...entry.drafts]))) {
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
  private isGone(id: string, drafts: Draft[]): boolean {
    const o = this.outline;
    return id !== ROOT && [...o.ancestors(id), o.get(id)].some((n) => !n || (n.deleted !== null && !drafts.some((d) => isRestoring(d) && d.id === n.id)));
  }

  /** Words and places bring back what is in the trash. The owner put it there, unless this takes it out again. */
  private withoutReviving(drafts: Draft[]): Draft[] {
    return drafts.filter((d) => d.t === 'set' || !this.isGone(d.t === 'move' ? d.parent : d.id, drafts));
  }

  /**
   * What others have put into bullets that are about to go stays, in their place. One that was in the trash before goes there
   * with all that came back with it. When there is no such place, because the owner deleted all of it, the bullets stay with it.
   */
  private moveOut(drafts: Draft[], { at, ids }: Left): Draft[] {
    const o = this.outline;
    const cameBack = (kid: Node) => !ids.has(kid.id) && o.get(kid.parent)!.st.deleted !== undefined && (kid.st.move ?? kid.created) <= at;
    const going = new Set(drafts.filter(isDeleting).map((d) => d.id));
    const staying = new Set<string>();
    const moves = [...going].flatMap((id) => {
      const others = o.children(id).filter((kid) => !going.has(kid) && !cameBack(o.get(kid)!));
      if (!others.length) return [];
      const path = [o.get(id)!];
      while (going.has(path[0]!.parent)) path.unshift(o.get(path[0]!.parent)!);
      const [top] = path;
      if (!this.isGone(top!.parent, drafts)) return moveTo(o, others, top!.parent, top!.id);
      for (const n of path) staying.add(n.id);
      return [];
    });
    return [...moves, ...drafts.filter((d) => !isDeleting(d) || !staying.has(d.id))];
  }

  /** Has the database take the edits, together with what is written down about them. */
  private save(note = () => {}): void {
    try {
      this.db.transaction(() => {
        this.sync();
        note();
      });
    } catch (error) {
      // Such as with a full disk. Whoever made these is told that it did not work, so they must not go along with the next ones.
      this.begin();
      throw error;
    }
  }

  private sync(): void {
    for (;;) {
      const request = this.outline.nextRequest(5000);
      const response = this.db.sync(request, request.ops, []);
      this.outline.receive(request, response);
      if (!response.more && !response.reset && !this.outline.pendingCount) return;
    }
  }
}
