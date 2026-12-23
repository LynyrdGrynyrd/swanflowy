import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Voice } from '../src/voice.ts';

let dir: string;
let provider: Server;
let url: string;
let answer: { status: number; body: string };
let asked: { path: string; key: string | undefined; form: FormData }[];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'swanflowy-'));
  asked = [];
  answer = { status: 200, body: '{"text":" Buy milk. ","languages":[]}' };
  provider = createServer((req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c)).on('end', async () => {
      const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type']! } }).formData();
      asked.push({ path: req.url!, key: req.headers.authorization, form });
      res.writeHead(answer.status, { 'content-type': 'application/json' }).end(answer.body);
    });
  });
  await new Promise<void>((r) => provider.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(provider.address() as AddressInfo).port}/v1`;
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
    const voice = new Voice(dir);
    voice.change({ url: `${url}/`, model: 'whisper-1', key: ' k-1 ' });
    expect(await voice.transcribe(audio, 'audio/webm;codecs=opus')).toBe('Buy milk.');
    expect(asked[0]).toMatchObject({ path: '/v1/audio/transcriptions', key: 'Bearer k-1' });
    const file = asked[0]!.form.get('file') as File;
    expect([asked[0]!.form.get('model'), file.name, await file.text()]).toEqual(['whisper-1', 'note.webm', 'sound']);
  });

  it('keeps the key to itself, in a file only the server can read', async () => {
    const voice = new Voice(dir);
    expect(voice.settings).toEqual({ url: 'https://api.openai.com/v1', model: 'gpt-transcribe', hasKey: false, ready: false });
    expect(await problem(voice.transcribe(audio, 'audio/webm'))).toMatch(/^409/);
    expect(JSON.stringify(voice.change({ key: 'k-secret' }))).not.toContain('k-secret');
    expect(statSync(join(dir, 'voice.json')).mode & 0o777).toBe(0o600);
    const again = new Voice(dir);
    expect(again.settings).toMatchObject({ hasKey: true, ready: true });
    // The same service with another model keeps the key; another service must not get it.
    expect(again.change({ model: 'whisper-1' }).hasKey).toBe(true);
    expect(again.change({ url, model: 'whisper-1' })).toMatchObject({ hasKey: false, ready: true });
    expect(readFileSync(join(dir, 'voice.json'), 'utf8')).not.toContain('k-secret');
    again.change({});
    expect(existsSync(join(dir, 'voice.json'))).toBe(false);
  });

  it('refuses addresses and recordings that make no sense', async () => {
    const voice = new Voice(dir);
    for (const bad of ['ftp://x/v1', 'nonsense', 'https://me:pw@example.org/v1']) expect(() => voice.change({ url: bad })).toThrow(/address/);
    expect(() => voice.change({ key: 'two words' })).toThrow(/key/);
    voice.change({ url });
    expect(await problem(voice.transcribe(audio, 'text/html'))).toMatch(/^415/);
    expect(await problem(voice.transcribe(Buffer.alloc(0), 'audio/webm'))).toMatch(/^400/);
  });

  it('says what is wrong at the provider', async () => {
    const voice = new Voice(dir);
    voice.change({ url, key: 'k' });
    answer = { status: 401, body: '{"error":{"message":"Incorrect API key provided: k***"}}' };
    expect(await problem(voice.transcribe(audio, 'audio/webm'))).toMatch(/^424 .*does not accept the key$/);
    answer = { status: 429, body: '{"error":{"code":"insufficient_quota","message":"…"}}' };
    expect(await problem(voice.transcribe(audio, 'audio/webm'))).toMatch(/no credit left$/);
    answer = { status: 400, body: '{"error":{"message":"Audio file might be corrupted"}}' };
    expect(await problem(voice.transcribe(audio, 'audio/webm'))).toMatch(/answered: Audio file might be corrupted$/);
    answer = { status: 200, body: '<html>' };
    expect(await problem(voice.transcribe(audio, 'audio/webm'))).toMatch(/without a text$/);
    voice.change({ url: 'http://127.0.0.1:1/v1' });
    expect(await problem(voice.transcribe(audio, 'audio/webm'))).toMatch(/can’t reach 127\.0\.0\.1:1$/);
  });
});
