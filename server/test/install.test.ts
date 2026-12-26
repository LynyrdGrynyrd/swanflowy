import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

let dir: string;
let folder: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'swanflowy-')));
  folder = join(dir, 'app');
  // Answers like Docker would. GitHub also installs it with a real one.
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'bin', 'docker'), `#!/bin/sh
case "$*" in
  inspect*) exit 1 ;;
  "compose up"*) if [ -n "$PROBLEM" ]; then echo "$PROBLEM" >&2; exit 1; fi ;;
  "compose exec"*) echo "{\\"setUp\\":\${SET_UP:-false}}" ;;
  "compose logs"*) echo "    ABCD-2345-WXYZ" ;;
esac
`);
  chmodSync(join(dir, 'bin', 'docker'), 0o755);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const install = (options: string[] = [], env: Record<string, string> = {}) => {
  const { status, stdout, stderr } = spawnSync('sh', [join(import.meta.dirname, '../../install.sh'), '--folder', folder, ...options],
    { env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, ...env }, encoding: 'utf8' });
  return { status, said: stdout + stderr };
};
const first = (...options: string[]) => install(['--time-zone', 'America/New_York', ...options]);
const settings = () => Object.fromEntries(readFileSync(join(folder, '.env'), 'utf8').split('\n').filter((l) => /^\w/.test(l)).map((l) => l.split('=')));

describe('the installer', () => {
  it('writes the settings, keeps what is written there to itself, and shows the code', () => {
    const { status, said } = first();
    expect(status, said).toBe(0);
    expect(settings()).toEqual({ OWNER: expect.stringMatching(/^\d+:\d+$/), TZ: 'America/New_York' });
    expect(statSync(join(folder, 'data')).mode & 0o777).toBe(0o700);
    expect(existsSync(join(folder, 'docker-compose.yml'))).toBe(true);
    expect(said).toMatch(/open http:\/\/[\w.]+:8420,\n.*setup code:\n\n {4}ABCD-2345-WXYZ\n/);
    expect(said).toContain('needs an https address');
  });

  it('listens only to a proxy on this machine from the start, when there is one', () => {
    const { said } = first('--behind-proxy');
    expect(settings()).toMatchObject({ LISTEN: '127.0.0.1:8420', TRUST_PROXY: 'true' });
    expect(said).toMatch(/https address of your proxy.*port 8420 of this machine/);
    expect(said).toContain('ABCD-2345-WXYZ');
    expect(said).not.toContain('http://');
  });

  it('keeps settings and files when it updates', () => {
    first('--port', '9000');
    writeFileSync(join(folder, '.env'), `${readFileSync(join(folder, '.env'), 'utf8')}BACKUP_FOLDER=/mnt/disk2\n`);
    writeFileSync(join(folder, 'docker-compose.override.yml'), 'mine');
    chmodSync(join(folder, 'data'), 0o750);
    const before = readFileSync(join(folder, '.env'), 'utf8');
    const { status, said } = install([], { SET_UP: 'true' });
    expect(status).toBe(0);
    expect(said).toMatch(/up to date and running\. To use it, open http:\/\/[\w.]+:9000\./);
    expect(said).not.toContain('ABCD');
    expect(readFileSync(join(folder, '.env'), 'utf8')).toBe(before);
    expect(readFileSync(join(folder, 'docker-compose.override.yml'), 'utf8')).toBe('mine');
    expect(statSync(join(folder, 'data')).mode & 0o777).toBe(0o750);
  });

  it('closes the folder that an old version left open to every account', () => {
    first();
    chmodSync(join(folder, 'data'), 0o755);
    expect(install([], { SET_UP: 'true' })).toMatchObject({ status: 0, said: expect.stringMatching(/up to date[^]*Now only the server can/) });
    expect(statSync(join(folder, 'data')).mode & 0o777).toBe(0o700);
    expect(install([], { SET_UP: 'true' }).said).not.toContain('Other accounts');
  });

  it('changes only what is said behind the command, and never opens it to the network with another port', () => {
    first('--port', '9000');
    install(['--behind-proxy']);
    expect(settings()).toMatchObject({ LISTEN: '127.0.0.1:9000', TRUST_PROXY: 'true', TZ: 'America/New_York' });
    install(['--port', '9001']);
    expect(settings()).toMatchObject({ LISTEN: '127.0.0.1:9001', TRUST_PROXY: 'true' });
    install(['--time-zone', 'Europe/Oslo']);
    expect(settings()).toMatchObject({ LISTEN: '127.0.0.1:9001', TZ: 'Europe/Oslo' });
  });

  it('says what is wrong when it does not start', () => {
    const problem = (said: string) => install(['--time-zone', 'America/New_York'], { PROBLEM: said });
    expect(problem('Error response from daemon: all predefined address pools have been fully subnetted')).toMatchObject({
      status: 1, said: expect.stringMatching(/no network addresses left.*#when-docker-has-no-networks-left/),
    });
    for (const text of ['failed to bind host port 0.0.0.0:8420/tcp: address already in use', 'Bind for 0.0.0.0:8420 failed: port is already allocated']) {
      expect(problem(text).said).toMatch(/Another program has the port.*--port 8421/);
    }
    const other = problem('container swanflowy is unhealthy').said;
    expect(other).toContain('docker compose logs');
    expect(other).not.toMatch(/--port|network addresses/);
  });

  it('refuses what it does not know', () => {
    expect(install(['--yes'])).toMatchObject({ status: 1, said: expect.stringMatching(/Unknown: --yes/) });
    expect(install(['--port'])).toMatchObject({ status: 1, said: expect.stringMatching(/Nothing follows --port/) });
    expect(install(['--port', '--behind-proxy'])).toMatchObject({ status: 1, said: expect.stringMatching(/Nothing follows --port/) });
    expect(first('--time-zone', 'Mars/Base').said).toMatch(/no time zone "Mars\/Base"/);
    expect(existsSync(join(folder, '.env'))).toBe(false);
  });
});
