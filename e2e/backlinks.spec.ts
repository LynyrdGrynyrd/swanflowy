import { addTo, link, nodeLink, NOTES, Outline } from '@swanflowy/core';
import { bullet, caretIn, exchange, expect, synced, test } from './fixtures.ts';

const linked = test.extend<{ trip: string }>({
  trip: async ({ app, server }, use) => {
    const o = new Outline();
    const first = addTo(o, NOTES, [{ text: 'Trip', children: [] }]);
    o.run(first.drafts);
    const to = nodeLink(first.ids[0]!);
    const name = link('Trip', to);
    o.run(addTo(o, NOTES, [{
      kind: 'todo', text: 'Plan ' + name, note: 'See ' + name + ' or ' + link('Paris', to),
      children: [{ kind: 'todo', text: 'Pack', children: [{ text: 'Passport', children: [] }] }],
    }]).drafts);
    await exchange(o, app, server);
    await app.reload();
    await expect(bullet(app, 'Plan').locator('.text .link')).toHaveText('Trip');
    await use(to);
  },
});

linked('Ctrl or Command click opens an inline link in another tab and keeps the page', async ({ app, trip }) => {
  const before = app.url();
  const [tab] = await Promise.all([
    app.context().waitForEvent('page', { timeout: 5000 }),
    bullet(app, 'Plan').locator('.text .link').click({ modifiers: ['ControlOrMeta'] }),
  ]);
  await expect(tab).toHaveURL(before.split('#')[0]! + trip);
  await expect(tab.locator('.title .text')).toHaveText('Trip');
  await expect(app).toHaveURL(before);
  await tab.close();
});

linked('Linked from shows the note and children on demand and can check a task in place', async ({ app, trip }) => {
  await bullet(app, 'Plan').locator('.text .link').click();
  const section = app.locator('.linked').filter({ hasText: 'Linked from' });
  await expect(section).toContainText('Plan Trip');
  await expect(section).not.toContainText('Pack');
  await section.getByRole('button', { name: 'Expand Plan Trip' }).click({ timeout: 5000 });
  await expect(section).toContainText('See Trip or Paris');
  await expect(section).toContainText('Pack');
  await expect(section).not.toContainText('Passport');
  await section.getByRole('button', { name: 'Expand Pack' }).click();
  await expect(section).toContainText('Passport');
  await section.getByRole('checkbox', { name: 'Complete Pack' }).click();
  await expect(section.getByRole('checkbox', { name: 'Reopen Pack' })).toBeChecked();
  await section.getByRole('checkbox', { name: 'Complete Plan Trip' }).click();
  await expect(section.getByRole('checkbox', { name: 'Reopen Plan Trip' })).toBeChecked();
  expect(new URL(app.url()).hash).toBe(trip);
  await synced(app);
  await app.reload();
  await expect(section.getByRole('checkbox', { name: 'Reopen Plan Trip' })).toBeChecked();
  await expect(section).not.toContainText('Pack');
});

linked('a rename follows in links and notes, across Undo, Redo and reload, preserving custom words', async ({ app, trip }) => {
  await expect(bullet(app, 'Plan').locator('.text .link')).toHaveAttribute('data-href', trip);
  await caretIn(app, 'Trip');
  await app.keyboard.press('ControlOrMeta+a');
  await app.keyboard.type('Paris trip');
  await app.keyboard.press('Escape');
  const labels = bullet(app, 'Plan').locator('.link');
  await expect(labels).toHaveText(['Paris trip', 'Paris trip', 'Paris']);
  await app.keyboard.press('ControlOrMeta+z');
  await expect(labels).toHaveText(['Trip', 'Trip', 'Paris']);
  await app.keyboard.press('ControlOrMeta+Shift+z');
  await expect(labels).toHaveText(['Paris trip', 'Paris trip', 'Paris']);
  await synced(app);
  // Firefox can already show the new document's links while Playwright still waits for load.
  await app.reload({ waitUntil: 'commit' });
  await expect(labels).toHaveText(['Paris trip', 'Paris trip', 'Paris']);
});

test('opening a long list in Linked from keeps the rest within reach without drawing it all', async ({ app, server }) => {
  const o = new Outline();
  const first = addTo(o, NOTES, [{ text: 'Trip', children: [] }]);
  o.run(first.drafts);
  const to = nodeLink(first.ids[0]!);
  const children = Array.from({ length: 180 }, (_, i) => ({ text: 'Item ' + i, children: [] }));
  o.run(addTo(o, NOTES, [{ text: 'Plan ' + link('Trip', to), children }]).drafts);
  await exchange(o, app, server);
  await app.goto(server.url + '/' + to);
  await app.reload();
  const section = app.locator('.linked').filter({ hasText: 'Linked from' });
  await section.getByRole('button', { name: 'Expand Plan Trip' }).click();
  await expect(section).toContainText('Item 0');
  await expect(section).not.toContainText('Item 179');
  await section.getByRole('button', { name: 'Show more' }).click();
  await expect(section).toContainText('Item 179');
});
