import { createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Agents } from '../src/agents.ts';
import { createApp } from '../src/app.ts';
import { Auth } from '../src/auth.ts';
import { makeBackup } from '../src/backups.ts';
import { Database } from '../src/db.ts';
import { listen, OPTIONS, PASSWORD, shut } from './helpers.ts';
import { CLIENT, MadeUpGoogle, person } from './made-up-google.ts';

const MINUTE = 60_000;
/** Nobody but the owner may ever get to see one of these. */
const ANA = person('Ana Souza', {
  phoneNumbers: [{ value: '+1 330 555 0142', formattedType: 'Mobile' }, { value: '+1 330 555 0142', formattedType: 'Work' }],
  emailAddresses: [{ value: 'ana@example.com', formattedType: 'Home' }], birthdays: [{ date: { year: 1990, month: 12, day: 26 } }],
});

let dir: string;
let there: MadeUpGoogle;
let db: Database;
let app: Server;
let base: string;
let auth: Auth;
let owner: string;
let logged: string[];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'swanflowy-'));
  mkdirSync(join(dir, 'web'));
  writeFileSync(join(dir, 'web', 'index.html'), '<title>Swanflowy</title>');
  there = new MadeUpGoogle();
  there.url = await listen(there.server);
  there.people = [ANA];
  logged = [];
  for (const to of ['log', 'warn', 'error'] as const) vi.spyOn(console, to).mockImplementation((...all) => void logged.push(all.map((it) => (it instanceof Error ? it.stack : String(it))).join(' ')));
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T08:00:00Z') });
  await start();
  await auth.setPassword(PASSWORD);
  owner = auth.createSession('laptop');
});
afterEach(async () => {
  await stop();
  await shut(there.server);
  vi.useRealTimers();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
  // Whatever goes wrong, nothing of it is in the log.
  for (const secret of [...there.secrets, 'Souza', '555 0142', 'ana@example.com']) expect(logged.join('\n')).not.toContain(secret);
});
async function start() {
  db = new Database(join(dir, 'data'));
  app = createApp({ db, staticDir: join(dir, 'web'), google: there.at, ...OPTIONS });
  base = await listen(app);
  there.registered.push(`${base}/api/google/back`);
  auth = new Auth(db);
}
async function stop() {
  await shut(app);
  db.close();
}
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const file = (name = 'google.json') => join(dir, 'data', name);

const call = async (method: string, path: string, json?: unknown, token: string | null = owner) => {
  const r = await fetch(base + path, {
    method, body: json === undefined ? undefined : JSON.stringify(json),
    headers: { ...(token && { authorization: `Bearer ${token}` }), 'x-swanflowy': '1', 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
  });
  const text = await r.text();
  return { status: r.status, text, body: r.headers.get('content-type') === 'application/json' ? JSON.parse(text) : null };
};
/** Begins, and does at Google what the owner does there. The answer is the address that Google sends them back to. */
const agree = async (answer = 'Allow', client: object = CLIENT) => {
  const { address } = (await call('POST', '/api/google', client)).body as { address: string };
  const page = await (await fetch(address)).text();
  return page.match(`<a href="([^"]+)">${answer}</a>`)![1]!.replaceAll('&amp;', '&');
};
/** Comes back, as a browser does from another website: with nothing that says who this is. */
const comeBack = async (address: string) => {
  const r = await fetch(address);
  const text = await r.text();
  return { status: r.status, text, says: text.match(/<main>(.*)<\/p>/s)![1]!.replace(/<\/?(h1|p)>/g, ' ').trim() };
};
const connect = async () => comeBack(await agree());
const names = async () => (await call('GET', '/api/contacts')).body?.contacts.map((c: { name: string }) => c.name);
const days = async (from = '2026-12-25', to = '2027-01-22') => (await call('GET', `/api/appointments?from=${from}&to=${to}`)).body;

describe('signing in with Google', () => {
  it('gives the owner their contacts, and still does after a restart', async () => {
    const back = `${base}/api/google/back`;
    expect((await call('GET', '/api/google')).body).toEqual({ back, hasClient: false, count: 0, read: null });
    expect((await call('GET', '/api/contacts')).body).toBe(null);
    const answer = await connect();
    expect([answer.status, answer.says]).toEqual([200, 'Google is connected  It has 1 contact.']);
    expect((await call('GET', '/api/google')).body).toEqual({ back, connected: back, hasClient: true, count: 1, read: Date.now() });
    expect((await call('GET', '/api/contacts')).body).toEqual({ read: Date.now(), contacts: [{
      name: 'Ana Souza', first: 'Ana', phones: [{ value: '+1 330 555 0142', type: 'Mobile' }], mails: [{ value: 'ana@example.com', type: 'Home' }], birthday: { year: 1990, month: 12, day: 26 },
    }] });
    await stop();
    await start();
    expect(await names()).toEqual(['Ana Souza']);
  });

  it('works once for each time it was asked for, and only for ten minutes', async () => {
    const address = await agree();
    expect((await comeBack(address)).status).toBe(200);
    const kept = readFileSync(file(), 'utf8');
    const again = await comeBack(address);
    expect([again.status, again.says]).toEqual([400, 'That did not work  This took too long, or it was done already. Start again in the settings.']);
    const slow = await agree();
    later(10 * MINUTE + 1);
    expect((await comeBack(slow)).status).toBe(400);
    const quick = await agree();
    later(10 * MINUTE - 1);
    expect((await comeBack(quick)).status).toBe(200);
    expect(readFileSync(file(), 'utf8')).not.toBe(kept);
  });

  it('changes nothing for somebody who made up the answer, or took another one along', async () => {
    const address = new URL(await agree());
    const tokens = () => there.asked.filter((it) => it === 'POST /token').length;
    for (const state of [null, '', 'made-up', 'x'.repeat(43)]) {
      const other = new URL(address);
      if (state === null) other.searchParams.delete('state');
      else other.searchParams.set('state', state);
      expect((await comeBack(other.href)).status, String(state)).toBe(400);
    }
    // Google was not even asked, and what the address says is not on the page.
    expect(tokens()).toBe(0);
    const { text } = await comeBack(`${base}/api/google/back?state=x&error=<script>alert(1)</script>`);
    expect(text).not.toContain('alert(1)');
    // The right state with the code of somebody else: Google refuses it, because it was made for another secret.
    const [mine, theirs] = [new URL(await agree()), new URL(await agree())];
    mine.searchParams.set('code', theirs.searchParams.get('code')!);
    expect((await comeBack(mine.href)).says).toContain('That took too long.');
    // A state is used up by that.
    expect((await comeBack(mine.href)).says).toContain('it was done already');
    expect((await call('GET', '/api/google')).body.connected).toBeUndefined();
    expect(await names()).toBeUndefined();
    // None of these took anything from the first one.
    expect((await comeBack(address.href)).status).toBe(200);
  });

  it('is only for a device that is still signed in', async () => {
    for (const [method, path] of [['GET', '/api/google'], ['POST', '/api/google'], ['DELETE', '/api/google'], ['GET', '/api/contacts']] as const) {
      expect((await call(method, path, method === 'POST' ? CLIENT : undefined, null)).status, `${method} ${path}`).toBe(401);
    }
    const address = await agree();
    await call('POST', '/api/logout', {});
    expect((await comeBack(address)).status).toBe(400);
    owner = auth.createSession('laptop');
    expect((await call('GET', '/api/google')).body.connected).toBeUndefined();
  });

  it('stays as it was when the owner does not allow it, and keeps what they typed for the next time', async () => {
    expect((await call('POST', '/api/google', {})).status).toBe(400);
    expect((await call('POST', '/api/google', { id: CLIENT.id })).status).toBe(400);
    expect((await call('POST', '/api/google', { ...CLIENT, id: 'two words' })).status).toBe(400);
    expect(existsSync(file())).toBe(false);
    expect((await comeBack(await agree('Cancel'))).says).toContain('Google was not allowed to share anything');
    there.isTicked = false;
    // Google shows the secret only once.
    expect((await comeBack(await agree('Allow', {}))).says).toContain('The contacts were not ticked at Google');
    expect((await call('GET', '/api/google')).body).toMatchObject({ hasClient: true, count: 0 });
    expect((await call('GET', '/api/google')).body.connected).toBeUndefined();
    there.isTicked = true;
    expect((await comeBack(await agree('Allow', { id: '', secret: '' }))).status).toBe(200);
    // Now there is one that works, and that stays, whatever is tried.
    const kept = readFileSync(file(), 'utf8');
    await call('POST', '/api/google', { id: 'another', secret: 'wrong' });
    // The secret goes only with its own client ID.
    expect((await call('POST', '/api/google', { id: 'another' })).status).toBe(400);
    expect((await comeBack(await agree('Cancel'))).says).toBe('Google is connected as before  Google was not allowed to share anything, so nothing has changed.');
    there.isTicked = false;
    await comeBack(await agree());
    // Neither does one with which the contacts can't be read.
    Object.assign(there, { isTicked: true, isOn: false });
    expect((await comeBack(await agree())).says).toMatch(/^Google is connected as before  The People API is off/);
    there.isOn = true;
    expect(readFileSync(file(), 'utf8')).toBe(kept);
    expect((await call('GET', '/api/google')).body.problem).toBeUndefined();
    // Whoever comes without having been asked does not get to know that there is one.
    expect((await comeBack(`${base}/api/google/back?state=made-up`)).says).toMatch(/^That did not work/);
    expect(await names()).toEqual(['Ana Souza']);
  });

  it('says when the client is wrong, or when Google can’t be reached', async () => {
    const address = await agree();
    there.says = (_, res) => res.writeHead(401, { 'content-type': 'application/json' }).end(`{"error":"invalid_client","error_description":"${CLIENT.secret}"}`);
    expect((await comeBack(address)).says).toBe('Google is not connected  Google does not know this client ID with this secret.');
    // Without a key that lasts it would be over in an hour.
    const short = await agree();
    there.says = (_, res) => res.writeHead(200, { 'content-type': 'application/json' }).end('{"access_token":"short","scope":"https://www.googleapis.com/auth/contacts.readonly"}');
    expect((await comeBack(short)).says).toContain('Google gave no key that lasts');
    const second = await agree();
    there.says = (_, res) => res.destroy();
    expect((await comeBack(second)).says).toMatch(/The server can’t reach 127\.0\.0\.1:\d+\.$/);
  });

  it('stays off when it is disconnected before the contacts are read', async () => {
    const connections = () => there.asked.filter((it) => it.includes('/connections')).length;
    for (const isFirst of [true, false]) {
      if (!isFirst) await connect();
      const before = connections();
      let send = () => {};
      there.wait = new Promise((done) => { send = done; });
      const coming = comeBack(await agree());
      await vi.waitFor(() => expect(connections()).toBe(before + 1));
      await call('DELETE', '/api/google');
      send();
      expect((await coming).says).toBe('Google is not connected  The connection was changed meanwhile. Start again in the settings.');
      expect([existsSync(file()), await names()]).toEqual([false, undefined]);
    }
  });

  it('is not brought back by an older sign-in, once a later one was disconnected', async () => {
    const first = await agree();
    let send = () => {};
    const before = there.asked.length;
    there.wait = new Promise((done) => { send = done; });
    const coming = comeBack(first);
    await vi.waitFor(() => expect(there.asked.slice(before).filter((it) => it.includes('/connections'))).toHaveLength(1));
    await call('DELETE', '/api/google');
    const also = comeBack(await agree());
    await vi.waitFor(() => expect(there.asked.slice(before).filter((it) => it.includes('/connections'))).toHaveLength(2));
    await call('DELETE', '/api/google');
    send();
    expect((await Promise.all([coming, also])).map(({ status }) => status)).toEqual([400, 400]);
    expect(existsSync(file())).toBe(false);
    // Of two at the same time, the one that was ready first stays.
    const [slow, quick] = [await agree(), await agree()];
    const reads = there.asked.length;
    there.wait = new Promise((done) => { send = done; });
    const late = comeBack(slow);
    await vi.waitFor(() => expect(there.asked.slice(reads).join()).toContain('/connections'));
    there.wait = Promise.resolve();
    expect((await comeBack(quick)).status).toBe(200);
    send();
    expect((await late).says).toBe('Google is connected as before  The connection was changed meanwhile. Start again in the settings.');
  });

  it('does not connect with a sign-in that was begun before the connection was ended, or changed', async () => {
    await connect();
    const begun = await agree();
    await call('DELETE', '/api/google');
    const { length } = there.asked;
    expect((await comeBack(begun)).says).toBe('Google is not connected  The connection was changed meanwhile. Start again in the settings.');
    // Google was not even asked for another key.
    expect([existsSync(file()), there.asked.length]).toEqual([false, length]);
    const [first, second] = [await agree(), await agree()];
    expect((await comeBack(second)).status).toBe(200);
    const kept = readFileSync(file(), 'utf8');
    expect((await comeBack(first)).says).toMatch(/^Google is connected as before  The connection was changed meanwhile/);
    expect(readFileSync(file(), 'utf8')).toBe(kept);
  });

  it('shows no code in the log, also when something breaks', async () => {
    const address = await agree();
    vi.spyOn(Auth.prototype, 'sessions').mockImplementationOnce(() => { throw new Error('Broken'); });
    const { status, says } = await comeBack(address);
    expect([status, says]).toEqual([400, 'That did not work  Something went wrong on the server. Its log has the details.']);
    expect(logged.join()).toContain('Broken');
    // Neither does any other address that breaks.
    vi.spyOn(Auth.prototype, 'sessions').mockImplementationOnce(() => { throw new Error('Broken'); });
    expect((await call('GET', '/api/sessions?q=what-I-looked-for')).status).toBe(500);
    expect(logged.at(-1)).toContain('GET /api/sessions failed:');
    expect(logged.join()).not.toMatch(/what-I-looked-for|state=/);
  });
});

describe('the contacts', () => {
  it('are asked for once an hour, all pages of them', async () => {
    there.people = Array.from({ length: 25 }, (_, i) => person(`Friend ${i}`));
    there.pageSize = 10;
    await connect();
    const reads = () => there.asked.filter((it) => it.includes('/connections')).length;
    expect([(await names()).length, reads()]).toEqual([25, 3]);
    later(59 * MINUTE);
    there.people = [ANA];
    expect([(await names()).length, reads()]).toEqual([25, 3]);
    later(2 * MINUTE);
    // Two devices at the same time are one visit.
    expect(await Promise.all([names(), names(), days()])).toMatchObject([['Ana Souza'], ['Ana Souza'], { appointments: [{}] }]);
    expect(reads()).toBe(4);
    there.people = [];
    later(61 * MINUTE);
    expect(await names()).toEqual([]);
  });

  it('stay when they can’t be read, and it says why', async () => {
    await connect();
    const { read } = (await call('GET', '/api/google')).body;
    const answer = (status: number, body: string) => () => { there.says = (_, res) => res.writeHead(status, { 'content-type': 'application/json' }).end(body); };
    for (const [breaks, why] of [
      [() => { there.isOn = false; }, 'The People API is off for your project at Google. Turn it on there, and wait a few minutes'],
      [answer(503, 'Souza'), 'Google answered with error 503'], [answer(429, '{}'), 'Google answered with error 429'],
      [() => { there.reason = 'RATE_LIMIT_EXCEEDED'; }, 'Google answered with error 403'], [() => { there.reason = 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'; }, 'Google does not let this key see the contacts. Sign in again'], [answer(200, '[]'), 'Google’s answer was not understood'],
      [() => { there.says = (_, res) => res.destroy(); }, `The server can’t reach ${new URL(there.url).host}`],
      [() => there.lasting.clear(), 'Google does not accept the key any more. Sign in again'],
    ] as const) {
      Object.assign(there, { isOn: true, reason: '', says: null });
      breaks();
      later(61 * MINUTE);
      expect(await names(), why).toEqual(['Ana Souza']);
      expect((await call('GET', '/api/google')).body).toMatchObject({ read, count: 1, problem: why });
      expect(await days()).toMatchObject({ calendars: [{ id: 'birthdays', read, problem: why }], appointments: [{ title: 'Ana Souza’s birthday (36)' }] });
      // It is not asked all the time then, but sooner than usual.
      const { length } = there.asked;
      later(4 * MINUTE);
      await names();
      expect(there.asked).toHaveLength(length);
    }
    // After a restart it knows nobody, and says that it does not know.
    await stop();
    await start();
    expect((await call('GET', '/api/contacts')).body).toEqual({ read: null, contacts: [] });
    expect((await days()).calendars).toMatchObject([{ id: 'birthdays', read: null }]);
    // Signing in again is all that it takes.
    expect((await comeBack(await agree('Allow', {}))).status).toBe(200);
    expect((await call('GET', '/api/google')).body.problem).toBeUndefined();
    expect(await names()).toEqual(['Ana Souza']);
  });

  it('say at once that the People API is off, and are there once it is on', async () => {
    there.isOn = false;
    expect((await connect()).says).toBe('Google is connected  But the contacts can’t be read yet. The People API is off for your project at Google. Turn it on there, and wait a few minutes.');
    there.isOn = true;
    later(6 * MINUTE);
    expect(await names()).toEqual(['Ana Souza']);
  });

  it('may have odd things in them: what can be used of them is', async () => {
    there.people = [
      null, 'text', {}, { names: [] }, { names: [{ displayName: ' ' }] }, { names: 'x', phoneNumbers: 7 }, person('No\nLines \u202egnp', { phoneNumbers: 'x', emailAddresses: [null, { value: '' }, { value: 7 }], birthdays: [{ text: 'June' }, { date: { month: 13, day: 1 } }] }),
      person('No Year', { birthdays: [{ date: { month: 2, day: 29 } }] }), person('Odd Year', { birthdays: [{ date: { year: 1604, month: 1, day: 2 } }] }),
    ];
    expect((await connect()).says).toContain('3 contacts');
    expect((await call('GET', '/api/contacts')).body.contacts).toEqual([
      { name: 'No Lines gnp', first: 'No Lines', phones: [], mails: [{ value: '7', type: '' }] },
      { name: 'No Year', first: 'No', phones: [], mails: [], birthday: { month: 2, day: 29 } }, { name: 'Odd Year', first: 'Odd', phones: [], mails: [], birthday: { month: 1, day: 2 } },
    ]);
  });

  it('go by the name and the birthday that Google calls the main one', async () => {
    const primary = { metadata: { primary: true } };
    there.people = [{
      names: [{ displayName: 'A. S.', givenName: 'A.' }, { displayName: 'Ana Souza', givenName: 'Ana', ...primary }],
      birthdays: [{ date: { month: 1, day: 1 } }, { date: { month: 12, day: 26 }, ...primary }], emailAddresses: [{ value: 'old@example.com' }, { value: 'ana@example.com', ...primary }],
    }];
    await connect();
    expect((await call('GET', '/api/contacts')).body.contacts).toMatchObject([{ name: 'Ana Souza', first: 'Ana', birthday: { month: 12, day: 26 }, mails: [{ value: 'ana@example.com' }, { value: 'old@example.com' }] }]);
  });

  it('have their birthdays among the appointments, next to the calendars', async () => {
    there.people = [ANA, person('Li Wei', { birthdays: [{ date: { month: 1, day: 1 } }] })];
    expect(await days()).toEqual({ calendars: [], appointments: [] });
    await connect();
    expect(await days()).toEqual({
      calendars: [{ id: 'birthdays', name: 'Birthdays', host: 'google.com', read: Date.now() }],
      appointments: [
        { calendar: 'birthdays', title: 'Ana Souza’s birthday (36)', start: '2026-12-26', end: '2026-12-27' }, { calendar: 'birthdays', title: 'Li Wei’s birthday', start: '2027-01-01', end: '2027-01-02' },
      ],
    });
    // The settings of the calendars don't list it: it can't be taken away there.
    expect((await call('GET', '/api/calendars')).body).toEqual([]);
    expect((await call('GET', '/api/appointments?from=soon&to=2026-12-26')).status).toBe(400);
  });
});

describe('what is only for the owner', () => {
  it('is in two files on the disk, and one alone is worth nothing', async () => {
    await connect();
    const both = () => [file(), file('google.key')].map((it) => readFileSync(it, 'utf8'));
    const [first, key] = both();
    for (const name of [file(), file('google.key')]) expect(statSync(name).mode & 0o777, name).toBe(0o600);
    for (const secret of [...there.secrets, CLIENT.id]) expect(first! + key, secret).not.toContain(secret);
    // Written again, not even the same looks the same. That takes no other key.
    await connect();
    expect(both()[1]).toBe(key);
    const starts = [first!, both()[0]!].map((it) => JSON.parse(it).sealed.slice(0, 16));
    expect(starts[0]).not.toBe(starts[1]);
    // The key is of 32 bytes, and what it opens is this.
    const all = Buffer.from(JSON.parse(both()[0]!).sealed, 'base64url');
    const opened = createDecipheriv('aes-256-gcm', Buffer.from(JSON.parse(key!).key, 'base64url'), all.subarray(0, 12)).setAuthTag(all.subarray(-16)).update(all.subarray(12, -16)).toString();
    expect(JSON.parse(opened)).toEqual({ ...CLIENT, back: `${base}/api/google/back`, key: [...there.lasting].at(-1) });
  });

  it('has to be signed in to again when the key on the disk is gone, damaged or another one', async () => {
    const another = JSON.stringify({ key: randomBytes(32).toString('base64url') });
    for (const now of [null, '', '{"key":', '{"key":7}', '{"key":"c2hvcnQ"}', another]) {
      await connect();
      const old = readFileSync(file(), 'utf8');
      await stop();
      if (now === null) rmSync(file('google.key'));
      else writeFileSync(file('google.key'), now);
      await start();
      const { body } = await call('GET', '/api/google');
      expect(body, String(now)).toEqual({ back: `${base}/api/google/back`, hasClient: false, count: 0, read: null, problem: 'What your server kept for Google can’t be read. Sign in again' });
      expect([(await call('GET', '/api/contacts')).body, await days()]).toEqual([null, { calendars: [], appointments: [] }]);
      expect(logged.join()).toContain('sign in with Google again');
      // That works as the first time does.
      expect((await connect()).status).toBe(200);
      expect((await call('GET', '/api/google')).body.problem).toBeUndefined();
      expect(readFileSync(file(), 'utf8')).not.toBe(old);
      await stop();
      await start();
      expect(await names()).toEqual(['Ana Souza']);
    }
  });

  it('is not lost when the disk is full, or breaks', async () => {
    await connect();
    const kept = readFileSync(file(), 'utf8');
    // The key can't be read for a moment, and nothing can be written.
    const key = readFileSync(file('google.key'));
    rmSync(file('google.key'));
    mkdirSync(file('google.json.new'));
    writeFileSync(join(file('google.json.new'), 'x'), '');
    expect((await comeBack(await agree('Allow', {}))).status).toBe(400);
    expect(existsSync(file('google.key'))).toBe(false);
    writeFileSync(file('google.key'), key);
    rmSync(file('google.json.new'), { recursive: true });
    expect(readFileSync(file(), 'utf8')).toBe(kept);
    // Off is off, also when the files can't be taken away.
    rmSync(file('google.key'));
    mkdirSync(file('google.key'));
    expect((await call('DELETE', '/api/google')).status).toBe(500);
    expect([(await call('GET', '/api/google')).body.connected, (await call('GET', '/api/contacts')).body]).toEqual([undefined, null]);
    await vi.waitFor(() => expect(there.lasting.size).toBe(0));
    rmSync(file('google.key'), { recursive: true });
    // What can be taken away is, whichever of the two that is.
    await connect();
    rmSync(file());
    mkdirSync(file());
    expect((await call('DELETE', '/api/google')).status).toBe(500);
    expect(existsSync(file('google.key'))).toBe(false);
    rmSync(file(), { recursive: true });
  });

  it('is gone here and at Google after disconnecting', async () => {
    await connect();
    const { body } = await call('DELETE', '/api/google');
    expect(body).toEqual({ back: `${base}/api/google/back`, hasClient: false, count: 0, read: null });
    expect([there.lasting.size, existsSync(file()), existsSync(file('google.key'))]).toEqual([0, false, false]);
    expect((await call('GET', '/api/contacts')).body).toBe(null);
    expect(await days()).toEqual({ calendars: [], appointments: [] });
    // Taken back there before, that is fine too.
    await connect();
    there.lasting.clear();
    expect((await call('DELETE', '/api/google')).status).toBe(200);
    // A client that never got as far can be taken away too.
    await call('POST', '/api/google', CLIENT);
    expect((await call('DELETE', '/api/google')).body.hasClient).toBe(false);
    // When Google can't be told, it is off here all the same.
    await connect();
    there.says = (_, res) => res.writeHead(500).end();
    const failed = await call('DELETE', '/api/google');
    expect([failed.status, failed.body.error]).toEqual([424, 'It is off here, but Google could not be told. Take the access away at myaccount.google.com/connections too.']);
    expect([existsSync(file()), (await call('GET', '/api/contacts')).body]).toEqual([false, null]);
  });

  it('is in no answer: not the secret, nor the keys', async () => {
    const answers: string[] = [];
    const address = await agree();
    answers.push((await comeBack(address)).text);
    for (const path of ['/api/google', '/api/contacts', '/api/services', '/api/calendars', '/api/sessions', '/api/appointments?from=2026-12-25&to=2026-12-26']) answers.push((await call('GET', path)).text);
    there.lasting.clear();
    later(61 * MINUTE);
    answers.push((await call('GET', '/api/contacts')).text, (await call('GET', '/api/google')).text, (await call('DELETE', '/api/google')).text);
    for (const secret of there.secrets) expect(answers.join('\n')).not.toContain(secret);
    // The page after signing in shows nobody either: it is there for whoever comes with the address.
    expect(answers[0]).not.toMatch(/Souza|0142|ana@/);
  });

  it('is not in a backup', async () => {
    await connect();
    await names();
    const backup = readFileSync(makeBackup(db)!);
    const [sealed, key] = [JSON.parse(readFileSync(file(), 'utf8')).sealed, JSON.parse(readFileSync(file('google.key'), 'utf8')).key];
    expect([sealed.length > 100, key.length]).toEqual([true, 43]);
    for (const secret of [...there.secrets, CLIENT.id, sealed, key, 'Souza', '0142', 'ana@example.com']) expect(backup.includes(secret), secret).toBe(false);
  });

  it('is not for agents, not even that there is any of it', async () => {
    await connect();
    const agents = new Agents(db);
    // One that may do and see all that an agent can be allowed.
    const { agent, token } = agents.create('Robo', 'write');
    agents.showJournal(agent.id, true);
    for (const [method, path] of [['GET', '/api/google'], ['POST', '/api/google'], ['DELETE', '/api/google'], ['GET', '/api/contacts'], ['GET', '/api/appointments?from=2026-12-25&to=2026-12-26']] as const) {
      expect((await call(method, path, method === 'POST' ? CLIENT : undefined, token)).status, path).toBe(401);
    }
    const mcp = (method: string, params: object = {}) => call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method, params }, token);
    const said = [
      await call('GET', '/api/v1/openapi.json', undefined, token), await mcp('tools/list'), await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } }),
      await call('POST', '/api/v1/search', { query: 'Ana' }, token), await call('POST', '/api/v1/tasks', {}, token), await call('POST', '/api/v1/fetch', { id: 'top' }, token),
    ];
    expect(said.map((s) => s.status)).toEqual([200, 200, 200, 200, 200, 200]);
    for (const { text } of said) expect(text).not.toMatch(/souza|0142|ana@|birthday|contacts|google/i);
    for (const tool of ['contacts', 'google', 'birthdays']) expect((await call('POST', `/api/v1/${tool}`, {}, token)).text).toMatch(/There is no tool called/);
  });

  it('is connected again when its file has something else in it', async () => {
    await stop();
    for (const odd of ['{"sealed":', '5', '{}', '{"sealed":7}', '{"sealed":""}', '{"sealed":"c2hvcnQ"}']) {
      writeFileSync(file(), odd);
      await start();
      expect((await call('GET', '/api/google')).body, odd).toMatchObject({ hasClient: false, count: 0 });
      expect(logged.at(-1), odd).toContain('sign in with Google again. It is damaged');
      await stop();
    }
    await start();
  });
});
