import { addTo, blankNode, INBOX, link, mirror, NEWER, nodeLink, NOTES, Outline, PRIVATE, ROOT } from '@swanflowy/core';
import { bullet, exchange, expect, expectOutline, synced, test, write } from './fixtures.ts';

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

test('moving Home is one undoable edit and keeps the same links and mirrors after reload', async ({ app, server }) => {
  const copy = new Outline();
  const add = (parent: string, text: string) => {
    const made = addTo(copy, parent, [{ text, children: [] }]);
    copy.run(made.drafts);
    return made.ids[0]!;
  };
  const kept = add(NOTES, 'First');
  const named = add(ROOT, 'Notes');
  const linked = add(ROOT, link('Travel', nodeLink(named)));
  const m = mirror(copy, named, ROOT, linked);
  copy.run(m.drafts);
  const hidden = add(PRIVATE, 'Private list');
  const inbox = add(INBOX, 'Unsorted');
  const before = [...copy.children(ROOT)];
  await exchange(copy, app, server);
  await app.reload();
  const move = app.getByRole('button', { name: 'Move to Notes' });
  await move.click();
  await expect(move).toHaveCount(0);
  await synced(app);
  await exchange(copy, app, server);
  expect(copy.children(NOTES)).toEqual([kept, named, linked, m.id]);
  expect(copy.get(m.id)?.mirrorOf).toBe(named);
  expect(copy.get(linked)?.text).toBe(link('Travel', nodeLink(named)));
  expect(copy.get(hidden)?.parent).toBe(PRIVATE);
  expect(copy.get(inbox)?.parent).toBe(INBOX);
  await app.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(move).toBeVisible();
  await synced(app);
  await app.reload();
  await expect(move).toBeVisible();
  await synced(app);
  await exchange(copy, app, server);
  expect(copy.children(ROOT)).toEqual(before);
  expect(copy.children(NOTES)).toEqual([kept]);
});

test('Home still offers safe items beside a mirror of Notes and the private recovery list', async ({ app, server }) => {
  const copy = new Outline();
  copy.run(addTo(copy, NOTES, [{ text: 'Recipe', children: [] }]).drafts);
  const m = mirror(copy, NOTES, ROOT, NOTES);
  copy.run(m.drafts);
  copy.run(addTo(copy, ROOT, [{ text: 'Garden', children: [] }]).drafts);
  copy.run([{ t: 'create', id: NEWER, node: blankNode(NEWER, ROOT, 'Zz', { text: 'Newer versions' }) }]);
  await exchange(copy, app, server);
  await app.reload();
  await expect(bullet(app, 'Newer versions')).toBeVisible();
  const move = app.getByRole('button', { name: 'Move to Notes' });
  await move.click();
  await expect(move).toHaveCount(0);
  await synced(app);
  await exchange(copy, app, server);
  expect(copy.get(NEWER)?.parent).toBe(ROOT);
  expect(copy.get(m.id)?.parent).toBe(ROOT);
  expect(copy.children(NOTES).map((id) => copy.get(id)?.text)).toEqual(['Recipe', 'Garden']);
});
