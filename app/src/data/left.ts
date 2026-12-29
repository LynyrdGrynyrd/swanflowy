import type { Pending } from '@swanflowy/core';

/**
 * Edits that were not in the database yet when their page went away. A browser then drops the writes that wait for another
 * one. WebKit writes each letter to the disk before it begins with the next, so on a slow disk that can be seconds of
 * typing. Nothing but localStorage is quick enough at that moment. The next page shows them like those in the database, and
 * they go from here as soon as that has them, or the server.
 */
const LEFT = 'swanflowy.left.';

function keys(): string[] {
  try {
    return Object.keys(localStorage).filter((key) => key.startsWith(LEFT));
  } catch {
    return []; // Not all browsers allow it.
  }
}

function read(key: string): Pending[] {
  try {
    return JSON.parse(localStorage.getItem(key)!) as Pending[] | null ?? [];
  } catch {
    return [];
  }
}

function put(key: string, edits: Pending[]) {
  try {
    if (edits.length) localStorage.setItem(key, JSON.stringify(edits));
    else localStorage.removeItem(key);
    return true;
  } catch {
    return false; // Too much for it, or not allowed.
  }
}

export const leave = (page: string, edits: Pending[]) => put(LEFT + page, edits);
export const left = () => keys().flatMap(read);

export function forget(ids: Iterable<string>) {
  const gone = new Set(ids);
  for (const key of keys()) {
    const edits = read(key);
    const rest = edits.filter((p) => !gone.has(p.op.op));
    if (rest.length < edits.length) put(key, rest);
  }
}

export const forgetAll = () => keys().forEach((key) => put(key, []));
