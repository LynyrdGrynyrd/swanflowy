import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Keys } from '../src/keys.ts';
import { transcribe } from '../src/voice.ts';
import { listen } from './helpers.ts';

let dir: string;
let provider: Server;
let url: string;
let answer: { status: number; body: string };
/** The answer for one key, when that is another one. */
let answers: Record<string, { status: number; body: string }>;
let asked: { path: string; key: string | undefined; form: FormData }[];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'swanflowy-'));
  asked = [];
  answers = {};
  answer = { status: 200, body: '{"text":" Buy milk. ","languages":[]}' };
  provider = createServer((req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c)).on('end', async () => {
      const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type']! } }).formData();
      asked.push({ path: req.url!, key: req.headers.authorization, form });
      const { status, body } = answers[req.headers.authorization ?? ''] ?? answer;
      res.writeHead(status, { 'content-type': 'application/json' }).end(body);
    });
  });
  url = `${await listen(provider)}/v1`;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  provider.close();
  rmSync(dir, { recursive: true, force: true });
});
const problem = (work: Promise<unknown>) => work.then(() => 'none', (e: { status: number; message: string }) => `${e.status} ${e.message}`);
const audio = Buffer.from('sound');

describe('voice notes', () => {
  it('sends a recording on, with the key, and returns the text', async () => {
    const keys = new Keys(dir);
    keys.change({ url: `${url}/`, model: 'whisper-1', key: ' k-1 ' });
    expect(await transcribe(keys, audio, 'audio/webm;codecs=opus')).toBe('Buy milk.');
    expect(asked[0]).toMatchObject({ path: '/v1/audio/transcriptions', key: 'Bearer k-1' });
    const file = asked[0]!.form.get('file') as File;
    expect([asked[0]!.form.get('model'), file.name, await file.text()]).toEqual(['whisper-1', 'note.webm', 'sound']);
  });

  it('keeps the key to itself, in a file only the server can read', async () => {
    const keys = new Keys(dir);
    expect(keys.settings).toEqual({ url: 'https://api.openai.com/v1', model: 'gpt-transcribe', hasKey: false, ready: false, services: [] });
    expect(await problem(transcribe(keys, audio, 'audio/webm'))).toMatch(/^409/);
    expect(JSON.stringify(keys.change({ key: 'k-secret' }))).not.toContain('k-secret');
    expect(statSync(join(dir, 'voice.json')).mode & 0o777).toBe(0o600);
    const again = new Keys(dir);
    expect(again.settings).toMatchObject({ hasKey: true, ready: true });
    // The same service with another model keeps the key; another service must not get it.
    expect(again.change({ model: 'whisper-1' }).hasKey).toBe(true);
    expect(again.change({ url, model: 'whisper-1' })).toMatchObject({ hasKey: false, ready: true });
    expect(readFileSync(join(dir, 'voice.json'), 'utf8')).not.toContain('k-secret');
    again.change({});
    expect(existsSync(join(dir, 'voice.json'))).toBe(false);
  });

  it('refuses addresses and recordings that make no sense', async () => {
    const keys = new Keys(dir);
    for (const bad of ['ftp://x/v1', 'nonsense', 'https://me:pw@example.org/v1']) expect(() => keys.change({ url: bad })).toThrow(/address/);
    expect(() => keys.change({ key: 'two words' })).toThrow(/key/);
    keys.change({ url });
    expect(await problem(transcribe(keys, audio, 'text/html'))).toMatch(/^415/);
    expect(await problem(transcribe(keys, Buffer.alloc(0), 'audio/webm'))).toMatch(/^400/);
  });

  it('says what is wrong at the provider', async () => {
    const keys = new Keys(dir);
    keys.change({ url, key: 'k' });
    answer = { status: 401, body: '{"error":{"message":"Incorrect API key provided: k***"}}' };
    expect(await problem(transcribe(keys, audio, 'audio/webm'))).toMatch(/^424 .*does not accept the key$/);
    answer = { status: 429, body: '{"error":{"code":"insufficient_quota","message":"…"}}' };
    expect(await problem(transcribe(keys, audio, 'audio/webm'))).toMatch(/no credit left$/);
    answer = { status: 400, body: '{"error":{"message":"Audio file might be corrupted"}}' };
    expect(await problem(transcribe(keys, audio, 'audio/webm'))).toMatch(/answered: Audio file might be corrupted$/);
    answer = { status: 200, body: '<html>' };
    expect(await problem(transcribe(keys, audio, 'audio/webm'))).toMatch(/without a text$/);
    keys.change({ url: 'http://127.0.0.1:1/v1' });
    expect(await problem(transcribe(keys, audio, 'audio/webm'))).toMatch(/can’t reach 127\.0\.0\.1:1$/);
  });

  it('goes on with the next key when one does not work', async () => {
    const keys = new Keys(dir);
    keys.change({ url, key: 'k-1' }); // as an older app does it
    expect(keys.change({ id: 'new', name: ' Work ', url, key: 'k-2' }).services).toMatchObject([{ name: '', hasKey: true }, { name: 'Work', hasKey: true }]);
    keys.change({ id: 'new', name: 'Home', url: 'http://127.0.0.1:1/v1', key: 'k-3' });
    expect(JSON.stringify(keys.settings)).not.toMatch(/k-\d/);
    expect(await transcribe(keys, audio, 'audio/webm')).toBe('Buy milk.');
    expect(asked.map((a) => a.key)).toEqual(['Bearer k-1']);

    answers['Bearer k-1'] = { status: 429, body: '{"error":{"code":"insufficient_quota","message":"…"}}' };
    expect(await transcribe(keys, audio, 'audio/webm')).toBe('Buy milk.');
    expect(asked.map((a) => a.key)).toEqual(['Bearer k-1', 'Bearer k-1', 'Bearer k-2']);
    expect(keys.settings.services!.map((s) => s.problem)).toEqual([expect.stringMatching(/no credit left$/), undefined, undefined]);
    answers['Bearer k-2'] = { status: 401, body: '{}' };
    expect(await problem(transcribe(keys, audio, 'audio/webm'))).toMatch(/^424 .*no credit left · Work: .*does not accept the key · Home: .*can’t reach/);

    // The order stays, also after a restart, and a key never moves on to another service.
    const [first, work] = keys.settings.services!;
    keys.change({ first: work!.id });
    keys.change({ id: first!.id, name: 'Old', url: 'https://example.org/v1' });
    const again = new Keys(dir);
    expect(again.settings.services!.map((s) => [s.name, s.hasKey])).toEqual([['Work', true], ['Old', false], ['Home', true]]);
    expect(again.settings).toMatchObject({ url, hasKey: true, ready: true });
    expect(JSON.parse(readFileSync(join(dir, 'voice.json'), 'utf8'))).toMatchObject({ url, key: 'k-2', more: [{ key: '' }, { key: 'k-3' }] });
    for (const { id } of again.settings.services!) again.change({ remove: id });
    expect(existsSync(join(dir, 'voice.json'))).toBe(false);
    for (const gone of [{ id: 'x' }, { first: 'x' }, { remove: 'x' }]) expect(() => again.change(gone)).toThrow(/not there/);
  });

  it('reads the settings of a version that knew one key', async () => {
    writeFileSync(join(dir, 'voice.json'), JSON.stringify({ url, model: 'whisper-1', key: 'k-1' }));
    const keys = new Keys(dir);
    expect(keys.settings).toMatchObject({ url, model: 'whisper-1', ready: true, services: [{ hasKey: true }] });
    expect(await transcribe(keys, audio, 'audio/webm')).toBe('Buy milk.');
    expect(asked[0]!.key).toBe('Bearer k-1');
  });

  it('begins anew when its file has something else in it, and says so', () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const file = join(dir, 'voice.json');
    for (const odd of [5, [], { more: 5 }, { more: { key: 'k-1' } }, { more: [null] }, { url: 'nonsense', key: 'k-1' }, { key: 5 }]) {
      writeFileSync(file, JSON.stringify(odd));
      const keys = new Keys(dir);
      expect(keys.settings, JSON.stringify(odd)).toMatchObject({ hasKey: false, ready: false, services: [] });
      expect(said.mock.lastCall).toEqual([`Could not read ${file}; set up voice notes again. It is damaged`]);
      said.mockClear();
      expect(keys.change({ key: 'k-2' })).toMatchObject({ ready: true });
    }
    said.mockRestore();
  });
});
