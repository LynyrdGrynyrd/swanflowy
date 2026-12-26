import { DAY, hiddenFrom, isShared, isWithin, Outline, undoCheckIns, type Access, type Agent, type AgentRun, type Draft, type FileRef, type LogEntry, type Node, type TextField, type UndoRun } from '@swanflowy/core';
import { allows } from './agents.ts';
import { sha256 } from './auth.ts';
import type { Database } from './db.ts';
import { without } from './private.ts';
import { asLeft, closeUp, isDeleting, moveOut, withoutReviving, withTimes, type Entry, type Left, type Undo } from './undo.ts';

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

/** The same as the agent is told about it, with what undoes it. */
export interface Change { n: number; what: string; node: string | null; undo: Draft[] }
/** What an agent is told. */
export interface Result {
  /** For a model to read. */
  text: string;
  /** The same for a program. */
  data: Record<string, unknown>;
  /** What was asked for, when that is a file. It is on the server. */
  file?: FileRef;
  /** What it changed. */
  change?: Change | null;
}
/** What the agent can take back itself: what it needed to be allowed, what it asked for and was told, and how it left everything. */
export interface OwnChange extends Change { by: Agent; at: number; needs: Access; asked: string; answer: Result | null; left: string }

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
      const noted = undo.map((d) => withTimes(d, was.get(d.id), this.outline.get(d.id)));
      const at = Math.max(...noted.map((d) => (isDeleting(d) ? d.whole : d.part)[1])) || Date.now();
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
    const undo = withoutReviving(this.outline, change.undo);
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
    const entries: Left[] = [];
    this.save(() => {
      const gone = new Set<Undo>();
      this.write(this.quietly(lines, gone, (about) => {
        for (const entry of asLeft(this.outline, lines, isAsked, isCareful)) {
          // Not half of one that was asked for by itself.
          if (!isCareful && entry.rest.length) return;
          entries.push(entry);
          const back = withoutReviving(this.outline, entry.drafts);
          for (const d of back) gone.add(d);
          const drafts = moveOut(this.outline, back, entry).map((d) => undoCheckIns(this.outline, d));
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
   * Does what is nobody going on with these bullets: what the server adds by itself, or an undo, which makes some of the log
   * `gone`. Returns the lines that are different by that.
   */
  private quietly(lines: readonly Entry[], gone: ReadonlySet<Undo>, make: (about: (all: readonly { id: string }[]) => void) => void): Set<Entry> {
    const before = new Map<string, Node | undefined>();
    make((all) => { for (const { id } of all) if (!before.has(id)) before.set(id, this.outline.get(id)); });
    this.sync();
    return closeUp(this.outline, before, lines, gone);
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
