import { generateKeyBetween } from 'fractional-indexing';
import { newId } from './id.ts';

export const MAX_ORDER = 2000;

/** Keep the current id tie-breaker even if two devices see different parts of a tie.
 * Ids are ASCII. The final 1 comes before every encoded character, so A precedes AB. */
export function tiedOrder(order: string, id: string): string {
  return order + '00' + Array.from(id, (c) => c.charCodeAt(0).toString(16)).join('') + '1';
}

/**
 * A sort key strictly between `a` and `b` (null = open end).
 *
 * A random tail is added so that two devices inserting at the same place while
 * offline get different keys. Without it their keys would be identical and
 * nothing could ever be inserted between those two bullets again.
 */
export function orderBetween(a: string | null, b: string | null): string {
  // Equal or reversed neighbours should not happen; degrade to "after a" rather than throw.
  if (a !== null && b !== null && a >= b) b = null;
  const key = generateKeyBetween(a, b);
  const jittered = key + newId(3) + 'V'; // must not end in the lowest digit
  return jittered.length <= MAX_ORDER && (b === null || jittered < b) ? jittered : key;
}

/** Whether something can be put next to a bullet with this key. */
export function isOrder(key: string): boolean {
  try {
    generateKeyBetween(key, null);
    return key.length <= MAX_ORDER && /^[0-9A-Za-z]+$/.test(key);
  } catch {
    return false;
  }
}

/** `n` ascending keys between `a` and `b`. */
export function ordersBetween(a: string | null, b: string | null, n: number): string[] {
  const out: string[] = [];
  const fill = (lo: string | null, hi: string | null, count: number) => {
    if (count <= 0) return;
    if (hi === null) {
      // Appending is cheap: each key is just the next integer.
      for (let i = 0; i < count; i++) out.push((lo = orderBetween(lo, null)));
      return;
    }
    // Bisect, so that keys stay short.
    const left = Math.floor(count / 2);
    const mid = orderBetween(lo, hi);
    fill(lo, mid, left);
    out.push(mid);
    fill(mid, hi, count - left - 1);
  };
  fill(a, b, n);
  return out;
}

export function compareSiblings(a: { order: string; id: string }, b: { order: string; id: string }): number {
  return a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
