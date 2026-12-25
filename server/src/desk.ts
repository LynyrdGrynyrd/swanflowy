import { DAY, hiddenFrom, isShared, isWithin, moveTo, Outline, undoCheckIns, type Agent, type AgentRun, type Draft, type LogEntry, type Node, type TextField, type UndoRun } from '@swanflowy/core';
import type { Database } from './db.ts';
import { without } from './private.ts';

/** An agent that did nothing for this long has begun something new. */
const PAUSE = 10 * 60_000;

/** What an agent was last shown of a bullet. */
export type Seen = Map<string, Partial<Record<TextField, string>>>;

/**
 * The outline as agents work on it. It is a device like any other, only inside
 * the server: edits go through the same rules, and show up everywhere at once.
 */
export class Desk {
  private db: Database;
  private outline = new Outline({ tab: 'server' });
  private withJournal = without(this.outline, hiddenFrom({ journal: true }));
  private withoutJournal = without(this.outline, hiddenFrom({ journal: false }));
  private seen = new Map<string, Seen>();

  constructor(db: Database) {
    this.db = db;
  }

  /** The outline as it is now, as far as this agent may see it. */
  readFor(agent: Pick<Agent, 'journal'>): Outline {
    this.sync();
    return agent.journal ? this.withJournal : this.withoutJournal;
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
  change(agent: string, what: string, edits: Draft[] | ((whole: Outline) => Draft[]), node: string | null): void {
    const drafts = typeof edits === 'function' ? edits(this.outline) : edits;
    // A list or a day stays when the first thing in it goes again: by then there is more in it.
    const undo = this.outline.run(drafts, { undo: false })
      .filter((d) => !(d.t === 'set' && d.f === 'deleted' && d.v !== null && isShared(d.id)));
    this.sync();
    if (!undo.length) return;
    this.db.query('INSERT INTO agent_log (at, agent, what, node, undo) VALUES (?, ?, ?, ?, ?)')
      .run(Date.now(), agent, what.slice(0, 300), node, JSON.stringify(undo));
  }

  /** Whether it changed this before, also when that was undone. */
  hasChanged(agent: string, node: string): boolean {
    return this.db.query('SELECT 1 FROM agent_log WHERE agent = ? AND node = ? LIMIT 1').get(agent, node) !== undefined;
  }

  /** Makes edits for the owner. */
  edit(make: (o: Outline) => Draft[]): void {
    this.sync();
    this.outline.run(make(this.outline), { undo: false });
    this.sync();
  }

  log(limit = 100): LogEntry[] {
    return this.db.query('SELECT n, at, agent, what, node, undo IS NOT NULL AS u FROM agent_log ORDER BY n DESC LIMIT ?').all(limit)
      .map(({ u, ...row }) => ({ ...(row as unknown as LogEntry), canUndo: u === 1 }));
  }

  /**
   * The same by stretches of work, so that a hundred changes can be undone at once. All of them count, the latest are named.
   * What an agent did before its latest stretches is in the last one, so that nothing is ever out of reach.
   */
  runs(limit = 100, named = 100): AgentRun[] {
    const runs: AgentRun[] = [];
    const current = new Map<string, AgentRun>();
    const begun = new Map<string, number>();
    for (const entry of this.log(-1)) {
      let run = current.get(entry.agent);
      const n = begun.get(entry.agent) ?? 0;
      if (!run || (n < limit && run.since - entry.at > PAUSE)) {
        begun.set(entry.agent, n + 1);
        run = { agent: entry.agent, from: entry.n, to: entry.n, since: entry.at, at: entry.at, count: 0, left: 0, log: [] };
        runs.push(run);
        current.set(entry.agent, run);
      }
      Object.assign(run, { from: entry.n, since: entry.at, count: run.count + 1, left: run.left + (entry.canUndo ? 1 : 0) });
      if (run.log.length < named) run.log.push(entry);
    }
    return runs;
  }

  /** The log goes back three months. */
  clearOld(): void {
    this.db.query('DELETE FROM agent_log WHERE at < ?').run(Date.now() - 90 * DAY);
  }

  undo(n: number): boolean {
    return this.takeBack(this.db.query('SELECT n, agent, undo FROM agent_log WHERE n = ? AND undo IS NOT NULL').all(n)) > 0;
  }

  undoRun({ agent, from, to }: UndoRun): number {
    return this.takeBack(this.db.query('SELECT n, agent, undo FROM agent_log WHERE agent = ? AND n BETWEEN ? AND ? AND undo IS NOT NULL ORDER BY n DESC').all(agent, from, to));
  }

  /** The latest first: what came after something was built on it. */
  private takeBack(entries: Record<string, unknown>[]): number {
    this.sync();
    for (const { agent, undo } of entries) {
      const drafts = this.withoutUnhiding(JSON.parse(undo as string) as Draft[], agent as string);
      this.outline.run([...this.moveOut(drafts), ...drafts.map((d) => undoCheckIns(this.outline, d))], { undo: false });
    }
    this.sync();
    for (const { n } of entries) this.db.query('UPDATE agent_log SET undo = NULL WHERE n = ?').run(n as number);
    return entries.length;
  }

  /**
   * What the owner has put on a page that the agent does not see since then stays there. When the agent deleted a bullet and
   * its mirror there took over, it was not the owner who put it there: then the mirror comes back in its place.
   */
  private withoutUnhiding(drafts: Draft[], agent: string): Draft[] {
    const o = this.outline;
    const pages = hiddenFrom({ journal: this.db.query('SELECT 1 FROM agents WHERE name = ? AND journal = 1').get(agent) !== undefined });
    const tookOver = new Set(drafts.flatMap((d) => (d.t === 'set' && d.f === 'deleted' && d.v === null ? [o.get(d.id)?.mirrorOf] : [])));
    return drafts.filter((d) => d.t !== 'move' || tookOver.has(d.id) || !pages.some((p) => isWithin(o, d.id, [p]) && !isWithin(o, d.parent, [p])));
  }

  /** What others have put into bullets that are about to go stays, in their place. */
  private moveOut(drafts: Draft[]): Draft[] {
    const o = this.outline;
    const going = new Set(drafts.flatMap((d) => (d.t === 'set' && d.f === 'deleted' && d.v !== null ? [d.id] : [])));
    return [...going].flatMap((id) => {
      const others = o.children(id).filter((kid) => !going.has(kid));
      if (!others.length) return [];
      let top: Node = o.get(id)!;
      while (going.has(top.parent)) top = o.get(top.parent)!;
      return moveTo(o, others, top.parent, top.id);
    });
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
