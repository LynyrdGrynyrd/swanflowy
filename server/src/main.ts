import { accessSync, constants, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectClaude } from '@swanflowy/core';
import { Agents, isAccess } from './agents.ts';
import { createApp } from './app.ts';
import { Auth } from './auth.ts';
import { Backups, checkSnapshot, makeBackup, newestBackups, restoreBackup } from './backups.ts';
import { Database } from './db.ts';

declare const __VERSION__: string | undefined;
const version = typeof __VERSION__ === 'string' ? __VERSION__ : 'dev';
const here = dirname(fileURLToPath(import.meta.url));
const dataDir = resolve(process.env.DATA_DIR ?? 'data');
const backupDir = process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : null;
const port = Number(process.env.PORT ?? 8420);
const [command, ...rest] = process.argv.slice(2);
const argument = rest.find((a) => !a.startsWith('--'));

if (command !== 'check-backup') checkFolder();
switch (command) {
  case undefined:
  case 'serve':
    serve();
    break;
  case 'reset-password': {
    const db = new Database(dataDir);
    const code = new Auth(db).reset();
    db.close();
    console.log(`Password and passkeys removed, all devices signed out and all agents disconnected. Open Swanflowy and set a new one with this code:\n\n    ${code}\n`);
    break;
  }
  case 'add-agent': {
    const [name, ...more] = rest;
    // Behind the name, in any order: what it may do, and the address at which it reaches this server.
    const given = more.find((a) => /^https?:\/\//i.test(a) && URL.canParse(a));
    const words = more.filter((a) => a !== given);
    const [access = 'add'] = words;
    const wrong = name && /^(-|https?:)/i.test(name) ? name : words.find((a) => !isAccess(a)) ?? words[1];
    if (!name || !isAccess(access) || wrong !== undefined) {
      console.error(`${wrong === undefined ? '' : `Not understood: "${wrong}"\n\n`}Makes a key for an agent, with the name that it gets in the outline:

    add-agent "<name>"            it may read and add
    add-agent "<name>" read       it may only read
    add-agent "<name>" write      it may also change, move and delete

For an agent on another computer, put the address at which that one opens Swanflowy behind it: https://…`);
      process.exit(1);
    }
    const db = new Database(dataDir);
    const isSetUp = new Auth(db).isSetUp;
    if (isSetUp) {
      const { agent, token } = new Agents(db).create(name, access);
      const known = given ?? process.env.PUBLIC_URL;
      const address = known ? new URL(known).origin : `http://localhost:${process.env.LISTEN?.split(':').at(-1) || port}`;
      console.log(`${agent.name} can connect now. Its key is not shown again:

    ${token}

This connects Claude Code:

    ${connectClaude(address, token)}

Another program needs the address ${address}/mcp and the header "Authorization: Bearer <key>".
${known ? '' : 'On another computer, use the address there that opens Swanflowy in its browser.\n'}\
The agent does not see the journal, unless you allow it under Settings → Agents. It never sees the page Private.`);
    } else console.error('Choose a password first: open Swanflowy and enter the setup code from its log.');
    db.close();
    if (!isSetUp) process.exit(1);
    break;
  }
  case 'backup': {
    const db = new Database(dataDir);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    console.log(`Wrote ${makeBackup(db, `manual-${stamp}`)}`);
    try {
      await new Backups(db, backupDir).copy();
      if (backupDir) console.log('Copied to the second folder, with everything else that was missing there.');
    } catch (error) {
      console.error(`It could not be copied to the second folder: ${error instanceof Error ? error.message : error}`);
      process.exitCode = 1;
    }
    db.close();
    break;
  }
  case 'check-backup': {
    if (!argument || rest.length !== 1) {
      console.error('Use check-backup <path to a .db file in the backups folder>.');
      process.exit(1);
    }
    const start = performance.now();
    const elapsed = () => `${Math.round(performance.now() - start)} ms`;
    try {
      const count = await checkSnapshot(resolve(argument));
      console.log(`Checked ${argument} and ${count} attachment${count === 1 ? '' : 's'} in ${elapsed()}. All passed.`);
    } catch (error) {
      console.error(`Check failed for ${argument} after ${elapsed()}.`);
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    }
    break;
  }
  case 'restore': {
    const again = 'Before restoring a second time, open Swanflowy on every device and wait for "Everything is synced". Otherwise words can be lost.';
    const unknown = rest.find((a) => a.startsWith('--') && a !== '--keep-newer');
    if (unknown || !argument) {
      console.error(`Stop the server first. Then either:

    restore <backup.db>                 go back to how it was. Bullets that your devices have in a newer version
                                        are put in a list called "Newer versions".
    restore --keep-newer <backup.db>    after a broken disk: your devices bring everything up to date again. What two of
                                        them changed since then is merged, or one version is put in that list.

${again}`);
      process.exit(1);
    }
    if (!existsSync(argument)) {
      const newest = newestBackups(dataDir);
      console.error(`There is no ${argument}. ${newest.length ? `These are the newest backups, with the path to use here:\n\n    ${newest.join('\n    ')}` : `There are none in ${dataDir} either.`}`);
      process.exit(1);
    }
    let was: ReturnType<typeof restoreBackup>;
    try {
      was = restoreBackup(dataDir, argument, rest.includes('--keep-newer'));
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    }
    console.log(`Restored ${argument}.${was.aside ? `\nThe outline as it was before is kept in ${was.aside}` : ''}`);
    console.log(again);
    if (was.wasDamaged) {
      console.log('That one is damaged, so the password, devices and agents are those of the backup too. If you removed a device or an agent since then, '
        + 'remove it again in the settings.');
    }
    break;
  }
  default:
    console.error(`Unknown command "${command}". Commands: serve, add-agent <name>, backup, check-backup <file>, restore <file>, reset-password`);
    process.exit(1);
}

/** The most common problem on a NAS deserves better than a stack trace. */
function checkFolder() {
  try {
    mkdirSync(dataDir, { recursive: true });
    accessSync(dataDir, constants.R_OK | constants.W_OK | constants.X_OK);
  } catch (error) {
    const user = `${process.getuid?.()}:${process.getgid?.()}`;
    console.error(`Swanflowy cannot write to its data folder, ${dataDir} (${(error as NodeJS.ErrnoException).code}).
It runs as user ${user}. With Docker, make the folder on the host belong to that user:

    chown -R ${user} <the folder that is mapped to ${dataDir}>

or set OWNER in the file .env to the owner of the folder.`);
    process.exit(1);
  }
}

function serve() {
  const db = new Database(dataDir);
  const auth = new Auth(db);
  const backups = new Backups(db, backupDir);
  const app = createApp({
    db, version, backups,
    staticDir: resolve(process.env.STATIC_DIR ?? join(here, '../../app/dist')),
    trustProxy: /^(1|true|yes)$/i.test(process.env.TRUST_PROXY ?? ''),
    publicUrl: process.env.PUBLIC_URL ? new URL(process.env.PUBLIC_URL).origin : undefined,
    maxUpload: Number(process.env.MAX_UPLOAD_MB ?? 95) * 1024 * 1024,
  });
  app.listen(port, process.env.HOST ?? '0.0.0.0', () => {
    console.log(`Swanflowy ${version} is running on port ${port}, data in ${dataDir}`);
    if (!auth.isSetUp) console.log(`\nNo password yet. Open Swanflowy and enter this setup code:\n\n    ${auth.setupCode()}\n`);
    backups.start();
  });
  const stop = () => {
    backups.stop();
    app.close(() => {
      db.close();
      process.exit(0);
    });
    app.closeAllConnections();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
