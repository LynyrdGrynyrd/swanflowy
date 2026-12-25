import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { DAY } from '@swanflowy/core';
import { Auth } from '../src/auth.ts';
import { Database } from '../src/db.ts';
import { Files } from '../src/files.ts';
import { listen, PASSWORD, shut } from './helpers.ts';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'swanflowy-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// What is kept for a time is tried on both sides of it, or a number that is ten times too small looks right.
it('deletes an attachment 400 days after its bullet, and not before', () => {
  const files = new Files(dir);
  const put = (name: string, days: number) => {
    const at = join(dir, 'files', name.slice(0, 2), name);
    mkdirSync(join(at, '..'), { recursive: true });
    writeFileSync(at, name);
    const then = new Date(Date.now() - days * DAY);
    utimesSync(at, then, then);
    return () => existsSync(at);
  };
  const [lately, longAgo] = [put('aa11', 399), put('bb22', 401)];
  expect(files.prune(new Set())).toBe(1);
  expect([lately(), longAgo()]).toEqual([true, false]);
});

it('signs a device out after 180 days without use, and not before', () => {
  const db = new Database(dir);
  const auth = new Auth(db);
  for (const days of [179, 181]) {
    auth.createSession(`${days} days`);
    db.query('UPDATE sessions SET seen = ? WHERE name = ?').run(Date.now() - days * DAY, `${days} days`);
  }
  auth.clearOld();
  expect(auth.sessions().map((s) => s.name)).toEqual(['179 days']);
  db.close();
});

it('has an edit on the disk before it says so', () => {
  const db = new Database(dir);
  // 2 is FULL. With less, a power cut can take back what a device was told is saved, and no other test would notice.
  expect(db.sql.prepare('PRAGMA synchronous').get()).toEqual({ synchronous: 2 });
  db.close();
});

it.each([
  { TRUST_PROXY: 'true', other: 'can still try', status: 401 },
  { TRUST_PROXY: 'false', other: 'has to wait too, or anybody could make up an address', status: 429 },
])('with TRUST_PROXY=$TRUST_PROXY, when one visitor guesses too often another one $other', async ({ TRUST_PROXY, status }) => {
  const probe = createServer();
  const base = await listen(probe);
  await shut(probe);
  const server = spawn(process.execPath, [join(import.meta.dirname, '../src/main.ts')],
    { env: { ...process.env, DATA_DIR: dir, HOST: '127.0.0.1', PORT: new URL(base).port, TRUST_PROXY }, stdio: ['ignore', 'pipe', 'ignore'] });
  const ended = new Promise((done) => server.on('exit', done));
  try {
    await new Promise<void>((done, fail) => {
      server.stdout.on('data', (said) => { if (String(said).includes('is running')) done(); });
      void ended.then((code) => fail(new Error(`The server stopped (${code})`)));
    });
    const guess = async (address: string) => (await fetch(`${base}/api/setup`, {
      method: 'POST', headers: { 'x-swanflowy': '1', 'x-forwarded-for': address }, body: JSON.stringify({ code: 'AAAA-BBBB-CCCC', password: PASSWORD }),
    })).status;
    for (let i = 0; i < 5; i++) expect(await guess('192.0.2.1')).toBe(401);
    expect(await guess('192.0.2.1')).toBe(429);
    expect(await guess('198.51.100.7')).toBe(status);
  } finally {
    server.kill();
    await ended;
  }
});
