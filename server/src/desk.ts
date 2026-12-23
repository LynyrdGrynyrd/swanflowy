import { Outline, type Draft } from '@swanflowy/core';
import type { Database } from './db.ts';

export interface LogEntry {
  n: number;
  at: number;
  agent: string;
  what: string;
  node: string | null;
  canUndo: boolean;
}

/**
 * The outline as agents work on it. It is a device like any other, only inside
 * the server: edits go through the same rules, and show up everywhere at once.
 */
export class Desk {
  private db: Database;
  private outline = new Outline({ tab: 'server' });

  constructor(db: Database) {
    this.db = db;
  }

  /** The outline as it is now. */
  read(): Outline {
    this.sync();
    return this.outline;
  }

  /** Makes the edits, and writes down who did what so that it can be undone. */
  change(agent: string, what: string, drafts: Draft[], node: string | null): void {
    const undo = this.outline.run(drafts, { undo: false });
    this.sync();
    if (!undo.length) return;
    this.db.query('INSERT INTO agent_log (at, agent, what, node, undo) VALUES (?, ?, ?, ?, ?)')
      .run(Date.now(), agent, what.slice(0, 300), node, JSON.stringify(undo));
  }

  log(limit = 100): LogEntry[] {
    return this.db.query('SELECT n, at, agent, what, node, undo IS NOT NULL AS u FROM agent_log ORDER BY n DESC LIMIT ?').all(limit)
      .map(({ u, ...row }) => ({ ...(row as unknown as LogEntry), canUndo: u === 1 }));
  }

  undo(n: number): boolean {
    const row = this.db.query('SELECT undo FROM agent_log WHERE n = ?').get(n);
    if (!row?.undo) return false;
    this.sync();
    this.outline.run(JSON.parse(row.undo as string) as Draft[], { undo: false });
    this.sync();
    this.db.query('UPDATE agent_log SET undo = NULL WHERE n = ?').run(n);
    return true;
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
