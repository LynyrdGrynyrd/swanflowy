import { DAY, hiddenFrom, isDay, isShared, isWithin, moveTo, Outline, ROOT, undoCheckIns, type Agent, type AgentRun, type Draft, type LogEntry, type Node, type TextField, type UndoRun } from '@swanflowy/core';
import type { Database } from './db.ts';
import { without } from './private.ts';
import type { Result } from './tools.ts';

/** An agent that did nothing for this long has begun something new. */
const PAUSE = 10 * 60_000;
/** So many stretches of work are shown of each agent, and so many changes of each. */
const RUNS = 100;
/** The same request again within this time is about an answer that got lost, for so many requests of each agent. */
const AGAIN = 5 * 60_000;
const ANSWERS = 100;

/** What an agent was last shown of a bullet. */
export type Seen = Map<string, Partial<Record<TextField, string>>>;

/** Something that an agent did, and what undoes it. */
interface Entry { n: number; at: number; drafts: Draft[] }

const partOf = (d: Draft) => `${d.id} ${d.t === 'set' ? d.f : d.t}`;
/** When that part of a bullet was changed last. */
const changedAt = (node: Node | undefined, d: Draft) => (d.t === 'set' ? node?.st[d.f] : d.t === 'move' ? node?.st.move : node?.updated) ?? 0;
const isRestoring = (d: Draft) => d.t === 'set' && d.f === 'deleted' && d.v === null;
const isDeleting = (d: Draft) => d.t === 'set' && d.f === 'deleted' && d.v !== null;
/** When something was last done to a bullet that says that somebody went on with it. */
const touchedAt = (node: Node) => Math.max(node.updated, node.st.move ?? 0, node.st.starred ?? 0);

/** What an agent did, as it is told about it. */
export type Change = Pick<LogEntry, 'n' | 'at' | 'what'>;
export interface Undone {
  undone: Change[];
  /** Those of them of which something stays. */
  inPart: number[];
  left: Change[];
  /** What was undone earlier. */
  before: number[];
}
/** The same as it is stored. What undoes it goes away when it was undone. */
type Row = Change & { node: string | null; undo: string | null };
const draftsIn = ({ undo }: Pick<Row, 'undo'>) => JSON.parse(undo ?? '[]') as Draft[];
const asTold = ({ n, at, what }: Row): Change => ({ n, at, what });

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
  private answers = new Map<string, Map<string, { at: number; change: number; result: Result }>>();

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

  /**
   * Makes the edits, and writes down who did what so that it can be undone, by the number that this returns. Edits that depend
   * on what the agent does not see are worked out here.
   */
  change(agent: string, what: string, edits: Draft[] | ((whole: Outline) => Draft[]), node: string | null): number | null {
    const drafts = typeof edits === 'function' ? edits(this.outline) : edits;
    // A list or a day stays when the first thing in it goes again: by then there is more in it.
    const undo = this.outline.run(drafts, { undo: false })
      .filter((d) => !(isDeleting(d) && isShared(d.id)));
    let n: number | null = null;
    this.save(() => {
      if (!undo.length) return;
      // The bullets say themselves when that was: `asLeft` compares it.
      const at = Math.max(...undo.map((d) => {
        const node = this.outline.get(d.id);
        return isDeleting(d) ? node?.updated ?? 0 : changedAt(node, d);
      })) || Date.now();
      n = Number(this.db.query('INSERT INTO agent_log (at, agent, what, node, undo) VALUES (?, ?, ?, ?, ?)')
        .run(at, agent, what.slice(0, 300), node, JSON.stringify(undo)).lastInsertRowid);
    });
    return n;
  }

  /** Keeps what was answered to a request that changed something, for when that does not arrive. */
  keepAnswer(agent: Agent, asked: string, change: number, result: Result): void {
    let answers = this.answers.get(agent.id);
    if (!answers) this.answers.set(agent.id, (answers = new Map()));
    answers.delete(asked);
    answers.set(asked, { at: Date.now(), change, result });
    if (answers.size > ANSWERS) answers.delete(answers.keys().next().value!);
  }

  /** What was answered to the same request a moment ago, if what it did is still just so: then doing it again would do it twice. */
  answerBefore(agent: Agent, asked: string): Result | null {
    const known = this.answers.get(agent.id)?.get(asked);
    if (!known || Date.now() - known.at > AGAIN) return null;
    this.sync();
    const [row] = this.rows('n = ? AND undo IS NOT NULL', known.change);
    if (!row || (row.node !== null && this.hides(agent, row.node))) return null;
    return draftsIn(row).every((d) => changedAt(this.outline.get(d.id), d) <= row.at) ? known.result : null;
  }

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

  /** The latest first: what came after something was built on it. */
  private rows(where: string, ...values: (string | number)[]): Row[] {
    return this.db.query(`SELECT n, at, what, node, undo FROM agent_log WHERE ${where} ORDER BY n DESC`).all(...values) as unknown as Row[];
  }

  undo(n: number): boolean {
    return this.takeBack(this.rows('n = ? AND undo IS NOT NULL', n)).length > 0;
  }

  undoRun({ agent, from, to }: UndoRun): number {
    return this.takeBack(this.rows('agent = ? AND n BETWEEN ? AND ? AND undo IS NOT NULL', agent, from, to)).length;
  }

  /** The latest changes of an agent that it can take back itself. */
  latestOf(agent: Agent): Change[] {
    this.sync();
    const all = this.rows('agent = ? AND at >= ? AND undo IS NOT NULL', agent.name, agent.created);
    return all.slice(0, 100).filter((row) => this.isForItself(agent, row)).slice(0, 20).map(asTold);
  }

  /**
   * Takes back changes for the agent that made them. What it may not know of is missing in the answer, whatever the reason. All
   * that stays because somebody went on with it can still be undone by the owner.
   */
  undoOwn(agent: Agent, changes: number[]): Undone {
    this.sync();
    const rows = this.rows(`agent = ? AND at >= ? AND n IN (${changes.map(() => '?').join()})`, agent.name, agent.created, ...changes);
    const own = rows.filter((row) => row.undo !== null && this.isForItself(agent, row));
    const results = this.takeBack(own, agent);
    const those = (isUndone: boolean) => own.filter((_, i) => results[i]!.isUndone === isUndone).map(asTold);
    return {
      undone: those(true), inPart: results.filter((r) => r.isUndone && r.rest.length).map(({ n }) => n), left: those(false),
      before: rows.filter(({ undo }) => undo === null).map(({ n }) => n),
    };
  }

  /**
   * Not what is where it can't look now, unless that change is what put it there. And an agent that may only add leaves alone
   * what is not its own, also when it was allowed more before.
   */
  private isForItself(agent: Agent, row: Row): boolean {
    const { node } = row;
    const drafts = draftsIn(row);
    if (agent.access !== 'write' && !drafts.every((d) => isDay(d.id) || this.outline.get(d.id)?.by === agent.name)) return false;
    return node === null || !this.hides(agent, node) || drafts.some((d) => d.t === 'move' && d.id === node);
  }

  private takeBack(rows: Row[], agent?: Agent): { n: number; isUndone: boolean; rest: Draft[] }[] {
    this.sync();
    const all = rows.map((row): Entry => ({ n: row.n, at: row.at, drafts: draftsIn(row) }));
    const results = this.asLeft(all, agent).map((entry, i) => {
      const drafts = this.withoutReviving(entry.drafts);
      this.outline.run([...this.moveOut(drafts), ...drafts.map((d) => undoCheckIns(this.outline, d))], { undo: false });
      return { n: entry.n, isUndone: drafts.length > 0, rest: agent ? all[i]!.drafts.filter((d) => !drafts.includes(d)) : [] };
    });
    this.save(() => {
      for (const { n, rest } of results) this.db.query('UPDATE agent_log SET undo = ? WHERE n = ?').run(rest.length ? JSON.stringify(rest) : null, n);
    });
    return results;
  }

  /**
   * Only what is still as the agent left it. What was moved, set or deleted again since then was the owner, and stays so. What
   * is on a page that agents do not see also stays there when somebody wrote in it since, or moved what it is in. When it is the
   * agent that takes something back, nothing goes to the trash that somebody went on with, and nothing changes that was put
   * where it can't look.
   */
  private asLeft(entries: Entry[], agent?: Agent): Entry[] {
    const o = this.outline;
    // When they last did something to a bullet, and to each part of it.
    const last = new Map<string, number>();
    for (const { at, drafts } of entries) for (const d of drafts) for (const key of [d.id, partOf(d)]) if (!last.has(key)) last.set(key, at);
    const hidden = hiddenFrom({ journal: false });
    const isLeft = (d: Draft) => {
      const at = last.get(partOf(d))!;
      if ((d.t === 'set' || d.t === 'move') && changedAt(o.get(d.id), d) > at) return false;
      const node = o.get(d.id);
      if (!node) return false;
      // Where the page itself is says nothing about what is in it.
      const isAroundLeft = () => {
        const path = o.ancestors(d.id);
        return path.slice(path.findIndex((n) => hidden.includes(n.id)) + 1).every((n) => (n.st.move ?? 0) <= Math.max(at, last.get(`${n.id} move`) ?? 0));
      };
      if (agent) {
        const isUnseen = this.hides(agent, d.id);
        if ((isUnseen || isDeleting(d)) && touchedAt(node) > last.get(d.id)!) return false;
        if (isUnseen && !isAroundLeft()) return false;
      }
      if (d.t !== 'move' || !isWithin(o, d.id, hidden) || isWithin(o, d.parent, hidden)) return true;
      // What came into it later says so by its number, whatever the clocks say. So the number of the bullet itself has to be from the move.
      return isAroundLeft()
        && Object.values(node.st).every((t) => t <= Math.max(at, last.get(d.id)!))
        && [node, ...o.walk(d.id)].every((n) => n.updated <= Math.max(at, last.get(n.id) ?? 0) && (last.has(n.id) || n.seq <= node.seq));
    };
    return entries.map((entry) => {
      const drafts = entry.drafts.filter(isLeft);
      // What stays gets no mirror in its old place either.
      const staying = new Set(entry.drafts.flatMap((d) => (d.t === 'move' && !drafts.includes(d) ? [d.id] : [])));
      return { ...entry, drafts: drafts.filter((d) => !(isRestoring(d) && staying.has(o.get(d.id)?.mirrorOf ?? ''))) };
    });
  }

  /** Words and places bring back what is in the trash. The owner put it there, unless this takes it out again. */
  private withoutReviving(drafts: Draft[]): Draft[] {
    const o = this.outline;
    const back = new Set(drafts.filter(isRestoring).map((d) => d.id));
    const isGone = (id: string) => id !== ROOT && [...o.ancestors(id), o.get(id)].some((n) => !n || (n.deleted !== null && !back.has(n.id)));
    return drafts.filter((d) => d.t === 'set' || !isGone(d.t === 'move' ? d.parent : d.id));
  }

  /** What others have put into bullets that are about to go stays, in their place. */
  private moveOut(drafts: Draft[]): Draft[] {
    const o = this.outline;
    const going = new Set(drafts.flatMap((d) => (isDeleting(d) ? [d.id] : [])));
    return [...going].flatMap((id) => {
      const others = o.children(id).filter((kid) => !going.has(kid));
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
