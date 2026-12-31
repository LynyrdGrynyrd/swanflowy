import { INBOX, NOTES, Outline, ROOT } from '@swanflowy/core';
import { exchange, expect, expectOutline, synced, test, write } from './fixtures.ts';

test('both bookmarks write to Notes, and loose notes and to-dos wait in Inbox', async ({ app, server }) => {
  const copy = new Outline();
  await synced(app);
  await exchange(copy, app, server);
  expect(copy.children(ROOT)).toEqual([]);
  await write(app, 'Workshop\nPacking');
  await synced(app);
  await exchange(copy, app, server);
  const words = (parent: string) => copy.children(parent).map((id) => copy.get(id)?.text);
  expect(words(NOTES)).toEqual(['Workshop', 'Packing']);
  await app.goto(server.url + '/#/notes');
  await expectOutline(app, 'Workshop\nPacking');
  for (const kind of ['Note', 'To-do']) {
    await app.keyboard.press('ControlOrMeta+j');
    const box = app.getByRole('dialog', { name: 'Quick add' });
    await box.getByRole('radio', { name: kind, exact: true }).click();
    await expect(box.locator('.place')).toHaveText('Goes to Inbox');
    await box.getByRole('textbox').fill('A loose ' + kind);
    await box.getByRole('textbox').press('ControlOrMeta+Enter');
    await expect(box).toBeHidden();
  }
  await synced(app);
  await exchange(copy, app, server);
  expect(words(INBOX)).toEqual(['A loose To-do', 'A loose Note']);
  await app.goto(server.url + '/#/');
  await expectOutline(app, 'Workshop\nPacking');
});
