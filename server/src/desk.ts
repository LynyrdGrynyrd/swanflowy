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
  private outline!: Outline;
  private withJournal!: Outline;
  private withoutJournal!: Outline;
  private seen = new Map<string, Seen>();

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
    // What it moved says itself when that was: `whereItWasPut` compares it.
    const at = undo.reduce((last, d) => (d.t === 'move' ? Math.max(last, this.movedAt(d.id)) : last), 0) || Date.now();
    this.save(() => {
      if (!undo.length) return;
      this.db.query('INSERT INTO agent_log (at, agent, what, node, undo) VALUES (?, ?, ?, ?, ?)')
        .run(at, agent, what.slice(0, 300), node, JSON.stringify(undo));
    });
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
    return this.takeBack(this.db.query('SELECT n, at, agent, undo FROM agent_log WHERE n = ? AND undo IS NOT NULL').all(n)) > 0;
  }

  undoRun({ agent, from, to }: UndoRun): number {
    return this.takeBack(this.db.query('SELECT n, at, agent, undo FROM agent_log WHERE agent = ? AND n BETWEEN ? AND ? AND undo IS NOT NULL ORDER BY n DESC').all(agent, from, to));
  }

  /** The latest first: what came after something was built on it. */
  private takeBack(rows: Record<string, unknown>[]): number {
    this.sync();
    const entries = rows.map(({ n, at, agent, undo }) => ({ n: n as number, at: at as number, agent: agent as string, drafts: JSON.parse(undo as string) as Draft[] }));
    const untouched = this.whereItWasPut(entries);
    for (const { agent, drafts: all } of entries) {
      const drafts = this.withoutUnhiding(all, agent, untouched);
      this.outline.run([...this.moveOut(drafts), ...drafts.map((d) => undoCheckIns(this.outline, d))], { undo: false });
    }
    this.save(() => {
      for (const { n } of entries) this.db.query('UPDATE agent_log SET undo = NULL WHERE n = ?').run(n);
    });
    return entries.length;
  }

  private movedAt(id: string): number {
    return this.outline.get(id)?.st.move ?? 0;
  }

  /** Of the bullets that the agent moved, those that are still where it put them: neither they nor what they are in were moved since. */
  private whereItWasPut(entries: { at: number; drafts: Draft[] }[]): Set<string> {
    const last = new Map<string, number>();
    for (const { at, drafts } of entries) for (const d of drafts) if (d.t === 'move' && !last.has(d.id)) last.set(d.id, at);
    const isAsLeft = (id: string, at: number) => this.movedAt(id) <= Math.max(at, last.get(id) ?? 0);
    return new Set([...last].flatMap(([id, at]) => ([id, ...this.outline.ancestors(id).map((n) => n.id)].every((i) => isAsLeft(i, at)) ? [id] : [])));
  }

  /**
   * What the owner has put on a page that the agent does not see stays there, and does not get a mirror elsewhere either. Only
   * what is there because of the agent comes back: it saw the journal then, or it deleted a bullet and a mirror there took over.
   */
  private withoutUnhiding(drafts: Draft[], agent: string, untouched: ReadonlySet<string>): Draft[] {
    const o = this.outline;
    const pages = hiddenFrom({ journal: this.db.query('SELECT 1 FROM agents WHERE name = ? AND journal = 1').get(agent) !== undefined });
    const staying = new Set(drafts.flatMap((d) =>
      (d.t === 'move' && !untouched.has(d.id) && pages.some((p) => isWithin(o, d.id, [p]) && !isWithin(o, d.parent, [p])) ? [d.id] : [])));
    return drafts.filter((d) => !(d.t === 'move' ? staying.has(d.id) : d.t === 'set' && d.f === 'deleted' && d.v === null && staying.has(o.get(d.id)?.mirrorOf ?? '')));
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
