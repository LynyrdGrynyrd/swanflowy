import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { keepSecret, readAddress, readKey, readSecret } from '../src/secrets.ts';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'swanflowy-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('a damaged file with a key is no reason to print it', () => {
  const said = vi.spyOn(console, 'error').mockImplementation(() => {});
  const file = join(dir, 'voice.json');
  expect(readSecret(file, 'set it up again')).toBeNull();
  expect(said).not.toHaveBeenCalled();
  keepSecret(file, { key: 'k-secret' });
  expect(readSecret(file, 'set it up again')).toEqual({ key: 'k-secret' });
  writeFileSync(file, '{"key":k-secret');
  expect(readSecret(file, 'set it up again')).toBeNull();
  expect(said.mock.calls).toEqual([[`Could not read ${file}; set it up again. It is damaged`]]);
  said.mockRestore();
});

it('a key only goes to the address that it was entered for', () => {
  const old = { url: 'http://car.home:8080/api', key: 'k-1' };
  expect(readKey(undefined, readAddress(' http://car.home:8080/ '), old)).toBe('k-1');
  expect(readKey(undefined, readAddress('https://car.home:8080'), old)).toBe('');
  expect(readKey(' k-2 ', readAddress('https://car.home'), old)).toBe('k-2');
  expect(() => readKey('two words', readAddress('https://car.home'))).toThrow('does not look like a key');
  for (const odd of [undefined, '', 'car.home', 'ftp://car.home', 'http://me@car.home', 'http://:pw@car.home']) expect(() => readAddress(odd)).toThrow('has to start with');
});
