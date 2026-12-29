import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/src/app.ts';
import { Auth } from '../server/src/auth.ts';
import { Database } from '../server/src/db.ts';
import { listen, shut } from '../server/test/helpers.ts';
import { MadeUpGoogle } from '../server/test/made-up-google.ts';
import { HERE, type TestServer } from './fixtures.ts';

/** The server as it is, but with a made-up Google at another website: the app is at "localhost", and Google at "127.0.0.1". */
export async function withGoogle(use: (server: TestServer, there: MadeUpGoogle) => Promise<void>, app = HERE) {
  const there = new MadeUpGoogle();
  there.url = await listen(there.server);
  const dir = mkdtempSync(join(tmpdir(), 'swanflowy-e2e-'));
  const db = new Database(dir);
  const server = createApp({ db, version: 'test', staticDir: join(app, 'app/dist'), trustProxy: false, maxUpload: 1_000_000, google: there.at });
  const url = (await listen(server)).replace('127.0.0.1', 'localhost');
  there.registered = [`${url}/api/google/back`];
  try {
    await use({ url, code: new Auth(db).setupCode() } as TestServer, there);
  } finally {
    await shut(server);
    db.close();
    await shut(there.server);
    rmSync(dir, { recursive: true, force: true });
  }
}
