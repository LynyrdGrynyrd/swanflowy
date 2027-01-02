import { devices, type Page } from '@playwright/test';
import { moveTo, NOTES, Outline } from '@swanflowy/core';
import { bullet, exchange, expect, expectOutline, menu, synced, test, write } from './fixtures.ts';

const open = (page: Page) => page.locator('aside').getByRole('button', { name: 'Sort this list…' });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Sort this list' });
const action = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true });
const preview = (page: Page) => dialog(page).getByRole('listitem');

async function enter(page: Page, title: string) {
  await bullet(page, title).locator('> .line .bullet').click();
  await expect(page.locator('.title .text')).toHaveText(title);
}

test('keyboard review sorts only direct children, cancels and leaves one Undo even after a second review', async ({ app }) => {
  await write(app, 'Trip\n  Train 10\n    Buy ticket\n  Walk\n  Train 2');
  await enter(app, 'Trip');
  const before = 'Train 10\n  Buy ticket\nWalk\nTrain 2';
  await open(app).press('Enter');
  await expect(action(app, 'A–Z')).toHaveAttribute('aria-pressed', 'true');
  await expect(preview(app)).toHaveCount(3);
  await expect(preview(app)).toContainText(['Train 2', 'Train 10', 'Walk']);
  await action(app, 'Z–A').press('Space');
  await expect(action(app, 'Z–A')).toHaveAttribute('aria-pressed', 'true');
  await expect(preview(app)).toContainText(['Walk', 'Train 10', 'Train 2']);
  await app.keyboard.press('Escape');
  await expect(open(app)).toBeFocused();
  await expectOutline(app, before);

  await open(app).press('Enter');
  await expect(action(app, 'Sort')).toBeEnabled();
  await action(app, 'Sort').press('Enter');
  await expectOutline(app, 'Train 2\nTrain 10\n  Buy ticket\nWalk');
  await expect(app.locator('.toast').getByRole('button', { name: 'Undo' })).toBeVisible();
  await open(app).press('Enter');
  await expect(preview(app)).toHaveCount(3);
  await expect(action(app, 'Sort')).toBeDisabled();
  await action(app, 'Cancel').press('Enter');
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, before);
});

test('a peer edit requires a fresh review and a later move survives Undo and Redo', async ({ app, server }) => {
  await write(app, 'Packing\n  Tent\n  Boots\n  Atlas');
  await enter(app, 'Packing');
  await synced(app);
  const peer = new Outline();
  await exchange(peer, app, server);
  const parent = peer.children(NOTES)[0]!;
  const [tent, boots] = peer.children(parent);
  await open(app).click();
  await expect(preview(app)).toContainText(['Atlas', 'Boots', 'Tent']);
  await action(app, 'Z–A').focus();
  peer.run([{ t: 'text', id: boots!, f: 'text', base: 'Boots', v: 'Shoes' }]);
  await exchange(peer, app, server);
  await expect(action(app, 'Review again')).toBeVisible();
  await expect(action(app, 'Sort')).toBeDisabled();
  await expect(action(app, 'Review again')).toBeFocused();
  await app.keyboard.press('Enter');
  await expect(dialog(app).getByRole('region')).toBeFocused();
  await expect(preview(app)).toContainText(['Atlas', 'Shoes', 'Tent']);
  await action(app, 'Sort').click();
  await expectOutline(app, 'Atlas\nShoes\nTent');
  await synced(app);
  await exchange(peer, app, server);
  peer.run(moveTo(peer, [tent!], NOTES, parent));
  await exchange(peer, app, server);
  await expectOutline(app, 'Atlas\nShoes');
  await app.keyboard.press('ControlOrMeta+z');
  await expectOutline(app, 'Shoes\nAtlas');
  await expect(app.locator('.toast')).toContainText(/\b1\b/);
  await app.keyboard.press('ControlOrMeta+Shift+z');
  await expectOutline(app, 'Atlas\nShoes');
  await synced(app);
  await exchange(peer, app, server);
  expect(peer.children(NOTES)).toEqual([parent, tent]);
});

test('a date that changed at midnight needs another look before sorting', async ({ app }) => {
  await write(app, 'Plans\n  Train @2030-04-04\n  Bus');
  await enter(app, 'Plans');
  await synced(app);
  // Let sync clear its timer before Playwright replaces the clock.
  await app.clock.setFixedTime(new Date('2030-04-03T23:59:59'));
  await open(app).click();
  await expect(preview(app)).toContainText(['Bus', 'Train Tomorrow']);
  await app.clock.setFixedTime(new Date('2030-04-04T00:00:01'));
  await action(app, 'Sort').click();
  await expect(action(app, 'Sort')).toBeDisabled();
  await action(app, 'Review again').click();
  await expect(preview(app)).toContainText(['Bus', 'Train Today']);
  await expect(action(app, 'Sort')).toBeEnabled();
});

test('completed children must be visible before sorting', async ({ app }) => {
  await write(app, 'Errands\n  Train\n  Airport\n  Bank');
  await enter(app, 'Errands');
  await menu(app, 'Airport', 'Complete');
  await app.keyboard.press('ControlOrMeta+Shift+o');
  await expectOutline(app, 'Train\nBank');
  await open(app).click();
  await expect(dialog(app)).toContainText(/show completed/i);
  await expect(action(app, 'Sort')).toBeDisabled();
  await action(app, 'Cancel').click();
  await app.keyboard.press('ControlOrMeta+Shift+o');
  await expectOutline(app, 'Train\nx Airport\nBank');
  await open(app).click();
  await action(app, 'Sort').click();
  await expectOutline(app, 'x Airport\nBank\nTrain');
});

test('the command stays out of built-in pages, short lists, tables, boards and scoped searches', async ({ app }) => {
  await write(app, 'Short\n  One\nTable\n  Header\n  Entry\nBoard\n  First\n  Last\nRoutes\n  Bus 2\n  Bus 1');
  await expect(open(app)).toHaveCount(0);
  await menu(app, 'Table', 'Show as table');
  await menu(app, 'Board', 'Show as board');
  for (const title of ['Short', 'Table', 'Board']) {
    await enter(app, title);
    await expect(open(app)).toHaveCount(0);
    await app.goBack();
  }
  await enter(app, 'Routes');
  await expect(open(app)).toBeVisible();
  await app.getByRole('searchbox').fill('Bus');
  await app.getByRole('button', { name: 'Only in Routes' }).click();
  await expectOutline(app, 'Bus 2\nBus 1');
  await expect(open(app)).toHaveCount(0);
});

test('a narrow phone sorts offline and devices replay the chosen order across languages', async ({ device }) => {
  const phone = await device({ ...devices['Pixel 7'], viewport: { width: 320, height: 600 }, locale: 'en-US' });
  await write(phone, 'Stops\n  Zürich\n  Åre\n  Bern');
  await enter(phone, 'Stops');
  await synced(phone);
  await phone.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await phone.context().setOffline(true);
  await phone.reload();
  await phone.evaluate(() => document.documentElement.style.setProperty('--size', '24px'));
  await phone.getByRole('button', { name: 'Menu', exact: true }).tap();
  await open(phone).tap();
  await expect(preview(phone)).toContainText(['Åre', 'Bern', 'Zürich']);
  expect(await dialog(phone).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await action(phone, 'Sort').tap();
  await expectOutline(phone, 'Åre\nBern\nZürich');
  await phone.waitForFunction(() => dispatchEvent(new Event('beforeunload', { cancelable: true })));
  await phone.reload();
  await expectOutline(phone, 'Åre\nBern\nZürich');
  await phone.context().setOffline(false);
  await synced(phone);

  const other = await device({ locale: 'sv-SE' });
  await enter(other, 'Stops');
  await expectOutline(other, 'Åre\nBern\nZürich');
  await open(other).click();
  await expect(preview(other)).toContainText(['Bern', 'Zürich', 'Åre']);
  await action(other, 'Sort').click();
  await expectOutline(other, 'Bern\nZürich\nÅre');
  await synced(other);
  await expectOutline(phone, 'Bern\nZürich\nÅre');
});
