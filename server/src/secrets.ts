import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isObject } from '@swanflowy/core';
import { putInPlace } from './files.ts';
import { HttpError, textOf } from './http.ts';

// The services that the owner has set up, each in a file that only the server can read. Such files are not part of the backups.

/** What is in such a file, or null. When it can't be read, the log says what to do, but not what is in it: that may be a key. */
export function readSecret<T>(file: string, whatToDo: string, isRight: (it: unknown) => boolean = () => true): T | null {
  try {
    const it: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (it !== null && !isRight(it)) throw new Error('This is something else');
    return it as T | null;
  } catch (error) {
    const { code = 'It is damaged' } = error as NodeJS.ErrnoException;
    if (code !== 'ENOENT') console.error(`Could not read ${file}; ${whatToDo}. ${code}`);
    return null;
  }
}

/** Whether what is known of a service can be used: all of it is text, and its address is one. */
export const isService = (it: unknown): it is { url?: string; more?: unknown } =>
  isObject(it) && ['id', 'name', 'url', 'model', 'key'].every((f) => it[f] === undefined || typeof it[f] === 'string') && (it.url === undefined || URL.canParse(it.url as string));

/** Writes such a file, or removes it with null. */
export function keepSecret(file: string, value: object | null): void {
  if (!value) return rmSync(file, { force: true });
  const fresh = `${file}.new`;
  rmSync(fresh, { force: true });
  writeFileSync(fresh, JSON.stringify(value), { mode: 0o600 });
  putInPlace(fresh, file);
}

/** The address of a service, as it was typed. */
export function readAddress(typed: unknown, problem = 'The address has to start with https:// or http://'): URL {
  const url = URL.parse(textOf(typed).trim());
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) throw new HttpError(400, problem);
  return url;
}

/** The key that was typed for a service, or else the one it has. That one is only ever sent to the address it was entered for. */
export function readKey(typed: unknown, url: URL, old?: { url: string; key: string } | null): string {
  const key = typeof typed === 'string' ? typed.trim() : old && new URL(old.url).origin === url.origin ? old.key : '';
  if (!/^[\x21-\x7e]{0,1000}$/.test(key)) throw new HttpError(400, 'That does not look like a key');
  return key;
}
