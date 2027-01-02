import type { Page } from '@playwright/test';
import { insertTrees, moveTo, NOTES, openList, Outline, PRIVATE } from '@swanflowy/core';
import { bullet, caretIn, exchange, expect, expectOutline, focusedText, menu, synced, test } from './fixtures.ts';

const wide = { width: 1500, height: 800 };
const reference = (page: Page) => page.getByRole('region', { name: 'Reference' });
const show = (page: Page) => page.getByRole('button', { name: 'Show reference' });
const before = `
  Meetings
    Agenda | Plan the workshop
      Reserve room
        Projector
    Minutes
      Draft notes
`;

test.beforeEach(async ({ app, server }) => {
  await app.setViewportSize(wide);
  const copy = new Outline();
  copy.run(openList(copy, NOTES));
  copy.run(insertTrees(copy, [{ text: 'Meetings', children: [
    { text: 'Agenda', note: 'Plan the workshop', children: [
      { text: 'Reserve room', kind: 'todo', children: [{ text: 'Projector', children: [] }] },
    ] },
    { text: 'Minutes', children: [{ text: 'Draft notes', children: [] }] },
  ] }], NOTES, null).drafts);
  await exchange(copy, app, server);
  await expectOutline(app, before);
});

test('open a read-only reference by keyboard, fold locally and return with Escape', async ({ app }) => {
  const actions = app.getByRole('button', { name: 'Actions for Agenda' });
  const pane = reference(app);
  const here = app.url();
  await actions.press('Enter');
  await app.getByRole('menuitem', { name: 'More…' }).press('Enter');
  await app.getByRole('menuitem', { name: 'Open beside' }).press('Enter');
  await expect(app).toHaveURL(here);
  await expect(pane.getByRole('heading', { name: /Agenda/ })).toBeVisible();
  await expect(app.getByRole('main').getByRole('region', { name: 'Reference' })).toHaveCount(0);
  await expect(pane).toContainText('Meetings');
  await expect(pane).toContainText('Plan the workshop');
  await expect(pane.getByRole('listitem').filter({ hasText: 'Projector' }).first()).toBeVisible();
  await expect(app.getByRole('main').getByRole('checkbox', { name: 'Reserve room' })).toBeVisible();
  await expect(pane.getByRole('checkbox')).toHaveCount(0);
  await expect(pane.locator('[contenteditable]:not([contenteditable=false]), [draggable=true], a.bullet, .more')).toHaveCount(0);
  await pane.getByRole('button', { name: 'Collapse Reserve room' }).press('Enter');
  await expect(pane).not.toContainText('Projector');
  await expectOutline(app, before);
  await pane.getByRole('button', { name: 'Expand Reserve room' }).press('Enter');
  await expect(pane).toContainText('Projector');
  await pane.getByRole('button').first().focus();
  await app.keyboard.press('Tab');
  await expect(pane.getByRole('button').nth(1)).toBeFocused();
  await app.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);
  await expect(actions).toBeFocused();
});

test('Open in editor and Back follow the main page while the reference stays until reload', async ({ app }) => {
  const pane = reference(app);
  await menu(app, 'Agenda', 'Open beside');
  await pane.getByRole('button', { name: 'Collapse Reserve room' }).click();
  await bullet(app, 'Minutes').locator('.bullet').click();
  await expectOutline(app, 'Draft notes');
  const minutes = app.url();
  await caretIn(app, 'Draft notes');
  await app.keyboard.type(' here');
  await pane.getByRole('button', { name: 'Open in editor' }).click();
  await expectOutline(app, 'Reserve room\n  Projector');
  await app.goBack();
  await expect(app).toHaveURL(minutes);
  await expectOutline(app, 'Draft notes here');
  await expect(pane.getByRole('button', { name: 'Expand Reserve room' })).toBeVisible();
  await synced(app);
  await app.reload();
  await expectOutline(app, 'Draft notes here');
  await expect(pane).toHaveCount(0);
  await expect(show(app)).toHaveCount(0);
});

test('resizing keeps the caret, Escape dismisses the overlay and Undo only undoes writing', async ({ app }) => {
  const pane = reference(app);
  await menu(app, 'Agenda', 'Open beside');
  await expect(pane).toBeVisible();
  await caretIn(app, 'Draft notes', 5);
  await app.keyboard.type(' new');
  await app.setViewportSize({ width: 800, height: 800 });
  await expect(show(app)).toBeVisible();
  await expect(pane).toHaveCount(0);
  await expect.poll(() => focusedText(app)).toBe('Draft new| notes');
  await show(app).press('Enter');
  const overlay = app.getByRole('dialog', { name: 'Reference' });
  await expect(overlay).toContainText('Plan the workshop');
  await overlay.getByRole('button', { name: 'Collapse Reserve room' }).press('Enter');
  await app.keyboard.press('Escape');
  await expect(overlay).toHaveCount(0);
  await expect(show(app)).toBeFocused();
  await app.setViewportSize(wide);
  await expect(pane.getByRole('button', { name: 'Expand Reserve room' })).toBeVisible();
  await pane.getByRole('button', { name: 'Close reference' }).press('Enter');
  await expect(pane).toHaveCount(0);
  await expectOutline(app, before.replace('Draft notes', 'Draft new notes'));
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, before);
});

test('a synced note refreshes and a deleted reference disappears without moving the caret', async ({ app, device }) => {
  const other = await device();
  await expectOutline(other, before);
  const pane = reference(app);
  await menu(app, 'Agenda', 'Open beside');
  await expect(pane).toContainText('Plan the workshop');
  await caretIn(app, 'Draft notes', 5);
  await caretIn(other, 'Agenda', undefined, 'note');
  await other.keyboard.type(' for May');
  await synced(other);
  await expect(pane).toContainText('Plan the workshop for May');
  await expect.poll(() => focusedText(app)).toBe('Draft| notes');
  await menu(other, 'Agenda', 'Delete');
  await synced(other);
  await expect(pane).toHaveCount(0);
  await expect(show(app)).toHaveCount(0);
  await expect(app.getByRole('button', { name: 'Open in editor' })).toHaveCount(0);
  await expect(app.locator('body')).not.toContainText('Plan the workshop');
  await app.keyboard.type(' final');
  await expect.poll(() => focusedText(app)).toBe('Draft final| notes');
});

test('a list moved into Private on another device cannot reappear in the reference', async ({ app, server }) => {
  await menu(app, 'Agenda', 'Open beside');
  await expect(reference(app)).toContainText('Plan the workshop');
  const other = new Outline();
  await exchange(other, app, server);
  const id = other.all().find((n) => n.text === 'Meetings')!.id;
  other.run(openList(other, PRIVATE));
  other.run(moveTo(other, [id], PRIVATE, null));
  await exchange(other, app, server);
  await expect(reference(app)).toHaveCount(0);
  await expect(show(app)).toHaveCount(0);
  await expect(app.locator('body')).not.toContainText('Plan the workshop');
  other.run(moveTo(other, [id], NOTES, null));
  await exchange(other, app, server);
  await expectOutline(app, before);
  await expect(reference(app)).toHaveCount(0);
});

test('Extra large text and the sidebar determine whether both lists fit', async ({ app }) => {
  await app.setViewportSize({ width: 1300, height: 800 });
  await menu(app, 'Agenda', 'Open beside');
  await expect(reference(app)).toBeVisible();
  await app.getByRole('link', { name: 'Settings' }).click();
  await app.getByRole('heading', { name: 'Appearance' }).click();
  await app.getByRole('radio', { name: 'Extra large' }).click();
  await app.goBack();
  await expect(show(app)).toBeVisible();
  await expect(reference(app)).toHaveCount(0);
  const sidebar = app.getByRole('button', { name: 'Menu', exact: true });
  await sidebar.click();
  await expect(reference(app)).toBeVisible();
  await expect(reference(app)).toHaveCSS('font-size', '20px');
  await expect.poll(() => app.evaluate(() => {
    const main = document.querySelector('main')!.getBoundingClientRect();
    const reading = document.querySelector('.reference')!.getBoundingClientRect();
    return main.right <= reading.left && document.documentElement.scrollWidth <= innerWidth;
  })).toBe(true);
  await sidebar.click();
  await expect(show(app)).toBeVisible();
});
