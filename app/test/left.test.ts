import type { Pending } from '@swanflowy/core';
import { afterEach, expect, it, vi } from 'vitest';
import { forget, forgetAll, leave, left } from '../src/data/left.ts';

const edit = (id: string) => ({ n: 1, tab: 'a', op: { op: id } }) as Pending;
const ids = () => left().map((p) => p.op.op).sort();

/** The keys of localStorage are its own properties, and its functions are not. */
const storage = (functions = {}) => vi.stubGlobal('localStorage', Object.create({
  getItem(key: string) { return this[key] ?? null; },
  setItem(key: string, value: string) { this[key] = value; },
  removeItem(key: string) { delete this[key]; },
  ...functions,
}));

afterEach(() => vi.unstubAllGlobals());

it('keeps the edits of each page until they are stored', () => {
  storage();
  localStorage.setItem('theme', 'dark');
  leave('one', [edit('a'), edit('b')]);
  leave('two', [edit('c')]);
  expect(ids()).toEqual(['a', 'b', 'c']);
  forget(['a', 'c']);
  expect(ids()).toEqual(['b']);
  expect(Object.keys(localStorage)).toEqual(['theme', 'swanflowy.left.one']);
  forgetAll();
  expect(Object.keys(localStorage)).toEqual(['theme']);
});

it('reads the others when one cannot be read, and removes that one too', () => {
  storage();
  localStorage.setItem('swanflowy.left.broken', '[{');
  leave('one', [edit('a')]);
  expect(ids()).toEqual(['a']);
  forgetAll();
  expect(Object.keys(localStorage)).toEqual([]);
});

it('does without when it is full or not allowed', () => {
  storage({ setItem() { throw new DOMException('Full', 'QuotaExceededError'); } });
  leave('one', [edit('a')]);
  expect(left()).toEqual([]);
  vi.stubGlobal('localStorage', undefined);
  leave('one', [edit('a')]);
  forget(['a']);
  forgetAll();
  expect(left()).toEqual([]);
});
