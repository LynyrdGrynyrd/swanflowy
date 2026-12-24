import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { addTo, checkIn, GOALS, IDEAS, INBOX, insertTrees, KINDS, MOMENTS, NOTES, Outline, PRIVATE, ROOT, SYNC_VERSION, VALUES, type Node } from '@swanflowy/core';
import { bullet, caretIn, expect, HERE, outlineOf, synced, test as base, TestServer, write } from './fixtures.ts';

// Phones keep their app until they are updated, and one that was offline for weeks still has edits from then.

/** The folders of the older versions. One worker is enough, so that nothing is built twice. */
const test = base.extend<{ age: number }, { older: string[] }>({
  older: [async ({}, use) => {
    let folders: string[] = [];
    try {
      folders = execFileSync(fileURLToPath(new URL('../scripts/older.sh', import.meta.url)), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim().split('\n');
    } catch (error) {
      // On GitHub nobody would notice that it was not checked.
      if (process.env.CI) throw error;
      console.warn('NOT CHECKED: whether older versions get along with this one. They could not be built; is there a network?');
    }
    await use(folders);
  }, { scope: 'worker', timeout: 300_000 }],
  age: [0, { option: true }],
  server: async ({ older, age }, use, info) => {
    info.skip(!older.length, 'The older versions could not be built');
    const server = new TestServer();
    server.builtIn = { server: older[age]!, app: older[age]! };
    await server.start();
    await use(server);
    await server.dispose();
  },
});
test.describe.configure({ mode: 'default' });

/** All that a device has stored, or only the edits that it still has to send. */
const stored = (page: Page, what: 'nodes' | 'ops') => page.evaluate((what) => new Promise<Node[]>((done) => {
  indexedDB.open('swanflowy').onsuccess = (e) => {
    const db = (e.target as IDBOpenDBRequest).result;
    db.transaction(what).objectStore(what).getAll().onsuccess = (e) => { db.close(); done((e.target as IDBRequest).result); };
  };
}), what);

/** Which build of the app a page runs. */
const app = (page: Page) => page.locator('script[src]').getAttribute('src');

for (const [age, name] of ['the last version that is out', 'a much older version'].entries()) {
  test.describe(name, () => {
    test.use({ age });

    test('a phone and a server that are updated weeks later lose nothing', async ({ server, device }) => {
      test.slow();
      const update = async (what: Partial<typeof server.builtIn>) => {
        await server.stop();
        Object.assign(server.builtIn, what);
        await server.start();
      };
      const phone = await device();
      await write(phone, `
        Trip
          Tickets
          Passport
        Work
          Call Ana
        Old list
      `);
      await synced(phone);
      await phone.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
      await phone.context().setOffline(true);
      await caretIn(phone, 'Passport');
      await phone.keyboard.type(' and visa');
      await phone.keyboard.press('Enter');
      await phone.keyboard.type('From the phone, offline');

      // The app on the laptop is updated before the server. It syncs, or it keeps what is written until the server can take it.
      await update({ app: HERE });
      const laptop = await device();
      await laptop.getByRole('button', { name: /^(Add bullet|Start writing)$/ }).click();
      await laptop.keyboard.type('From the laptop');
      await expect(laptop.locator('.sync')).toHaveAttribute('aria-label', /^Everything is synced$|Your server still runs version/);

      // Another device puts everything there that this version knows, as soon as the app would send it.
      const o = new Outline();
      const send = async () => {
        for (let more = true; more; more = o.hasUnsent) {
          const request = o.nextRequest();
          const answer = await laptop.request.post(`${server.url}/api/sync`, { data: request, headers: { 'x-swanflowy': '1' } });
          o.receive(request, await answer.json());
        }
      };
      const addEverything = async () => {
        await send();
        o.run(insertTrees(o, KINDS.map((kind) => ({ text: `A ${kind}`, kind, children: [] })), ROOT, o.children(ROOT).at(-1)!).drafts);
        for (const list of [INBOX, IDEAS, NOTES, GOALS, VALUES, MOMENTS, PRIVATE]) o.run(addTo(o, list, [{ text: `In ${list}`, note: 'and a note', children: [] }]).drafts);
        o.run(checkIn(o, '2026-12-01', { key: 'mood', kind: 'count' }, 4));
        const [ana, passport] = ['Call Ana', 'Passport'].map((text) => [...o.walk()].find((n) => n.text === text)!.id) as [string, string];
        o.run([{ t: 'set', id: ana, f: 'priority', v: 1 }, { t: 'set', id: ana, f: 'lastDone', v: 5 }, { t: 'text', id: passport, f: 'text', base: 'Passport', v: 'New Passport' }]);
        await send();
      };
      const early = (await (await laptop.request.get(`${server.url}/api/status`)).json()).sync >= SYNC_VERSION;
      if (early) await addEverything();
      await update({ server: HERE });
      await synced(laptop);
      if (!early) await addEverything();
      o.retryRefused();
      await send();

      // The phone comes back, still with its old app, and goes on.
      await phone.reload();
      await phone.context().setOffline(false);
      await synced(phone);
      await caretIn(phone, 'Call Ana');
      await phone.keyboard.type(' again');
      await caretIn(phone, 'A quote');
      await phone.keyboard.type(', read on the phone');
      await synced(phone);
      const expected = [
        'Trip', '  Tickets', '  New Passport and visa', '  From the phone, offline', 'Work', '  Call Ana again', 'Old list', 'From the laptop',
        ...KINDS.map((kind) => (kind === 'quote' ? 'A quote, read on the phone' : `A ${kind}`)),
      ];
      const same = async () => {
        await expect.poll(async () => (await outlineOf(laptop)).filter((l) => l.trim()).sort()).toEqual([...expected].sort());
        await send();
        for (const kind of KINDS) expect([...o.walk()].find((n) => n.text.startsWith(`A ${kind}`))).toMatchObject({ kind });
        expect([...o.walk()].find((n) => n.text === 'Call Ana again')).toMatchObject({ priority: 1, lastDone: 5 });
        const all = [...o.all()].sort((a, b) => (a.id < b.id ? -1 : 1));
        for (const page of [phone, laptop]) await expect.poll(async () => (await stored(page, 'nodes')).filter((n) => !n.purged)).toEqual(all);
      };
      await same();
      expect(await outlineOf(phone)).toEqual(expect.arrayContaining(expected));

      // At last it gets the new app, with something in it that was not sent yet.
      await phone.route('**/api/sync', (route) => route.abort());
      await caretIn(phone, 'Old list');
      await phone.keyboard.type(', and the last words');
      await expect.poll(async () => (await stored(phone, 'ops')).length).toBe(1);
      await phone.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.unregister(); });
      await phone.reload();
      expect(await app(phone)).toBe(await app(laptop));
      await expect(bullet(phone, 'and the last words')).toBeVisible();
      await phone.unroute('**/api/sync');
      await synced(phone);
      expected[expected.indexOf('Old list')] = 'Old list, and the last words';
      await same();
    });
  });
}
