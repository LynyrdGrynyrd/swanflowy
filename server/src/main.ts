import { accessSync, constants, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { Auth } from './auth.ts';
import { Backups, makeBackup, restoreBackup } from './backups.ts';
import { Database } from './db.ts';

declare const __VERSION__: string | undefined;
const version = typeof __VERSION__ === 'string' ? __VERSION__ : 'dev';
const here = dirname(fileURLToPath(import.meta.url));
const dataDir = resolve(process.env.DATA_DIR ?? 'data');
const port = Number(process.env.PORT ?? 8420);
const [command, ...rest] = process.argv.slice(2);
const argument = rest.find((a) => !a.startsWith('--'));

checkFolder();
switch (command) {
  case undefined:
  case 'serve':
    serve();
    break;
  case 'reset-password': {
    const db = new Database(dataDir);
    const code = new Auth(db).reset();
    db.close();
    console.log(`Password removed, all devices signed out and all agents disconnected. Open Swanflowy and set a new one with this code:\n\n    ${code}\n`);
    break;
  }
  case 'backup': {
    const db = new Database(dataDir);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    console.log(`Wrote ${makeBackup(db, `manual-${stamp}`)}`);
    db.close();
    break;
  }
  case 'restore': {
    const unknown = rest.find((a) => a.startsWith('--') && a !== '--keep-newer');
    if (unknown || !argument || !existsSync(argument)) {
      console.error(`Stop the server first. Then either:

    restore <backup.db>                 go back to how it was. Bullets that your devices have in a newer version
                                        are put in a list called "Newer versions".
    restore --keep-newer <backup.db>    after a broken disk: your devices bring everything up to date again.`);
      process.exit(1);
    }
    let aside: string | null;
    try {
      aside = restoreBackup(dataDir, argument, rest.includes('--keep-newer'));
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    }
    console.log(`Restored ${argument}.${aside ? `\nThe outline as it was before is kept in ${aside}` : ''}`);
    break;
  }
  default:
    console.error(`Unknown command "${command}". Commands: serve, backup, restore <file>, reset-password`);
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
  const backups = new Backups(db, process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : null);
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
    void backups.run();
  });
  const timer = setInterval(() => void backups.run(), 60 * 60 * 1000);
  const stop = () => {
    clearInterval(timer);
    app.close(() => {
      db.close();
      process.exit(0);
    });
    app.closeAllConnections();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
