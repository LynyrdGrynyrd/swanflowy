import { DAY, hiddenFrom, isShared, isWithin, moveTo, Outline, ROOT, undoCheckIns, type Access, type Agent, type AgentRun, type Draft, type LogEntry, type Node, type TextField, type UndoRun } from '@swanflowy/core';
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

/** What undoes something, and what that something left there. Texts are merged instead. Lines from before 0.17.0 don't say it. */
type Undo = Draft & { left?: string };
/** Something that an agent did, and what undoes it. */
interface Entry { n: number; at: number; drafts: Undo[] }
/** What of it is still so, what is left of it for later, and all the bullets that it was about. */
type Left = Entry & { rest: Undo[]; ids: Set<string> };
const readEntry = ({ n, at, undo }: Record<string, unknown>): Entry => ({ n: n as number, at: at as number, drafts: JSON.parse(undo as string) });

/** The same as the agent is told about it, with what undoes it. */
export interface Change { n: number; what: string; node: string | null; undo: Draft[] }
/** What the agent can take back itself: what it needed to be allowed, what it asked for and was told, and how it left everything. */
export interface OwnChange extends Change { by: Agent; at: number; needs: Access; asked: string; answer: Result | null; left: string }

const partOf = (d: Draft) => `${d.id} ${d.t === 'set' ? d.f : d.t}`;
/** What that part of a bullet says now, and what it says after this edit. */
const saysNow = (node: Node | undefined, d: Draft) => JSON.stringify(d.t === 'set' ? node?.[d.f] ?? null : [node?.parent, node?.order]);
const willSay = (d: Draft) => JSON.stringify(d.t === 'set' ? d.v ?? null : d.t === 'move' ? [d.parent, d.order] : null);
/** Instead of what it says, when the owner changed it: also if that is what an earlier change had left. */
const CHANGED = '';
/** When that part of a bullet was changed last. */
const changedAt = (node: Node | undefined, d: Draft) => (d.t === 'set' ? node?.st[d.f] : d.t === 'move' ? node?.st.move : node?.updated) ?? 0;
/** When anybody did anything with it. That it is folded says nothing. */
const touchedAt = ({ updated, st: { collapsed, ...st } }: Node) => Math.max(updated, ...Object.values(st));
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
    // A list or a day stays when the first thing in it goes again: by then there is more in it.
    const undo = this.outline.run(drafts, { undo: false })
      .filter((d) => !(isDeleting(d) && isShared(d.id)));
    const says = new Map<string, string>();
    const noted = undo.map((d): Undo => {
      if (d.t !== 'set' && d.t !== 'move') return d;
      const left = says.get(partOf(d)) ?? saysNow(this.outline.get(d.id), d);
      says.set(partOf(d), willSay(d));
      return { ...d, left };
    });
    let n = 0;
    this.save(() => {
      if (!undo.length) return;
      // The bullets say themselves when that was: `asLeft` compares it.
      const at = Math.max(...undo.map((d) => (isDeleting(d) ? touchedAt(this.outline.get(d.id)!) : changedAt(this.outline.get(d.id), d)))) || Date.now();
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
    const touched = ({ drafts }: Entry) => Math.max(...drafts.map((d) => touchedAt(this.outline.get(d.id)!)));
    const entries = this.db.query('SELECT n, at, undo FROM agent_log WHERE undo LIKE ?').all(`%"${id}"%`).map(readEntry).filter((e) => touched(e) <= e.at);
    make();
    for (const c of own) c.left = this.stateOf(c.by, c.undo);
    for (const e of entries) this.db.query('UPDATE agent_log SET at = ? WHERE n = ?').run(touched(e), e.n);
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
        : isHidden(d.id) ? [node, ...o.walk(d.id)].map(whole)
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
    const rows = this.db.query('SELECT n, at, undo FROM agent_log WHERE n = ? AND undo IS NOT NULL').all(n);
    if (!rows.length) return 'That was undone already';
    return this.takeBack(rows) ? null : 'Something they did later changed the same thing again. Undo that first';
  }

  /** What was added and somebody went on with stays, and can still be undone by itself. Counts the changes of which nothing is left. */
  undoRun({ agent, from, to }: UndoRun): number {
    return this.takeBack(this.db.query('SELECT n, at, undo FROM agent_log WHERE agent = ? AND n BETWEEN ? AND ? AND undo IS NOT NULL ORDER BY n DESC').all(agent, from, to), true);
  }

  /** The latest first: what came after something was built on it. */
  private takeBack(rows: Record<string, unknown>[], isCareful = false): number {
    this.sync();
    const entries = this.asLeft(rows.map(readEntry), isCareful);
    // Not half of one that was asked for by itself.
    if (!isCareful && entries.some(({ rest }) => rest.length)) return 0;
    for (const entry of entries) {
      const drafts = this.withoutReviving(entry.drafts);
      this.outline.run([...this.moveOut(drafts, entry), ...drafts.map((d) => undoCheckIns(this.outline, d))], { undo: false });
    }
    this.save(() => {
      for (const { n, rest } of entries) this.db.query('UPDATE agent_log SET undo = ? WHERE n = ?').run(rest.length ? JSON.stringify(rest) : null, n);
    });
    return entries.filter(({ rest }) => !rest.length).length;
  }

  /**
   * Only what is still as the agent left it. What was moved, set or deleted again since then was the owner, and stays so. What
   * is on a page that agents do not see also stays there when somebody wrote in it since, or moved what it is in. And what
   * was changed again later by an agent waits for that to be undone.
   */
  private asLeft(entries: Entry[], isCareful: boolean): Left[] {
    const o = this.outline;
    // When they last did something to a bullet, and to each part of it.
    const last = new Map<string, number>();
    for (const { at, drafts } of entries) for (const d of drafts) for (const key of [d.id, partOf(d)]) if (!last.has(key)) last.set(key, at);
    const hidden = hiddenFrom({ journal: false });
    // From the latest change back: what stands of what agents did after it, the nearest last, and what each part says by then.
    const later = new Map<string, Undo[]>();
    const says = new Map<string, string>();
    const isBuiltOn = (d: Undo) => {
      const after = later.get(partOf(d)) ?? [];
      if (d.t === 'text') return after.some((l) => l.t === 'text' && l.base === d.v && l.v === d.base);
      return d.left !== undefined && after.length > 0 && willSay(after.at(-1)!) === d.left;
    };
    const isUnchanged = (d: Undo) => (d.left === undefined ? changedAt(o.get(d.id), d) <= last.get(partOf(d))!
      : !later.has(partOf(d)) && (says.get(partOf(d)) ?? saysNow(o.get(d.id), d)) === d.left);
    const isLeft = (d: Undo) => {
      const at = last.get(partOf(d))!;
      if ((d.t === 'set' || d.t === 'move') && !isUnchanged(d)) return false;
      if (d.t !== 'move' || !isWithin(o, d.id, hidden) || isWithin(o, d.parent, hidden)) return true;
      const path = o.ancestors(d.id);
      // Where the page itself is says nothing about what is in it.
      const around = path.slice(path.findIndex((n) => hidden.includes(n.id)) + 1);
      const node = o.get(d.id)!;
      // What came into it later says so by its number, whatever the clocks say. So the number of the bullet itself has to be from the move.
      return around.every((n) => (n.st.move ?? 0) <= Math.max(at, last.get(`${n.id} move`) ?? 0))
        && Object.values(node.st).every((t) => t <= Math.max(at, last.get(d.id)!))
        && [node, ...o.walk(d.id)].every((n) => n.updated <= Math.max(at, last.get(n.id) ?? 0) && (last.has(n.id) || n.seq <= node.seq));
    };
    const wentOn = (d: Draft) => isDeleting(d) && !o.isDeleted(d.id) && touchedAt(o.get(d.id)!) > last.get(d.id)!;
    const kept = new Set(isCareful ? entries.flatMap((e) => e.drafts.filter(wentOn).map((d) => d.id)) : []);
    const asked = new Set(entries.map(({ n }) => n));
    const since = this.db.query('SELECT n, at, undo FROM agent_log WHERE n >= ? AND undo IS NOT NULL ORDER BY n DESC').all(entries.at(-1)?.n ?? 0);
    return since.map(readEntry).flatMap((entry) => {
      const rest: Undo[] = [];
      const drafts: Draft[] = [];
      for (const d of entry.drafts) {
        const part = partOf(d);
        if (!asked.has(entry.n) || kept.has(d.id) || isBuiltOn(d)) {
          rest.push(d);
          later.set(part, [...later.get(part) ?? [], d]);
        } else if (isLeft(d)) {
          drafts.push(d);
          says.set(part, willSay(d));
        } else says.set(part, CHANGED);
      }
      if (!asked.has(entry.n)) return [];
      // What stays gets no mirror in its old place either.
      const staying = new Set(entry.drafts.flatMap((d) => (d.t === 'move' && !drafts.includes(d) ? [d.id] : [])));
      return {
        ...entry, ids: new Set(entry.drafts.map((d) => d.id)), rest,
        drafts: drafts.filter((d) => !(isRestoring(d) && staying.has(o.get(d.id)?.mirrorOf ?? ''))),
      };
    });
  }

  /** Words and places bring back what is in the trash. The owner put it there, unless this takes it out again. */
  private withoutReviving(drafts: Draft[]): Draft[] {
    const o = this.outline;
    const back = new Set(drafts.filter(isRestoring).map((d) => d.id));
    const isGone = (id: string) => id !== ROOT && [...o.ancestors(id), o.get(id)].some((n) => !n || (n.deleted !== null && !back.has(n.id)));
    return drafts.filter((d) => d.t === 'set' || !isGone(d.t === 'move' ? d.parent : d.id));
  }

  /**
   * What others have put into bullets that are about to go stays, in their place. One that was in the trash before goes there
   * with all that came back with it.
   */
  private moveOut(drafts: Draft[], { at, ids }: Left): Draft[] {
    const o = this.outline;
    const cameBack = (kid: Node) => !ids.has(kid.id) && o.get(kid.parent)!.st.deleted !== undefined && (kid.st.move ?? kid.created) <= at;
    const going = new Set(drafts.flatMap((d) => (d.t === 'set' && d.f === 'deleted' && d.v !== null ? [d.id] : [])));
    return [...going].flatMap((id) => {
      const others = o.children(id).filter((kid) => !going.has(kid) && !cameBack(o.get(kid)!));
      if (!others.length) return [];
      let top: Node = o.get(id)!;
      while (going.has(top.parent)) top = o.get(top.parent)!;
      return moveTo(o, others, top.parent, top.id);
    });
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
