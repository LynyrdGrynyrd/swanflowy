import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const source = readFileSync(new URL('../src/sw.js', import.meta.url), 'utf8');

/** Runs the service worker with made-up surroundings, and tells what it shows and opens. */
function worker(windows: { focus: () => void; postMessage: (m: unknown) => void }[] = []) {
  const on: Record<string, (event: object) => void> = {};
  const [shown, opened] = [[] as unknown[], [] as string[]];
  const self = {
    addEventListener: (name: string, fn: (event: object) => void) => { on[name] = fn; },
    registration: { showNotification: async (title: string, options: object) => void shown.push([title, options]) },
    clients: { matchAll: async () => windows, openWindow: async (url: string) => void opened.push(url) },
  };
  new Function('self', source)(self);
  const send = async (name: string, event: object) => {
    const work: Promise<unknown>[] = [];
    on[name]!({ ...event, waitUntil: (p: Promise<unknown>) => work.push(p) });
    // Nothing shown is a promise broken, and costs the permission.
    expect(work).toHaveLength(1);
    await work[0];
  };
  return { shown, opened, send };
}

it('shows what the server sends, with the tag that a page gives it', async () => {
  const { shown, send } = worker();
  const push = (it: object) => send('push', { data: { json: () => it } });
  await push({ id: 'a1', at: '2026-12-25 09:00', title: 'Medicine' });
  await push({ id: 'a1', at: '2026-12-25 08:45', of: '2026-12-25 09:00', title: 'Medicine' });
  expect(shown).toEqual([
    ['Medicine', { body: 'Swanflowy', tag: 'a1 2026-12-25 09:00', icon: '/icon-192.png', data: 'a1' }],
    ['Medicine', { body: new Date(2026, 11, 25, 9).toLocaleTimeString([], { timeStyle: 'short' }), tag: 'a1 2026-12-25 08:45', icon: '/icon-192.png', data: 'a1' }],
  ]);
});

it('goes to the bullet, in the window that is there or in a new one', async () => {
  let closed = 0;
  const event = { notification: { data: 'a1', close: () => closed++ } };
  const without = worker();
  await without.send('notificationclick', event);
  expect([without.opened, closed]).toEqual([['/#/a1'], 1]);
  const told: unknown[] = [];
  const one = worker([{ focus: () => {}, postMessage: (m) => told.push(m) }]);
  await one.send('notificationclick', event);
  expect([one.opened, told]).toEqual([[], [{ reveal: 'a1' }]]);
});
