import { addTo, NOTES, Outline } from '@swanflowy/core';
import { bullet, caretIn, exchange, expect, expectOutline, menu, synced, test, write } from './fixtures.ts';

test('copying selected reference words leaves both lists untouched', async ({ app }) => {
  await app.setViewportSize({ width: 1440, height: 780 });
  const words = 'Plans\n  Book a room\nMinutes';
  await write(app, words);
  await menu(app, 'Plans', 'Open beside');
  const pane = app.getByRole('region', { name: 'Reference' });
  await pane.getByText('Book a room', { exact: true }).evaluate((el) => {
    const selection = getSelection()!;
    selection.selectAllChildren(el);
  });
  await app.keyboard.press('ControlOrMeta+c');
  await expect.poll(() => app.evaluate(() => navigator.clipboard.readText())).toBe('Book a room');
  await expectOutline(app, words);
  await expect(pane).toContainText('Book a room');
  await menu(app, 'Minutes', 'Focus');
  await expect(pane).toHaveCount(0);
  await app.getByRole('button', { name: 'End Focus' }).click();
  await expect(pane).toContainText('Book a room');
});

test('a long reference keeps its reading position across offline navigation', async ({ app, server }) => {
  await app.setViewportSize({ width: 1440, height: 780 });
  const o = new Outline();
  const children = Array.from({ length: 120 }, (_, i) => ({ text: 'Item ' + (i + 1), children: [] }));
  o.run(addTo(o, NOTES, [
    { text: 'Research', collapsed: true, children },
    { text: 'Draft', children: [{ text: 'First line', children: [] }] },
  ]).drafts);
  await exchange(o, app, server);
  await expectOutline(app, '+ Research\n+ Draft');
  await synced(app);
  await app.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await app.context().setOffline(true);
  await menu(app, 'Research', 'Open beside');
  const pane = app.getByRole('region', { name: 'Reference' });
  await expect(pane.getByRole('listitem')).toHaveCount(100);
  await pane.getByRole('button', { name: 'Show more' }).click();
  await expect(pane.getByRole('listitem')).toHaveCount(120);
  const body = pane.locator('.reference-body');
  await body.evaluate((el) => { el.scrollTop = 400; });
  await bullet(app, 'Draft').locator('.bullet').click();
  await expectOutline(app, 'First line');
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBe(400);
  await menu(app, 'First line', 'Focus');
  await expect(pane).toHaveCount(0);
  await app.getByRole('button', { name: 'End Focus' }).click();
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBe(400);
  await app.goBack();
  await expectOutline(app, '+ Research\n+ Draft');
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBe(400);
});

test('a phone opens a single reference above the outline and dismisses it with Back', async ({ device }) => {
  const phone = await device({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });
  await write(phone, 'Plan\n  Pack a lunch\nDraft');
  await caretIn(phone, 'Plan');
  await phone.getByRole('toolbar', { name: 'Edit bullet' }).getByRole('button', { name: 'More', exact: true }).tap();
  await phone.getByRole('menuitem', { name: 'More…' }).tap();
  await phone.getByRole('menuitem', { name: 'Open beside' }).tap();
  const show = phone.getByRole('button', { name: 'Show reference' });
  await show.tap();
  const dialog = phone.getByRole('dialog', { name: 'Reference' });
  await expect(dialog).toContainText('Pack a lunch');
  await expect(dialog.getByRole('button', { name: 'Close reference' })).toBeInViewport({ ratio: 1 });
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await phone.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(show).toBeVisible();
  await expectOutline(phone, 'Plan\n  Pack a lunch\nDraft');
});

test('signing the device out removes the reference and its command', async ({ app }) => {
  await app.setViewportSize({ width: 1440, height: 780 });
  await write(app, 'Plans\n  Study notes\nDraft');
  await synced(app);
  await menu(app, 'Plans', 'Open beside');
  const pane = app.getByRole('region', { name: 'Reference' });
  await expect(pane).toContainText('Study notes');
  await app.route('**/api/sync', (r) => r.fulfill({ status: 401, json: { error: 'Not signed in' } }));
  await app.evaluate(() => dispatchEvent(new Event('online')));
  await expect(app.getByText('This device is signed out.')).toBeVisible();
  await expect(pane).toHaveCount(0);
  await app.getByRole('button', { name: 'Actions for Plans' }).press('Enter');
  await app.getByRole('menuitem', { name: 'More…' }).press('Enter');
  await expect(app.getByRole('menuitem', { name: 'Duplicate' })).toBeVisible();
  await expect(app.getByRole('menuitem', { name: 'Open beside' })).toHaveCount(0);
});

test('a narrow reader stays in reach and a flat list scrolls by keyboard', async ({ app, server }) => {
  await app.setViewportSize({ width: 640, height: 500 });
  const o = new Outline();
  const lines = Array.from({ length: 36 }, (_, i) => ({ text: 'Line ' + (i + 1), children: [] }));
  o.run(addTo(o, NOTES, [...lines, { text: 'Appendix', children: lines }]).drafts);
  await exchange(o, app, server);
  await menu(app, 'Appendix', 'Open beside');
  const show = app.getByRole('button', { name: 'Show reference' });
  await expect.poll(() => app.evaluate(() => scrollY)).toBeGreaterThan(200);
  await expect(show).toBeInViewport({ ratio: 1 });
  await show.press('Enter');
  const dialog = app.getByRole('dialog', { name: 'Reference' });
  const body = dialog.locator('.reference-body');
  await dialog.getByRole('button', { name: 'Close reference' }).press('Tab');
  await expect(body).toBeFocused();
  await app.keyboard.press('PageDown');
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await app.keyboard.press('ControlOrMeta+f');
  await expect(body).toBeFocused();
  await app.keyboard.press('Escape');
  await expect(show).toBeFocused();
});
