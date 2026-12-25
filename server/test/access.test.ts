import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agents } from '../src/agents.ts';
import { createApp } from '../src/app.ts';
import { Auth } from '../src/auth.ts';
import { makeBackup, restoreBackup } from '../src/backups.ts';
import { ACCESS, Database, OUTLINE } from '../src/db.ts';
import { Passkeys } from '../src/passkeys.ts';
import { listen, OPTIONS, PASSWORD, shut } from './helpers.ts';

let dir: string;
let db: Database;
let token: string;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'swanflowy-'));
  db = new Database(dir);
  const auth = new Auth(db);
  await auth.setPassword(PASSWORD);
  token = auth.createSession('this one');
  auth.createSession('another one');
  new Agents(db).create('Agent', 'read');
  new Agents(db).sealClient({ name: 'Claude', redirects: [] });
  db.query(`INSERT INTO passkeys VALUES ('id', 'Laptop', 'https://localhost', 'key', 0, 1, 1)`).run();
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const rows = (table: string) => db.query(`SELECT * FROM ${table}`).all();
const counts = () => Object.fromEntries(ACCESS.tables.map((table) => [table, rows(table).length]));
const keys = () => rows('meta').filter(({ key }) => (ACCESS.keys as readonly unknown[]).includes(key));

describe('who may get in', () => {
  // A new table: if it is about access, all that is said about access holds for it too.
  it('is a list that says of every table whether it is part of it', () => {
    const all = db.query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all().map((t) => t.name);
    expect([...ACCESS.tables, ...OUTLINE.tables].sort()).toEqual(all.sort());
  });

  it('is nobody after reset-password, and a backup that is put back lets nobody in again', () => {
    new Passkeys(db).setOnly(true);
    const backup = makeBackup(db)!;
    new Auth(db).reset();
    expect(counts()).toEqual({ sessions: 0, passkeys: 0, agents: 0 });
    const left = keys();
    expect(left.map((k) => k.key).sort()).toEqual(['client_key', 'setup_code']);
    db.close();
    restoreBackup(dir, backup);
    db = new Database(dir);
    expect(counts()).toEqual({ sessions: 0, passkeys: 0, agents: 0 });
    expect(keys()).toEqual(left);
  });

  it('is only this device after a new password, with the passkeys, and the agents if the owner wants that', async () => {
    const app = createApp({ db, staticDir: dir, ...OPTIONS });
    const base = await listen(app);
    const change = (more: object) => fetch(`${base}/api/password`, {
      method: 'POST', headers: { 'x-swanflowy': '1', authorization: `Bearer ${token}` }, body: JSON.stringify({ current: PASSWORD, password: PASSWORD, ...more }),
    });
    expect((await change({ keepAgents: true })).status).toBe(200);
    expect(counts()).toEqual({ sessions: 1, passkeys: 1, agents: 1 });
    expect((await change({})).status).toBe(200);
    expect(counts()).toEqual({ sessions: 1, passkeys: 1, agents: 0 });
    await shut(app);
  });
});
