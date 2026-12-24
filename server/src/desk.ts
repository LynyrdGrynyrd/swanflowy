import { DAY, isShared, moveTo, Outline, type Agent, type Draft, type LogEntry, type Node, type TextField } from '@swanflowy/core';
import type { Database } from './db.ts';
import { withoutJournal } from './private.ts';

/** What an agent was last shown of a bullet. */
export type Seen = Map<string, Partial<Record<TextField, string>>>;

/**
 * The outline as agents work on it. It is a device like any other, only inside
 * the server: edits go through the same rules, and show up everywhere at once.
 */
export class Desk {
  private db: Database;
  private outline = new Outline({ tab: 'server' });
  private open = withoutJournal(this.outline);
  private seen = new Map<string, Seen>();

  constructor(db: Database) {
    this.db = db;
  }

  /** The outline as it is now, as far as this agent may see it. */
  readFor(agent: Agent): Outline {
    this.sync();
    return agent.journal ? this.outline : this.open;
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

  /** Makes the edits, and writes down who did what so that it can be undone. */
  change(agent: string, what: string, drafts: Draft[], node: string | null): void {
    // A list or a day stays when the first thing in it goes again: by then there is more in it.
    const undo = this.outline.run(drafts, { undo: false })
      .filter((d) => !(d.t === 'set' && d.f === 'deleted' && d.v !== null && isShared(d.id)));
    this.sync();
    if (!undo.length) return;
    this.db.query('INSERT INTO agent_log (at, agent, what, node, undo) VALUES (?, ?, ?, ?, ?)')
      .run(Date.now(), agent, what.slice(0, 300), node, JSON.stringify(undo));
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

  /** The log goes back three months. */
  clearOld(): void {
    this.db.query('DELETE FROM agent_log WHERE at < ?').run(Date.now() - 90 * DAY);
  }

  undo(n: number): boolean {
    const row = this.db.query('SELECT undo FROM agent_log WHERE n = ?').get(n);
    if (!row?.undo) return false;
    this.sync();
    const drafts = JSON.parse(row.undo as string) as Draft[];
    this.outline.run([...this.moveOut(drafts), ...drafts], { undo: false });
    this.sync();
    this.db.query('UPDATE agent_log SET undo = NULL WHERE n = ?').run(n);
    return true;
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
